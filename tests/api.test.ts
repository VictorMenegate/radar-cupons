import { beforeEach, describe, expect, test } from 'vitest'
import { HORA, mais, MINUTO } from '../src/core/tempo.ts'
import type { Aviso, Fonte, ProdutoLista } from '../src/server/app.ts'
import { createApp } from '../src/server/app.ts'
import { baterAgenda, coletar } from '../src/server/coleta.ts'
import type { Cupom } from '../src/server/cupons.ts'
import { abrirNode } from '../src/server/db-node.ts'
import type { Db } from '../src/server/db.ts'
import type { PorLoja } from '../src/server/ofertas.ts'
import { criarTabelas, semear } from '../src/server/schema.ts'

// 22/12/2026, 15h em Brasília: fora do silêncio.
let agora: Date
let db: Db
let app: ReturnType<typeof createApp>
beforeEach(async () => {
  agora = new Date('2026-12-22T18:00:00Z')
  db = abrirNode()
  criarTabelas(db)
  await semear(db, agora)
  app = createApp(db, () => agora)
})
async function chamar<T = { erro: string }>(metodo: string, url: string, corpo?: unknown) {
  const r = await app.request(url, { method: metodo, body: corpo === undefined ? undefined : JSON.stringify(corpo) })
  return { status: r.status, dados: (await r.json()) as T }
}
const ver = async <T>(url: string) => (await chamar<T>('GET', url)).dados
const cupons = () => ver<Cupom[]>('/api/cupons')
const cupom = async (codigo: string) => (await cupons()).find((c) => c.codigo === codigo)
const fonte = async (nome: string) => (await ver<Fonte[]>('/api/fontes')).find((f) => f.nome.startsWith(nome))!

describe('semente', () => {
  test('tem todos os estados e não duplica ao semear de novo', async () => {
    const lista = await cupons()
    expect(new Set(lista.map((c) => c.estado))).toEqual(new Set(['novo', 'ativo', 'esgotando', 'expirado']))
    await semear(db, agora)
    expect(await cupons()).toHaveLength(lista.length)
  })
  test('três fontes viram um cupom só, com a divergência à vista', async () => {
    const lista = (await cupons()).filter((c) => c.codigo === 'CAFE15')
    expect(lista).toHaveLength(1)
    expect(lista[0]).toMatchObject({ minimo: 8000, divergencias: [{ campo: 'minimo' }] })
    const d = await ver<{ avistamentos: unknown[]; eventos: unknown[] }>(`/api/cupons/${lista[0]!.id}`)
    expect(d.avistamentos).toHaveLength(3)
    expect(d.eventos.length).toBeGreaterThan(0)
  })
})

describe('coleta', () => {
  test('manual grava rodada e traz novidade', async () => {
    const antes = (await cupons()).length
    const r = await chamar<{ novos: number }>('POST', '/api/coletas', {})
    expect(r.status).toBe(201)
    expect((await cupons()).length).toBe(antes + r.dados.novos)
    expect(r.dados.novos).toBeGreaterThan(0)
  })
  test('duas ao mesmo tempo: a segunda recebe 409', async () => {
    const [a, b] = await Promise.all([chamar('POST', '/api/coletas', {}), chamar('POST', '/api/coletas', {})])
    expect([a.status, b.status].sort()).toEqual([201, 409])
    expect((await chamar('POST', '/api/coletas', {})).status).toBe(201)
  })
  test('rodada presa por queda do processo é liberada', async () => {
    db.run("INSERT INTO rodada (origem, estado, inicio) VALUES ('manual', 'rodando', ?)", agora.toISOString())
    expect((await chamar('POST', '/api/coletas', {})).status).toBe(409)
    agora = mais(agora, 3 * MINUTO)
    expect((await chamar('POST', '/api/coletas', {})).status).toBe(201)
  })
  test('cupom só some depois de duas leituras boas sem ele; falha não conta', async () => {
    const f = await fonte('Boletim')
    const ler = async (texto: string | null) => {
      agora = mais(agora, 5 * MINUTO)
      await coletar(db, agora, { origem: 'manual', fonteId: f.id, mundoAnda: false, adaptador: () => ({ ler: async () => { if (texto === null) throw new Error('caiu'); return texto } }) })
      return (await cupom('TINTA25'))!.estado
    }
    const semEle = 'PRACA8: 8%\nGRAO20: 20% em café\nBROCA40: R$ 40 em ferramentas\nFOLHA15: 15% em plantas'
    expect(await ler(semEle)).toBe('novo')
    expect(await ler(null)).toBe('novo')
    expect(await ler(semEle)).toBe('expirado')
    expect(await ler(`${semEle}\nTINTA25: R$ 25 em papelaria`)).not.toBe('expirado')
  })
  test('resposta vazia conta como falha e não derruba os cupons', async () => {
    const f = await fonte('Feed')
    await chamar('PATCH', `/api/fontes/${f.id}`, { simulacao: 'vazia' })
    const antes = (await cupons()).filter((c) => c.estado !== 'expirado').length
    for (let i = 0; i < 3; i++) await chamar('POST', '/api/coletas', { fonteId: f.id })
    expect((await cupons()).filter((c) => c.estado !== 'expirado').length).toBeGreaterThanOrEqual(antes)
    expect((await fonte('Feed')).disjuntor.estado).toBe('aberto')
  })
  test('disjuntor aberto pula a fonte, testa na hora certa e religa à mão', async () => {
    let clube = await fonte('Clube')
    expect(clube.disjuntor.estado).toBe('aberto')
    await chamar('POST', '/api/coletas', { fonteId: clube.id })
    clube = await fonte('Clube')
    expect(clube.leituras.at(-1)!.resultado).toBe('pulada')
    await chamar('PATCH', `/api/fontes/${clube.id}`, { simulacao: 'normal' })
    agora = new Date(clube.disjuntor.liberaEm!)
    await chamar('POST', '/api/coletas', { fonteId: clube.id })
    expect((await fonte('Clube')).disjuntor).toEqual({ estado: 'fechado', falhas: 0, liberaEm: null })
    await chamar('PATCH', `/api/fontes/${clube.id}`, { simulacao: 'quebrada' })
    for (let i = 0; i < 3; i++) await chamar('POST', '/api/coletas', { fonteId: clube.id })
    expect((await fonte('Clube')).disjuntor.estado).toBe('aberto')
    await chamar('POST', `/api/fontes/${clube.id}/religar`)
    expect((await fonte('Clube')).disjuntor.estado).toBe('fechado')
  })
  test('agenda lê só as fontes vencidas', async () => {
    const rodadas = async () => (await ver<{ id: number; ok: number }[]>('/api/coletas'))[0]!
    const antes = await rodadas()
    await baterAgenda(db, agora)
    expect((await rodadas()).id).toBe(antes.id)
    agora = mais(agora, 13 * MINUTO)
    await baterAgenda(db, agora)
    expect(await rodadas()).toMatchObject({ id: antes.id + 1, ok: 1 })
  })
  test('fonte pausada não é lida', async () => {
    const f = await fonte('Mural')
    await chamar('PATCH', `/api/fontes/${f.id}`, { ativa: false })
    expect((await chamar('POST', '/api/coletas', { fonteId: f.id })).status).toBe(404)
  })
  test('mudar a confiança refaz a fusão', async () => {
    await chamar('PATCH', `/api/fontes/${(await fonte('Mural')).id}`, { confianca: 100 })
    expect((await cupom('CAFE15'))!.minimo).toBe(6000)
  })
  test('ajuste inválido', async () => {
    const f = await fonte('Mural')
    for (const corpo of [{ confianca: 101 }, { intervaloMin: 1 }, {}, { nome: 'x' }]) expect((await chamar('PATCH', `/api/fontes/${f.id}`, corpo)).status).toBe(400)
  })
})

describe('cupom colado', () => {
  const texto = 'Cupom TERRA22 no Mercadão: 22% em plantas, máximo R$ 35, até amanhã às 18h'
  test('interpreta sem gravar, depois grava e não duplica', async () => {
    expect((await chamar('POST', '/api/cupons/interpretar', { texto })).dados).toMatchObject({ codigo: 'TERRA22', valor: 2200 })
    expect(await cupom('TERRA22')).toBeUndefined()
    expect((await chamar('POST', '/api/cupons', { texto })).status).toBe(201)
    expect((await chamar('POST', '/api/cupons', { texto })).dados).toMatchObject({ efeito: 'igual' })
    expect(await cupom('TERRA22')).toMatchObject({ estado: 'novo', fontes: ['Adicionado à mão'] })
  })
  test('recusas', async () => {
    expect(await chamar('POST', '/api/cupons', { texto: 'bom dia, pessoal' })).toEqual({ status: 422, dados: { erro: 'Sem código válido' } })
    expect((await chamar('POST', '/api/cupons', { texto: 'VELHO10 na Vitrine 10% até 20/12' })).dados.erro).toBe('Este cupom já venceu')
    expect((await chamar('POST', '/api/cupons', { texto: 'x' })).status).toBe(400)
  })
})

describe('melhor preço', () => {
  const pedir = (corpo: unknown) => chamar<PorLoja[]>('POST', '/api/melhor', corpo)
  test('ordena por total e explica o teto', async () => {
    const { dados } = await pedir({ itens: [{ produtoId: 1, qtd: 1 }, { produtoId: 3, qtd: 1 }], primeiraCompra: false })
    const totais = dados.map((l) => l.resultado!.total)
    expect(totais).toEqual(totais.toSorted((a, b) => a - b))
    const m = dados.find((l) => l.loja === 'Mercadão')!.resultado!
    expect(m.passos[0]).toMatchObject({ codigo: 'CAFE15', limite: 'teto', desconto: 3000 })
    expect(m.recusados).toContainEqual({ codigo: 'BEMVINDO30', motivo: 'Só na primeira compra' })
  })
  test('loja que não vende um item vai para o fim', async () => {
    const { dados } = await pedir({ itens: [{ produtoId: 9, qtd: 1 }], primeiraCompra: false })
    expect(dados.at(-1)).toMatchObject({ loja: 'Vitrine', resultado: null, faltam: ['Parafusadeira 12 V'] })
  })
  test('cupom bloqueado sai da conta', async () => {
    const c = (await cupom('CAFE15'))!
    await chamar('PATCH', `/api/cupons/${c.id}`, { bloqueado: true })
    const { dados } = await pedir({ itens: [{ produtoId: 1, qtd: 1 }], primeiraCompra: false })
    const m = dados.find((l) => l.loja === 'Mercadão')!.resultado!
    expect([...m.passos, ...m.recusados].map((x) => x.codigo)).not.toContain('CAFE15')
  })
  test('entrada inválida', async () => {
    expect((await pedir({ itens: [], primeiraCompra: false })).status).toBe(400)
    expect((await pedir({ itens: [{ produtoId: 1, qtd: 1 }, { produtoId: 1, qtd: 2 }], primeiraCompra: false })).status).toBe(400)
    expect((await pedir({ itens: [{ produtoId: 999, qtd: 1 }], primeiraCompra: false })).status).toBe(404)
    expect((await app.request('/api/melhor', { method: 'POST', body: '{' })).status).toBe(400)
  })
})

describe('avisos', () => {
  const avisos = () => ver<Aviso[]>('/api/avisos')
  const doProduto = async (nome: string) => (await avisos()).filter((a) => a.produto.startsWith(nome))
  const colar = (texto: string) => chamar('POST', '/api/cupons', { texto })
  const cfg = async () => { const { emSilencio: _, ...c } = await ver<Record<string, unknown>>('/api/config'); return c }

  test('os enviados da semente respeitam silêncio e limite', async () => {
    const enviados = (await avisos()).filter((a) => a.estado === 'enviado')
    expect(enviados.length).toBeGreaterThan(3)
    for (const a of enviados) {
      const h = new Date(Date.parse(a.enviadoEm!) - 3 * HORA).getUTCHours()
      expect(h >= 8 && h < 22).toBe(true)
    }
  })
  test('bater a agenda de novo não repete aviso', async () => {
    await baterAgenda(db, agora)
    const antes = (await avisos()).length
    for (let i = 0; i < 5; i++) await baterAgenda(db, agora)
    expect((await avisos()).length).toBe(antes)
  })
  test('oferta de madrugada espera a manhã e sai uma vez só', async () => {
    agora = new Date('2026-12-23T03:00:00Z')
    await colar('ZEN40 na Vitrine: 40% em esporte, até 30/12')
    const [a] = await doProduto('Tapete')
    expect(a).toMatchObject({ estado: 'fila', preco: 6594 })
    expect(Date.parse(a!.liberaEm!)).toBeGreaterThanOrEqual(Date.parse('2026-12-23T11:00:00Z'))
    agora = new Date(a!.liberaEm!)
    await baterAgenda(db, agora)
    expect((await doProduto('Tapete')).filter((x) => x.preco === 6594 && x.estado === 'enviado')).toHaveLength(1)
  })
  test('oferta que morre na fila é descartada', async () => {
    agora = new Date('2026-12-23T03:00:00Z')
    await colar('ZEN40 na Vitrine: 40% em esporte, até hoje às 03h')
    expect((await doProduto('Tapete'))[0]).toMatchObject({ estado: 'fila', liberaEm: null })
    agora = new Date('2026-12-23T06:01:00Z')
    await baterAgenda(db, agora)
    expect((await doProduto('Tapete')).some((x) => x.preco === 6594 && x.estado === 'descartado')).toBe(true)
  })
  test('enviar já fura as travas; descartar não deixa voltar', async () => {
    agora = new Date('2026-12-23T03:00:00Z')
    await colar('ZEN40 na Vitrine: 40% em esporte, até 30/12')
    const [tapete] = await doProduto('Tapete')
    const [halteres] = await doProduto('Halteres')
    expect((await chamar('POST', `/api/avisos/${tapete!.id}/enviar`)).status).toBe(200)
    expect((await chamar('POST', `/api/avisos/${tapete!.id}/enviar`)).status).toBe(409)
    expect((await chamar('POST', `/api/avisos/${halteres!.id}/descartar`)).status).toBe(200)
    await baterAgenda(db, agora)
    expect((await doProduto('Halteres')).some((a) => a.estado === 'fila')).toBe(false)
    expect((await chamar('POST', '/api/avisos/9999/enviar')).status).toBe(404)
  })
  test('parar de monitorar tira da fila', async () => {
    agora = new Date('2026-12-23T03:00:00Z')
    await colar('ZEN40 na Vitrine: 40% em esporte, até 30/12')
    const p = (await ver<ProdutoLista[]>('/api/produtos')).find((x) => x.nome.startsWith('Tapete'))!
    await chamar('PATCH', `/api/produtos/${p.id}`, { monitorado: false, alvo: null })
    expect((await doProduto('Tapete'))[0]).toMatchObject({ estado: 'descartado', motivo: 'Produto sem monitoramento' })
  })
  test('prévia não grava e aponta modelo errado', async () => {
    const antes = (await avisos()).length
    const r = await chamar<{ texto: string }>('POST', '/api/avisos/previa', { ...(await cfg()), produtoId: 1, modelo: '{produto}[ com {cupons}]' })
    expect(r.dados.texto).toMatch(/^Café torra média, 1 kg com \w+/)
    expect((await avisos()).length).toBe(antes)
    expect((await chamar('POST', '/api/avisos/previa', { ...(await cfg()), produtoId: 1, modelo: '{nada}' })).dados.erro).toContain('Campo desconhecido: {nada}')
  })
  test('salvar as regras persiste e valida', async () => {
    const c = await cfg()
    expect((await chamar('PUT', '/api/config', { ...c, limiteHora: 5 })).status).toBe(200)
    expect(await ver('/api/config')).toMatchObject({ limiteHora: 5 })
    expect((await chamar('PUT', '/api/config', { ...c, limiteHora: 0 })).status).toBe(400)
    expect((await chamar('PUT', '/api/config', { ...c, modelo: '[' })).status).toBe(400)
  })
})

test('erros de rota', async () => {
  expect((await chamar('GET', '/api/nada')).status).toBe(404)
  expect((await chamar('GET', '/api/cupons/9999')).status).toBe(404)
  expect((await chamar('GET', '/api/cupons/abc')).status).toBe(400)
  expect((await chamar('PATCH', '/api/cupons/9999', { bloqueado: true })).status).toBe(404)
})
