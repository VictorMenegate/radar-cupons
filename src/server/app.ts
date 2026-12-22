import { Hono } from 'hono'
import { z } from 'zod'
import { fimDoSilencio, primeiraVaga } from '../core/avisos.ts'
import { NOVO } from '../core/disjuntor.ts'
import { interpretarTexto } from '../core/interpretar.ts'
import { validarModelo } from '../core/modelo.ts'
import { HORA, MINUTO } from '../core/tempo.ts'
import { baterAgenda, coletar, FONTES, gravarDisjuntor, proximaDe, type LinhaFonte } from './coleta.ts'
import { acharCupom, avistar, contexto, listarCupons, refundir, registrar, virarEstados } from './cupons.ts'
import type { Db } from './db.ts'
import { ErroDeRegra, tratarErros } from './erros.ts'
import { canalLocal, compararLojas, lerConfig, marcarEnviado, mesmaOferta, ofertasPorProduto, processarAvisos, textoDoAviso, type Config, type LinhaAviso, type Produto } from './ofertas.ts'

const inteiro = (min: number, max: number) => z.number().int().min(min).max(max)
const Id = z.coerce.number().int().positive()
const Texto = z.object({ texto: z.string().trim().min(5).max(500) })
const Itens = z.object({
  itens: z.array(z.object({ produtoId: z.number().int().positive(), qtd: inteiro(1, 99) })).min(1).max(20)
    .refine((l) => new Set(l.map((i) => i.produtoId)).size === l.length, 'Produto repetido'),
  primeiraCompra: z.boolean(),
})
const Ajustes = z.object({
  silencioDe: inteiro(0, 1439), silencioAte: inteiro(0, 1439), limiteHora: inteiro(1, 60), descansoMin: inteiro(0, 10_080),
  descontoMinimo: inteiro(0, 10_000), quedaMinima: inteiro(1, 10_000), repetirDias: inteiro(1, 90),
  modelo: z.string().max(600).superRefine((m, c) => { const erro = validarModelo(m); if (erro) c.addIssue({ code: 'custom', message: erro }) }),
})

export interface Fonte {
  id: number; nome: string; formato: LinhaFonte['formato']; loja: string | null; ativa: boolean; confianca: number; intervaloMin: number
  ultimaEm: string | null; proximaEm: string | null; simulacao: LinhaFonte['simulacao']; cupons: number
  disjuntor: { estado: LinhaFonte['disj_estado']; falhas: number; liberaEm: string | null }
  leituras: { resultado: 'ok' | 'falha' | 'pulada'; lidos: number; erro: string | null; em: string }[]
  recusas: { bruto: string; erro: string }[]
}
export interface Rodada { id: number; origem: string; estado: string; inicio: string; novos: number; mudaram: number; expiraram: number; ok: number; falhas: number; puladas: number }
export interface Aviso {
  id: number; produto: string; familia: string; loja: string; slug: string; cheio: number; preco: number; codigos: string[]; texto: string
  estado: 'fila' | 'enviado' | 'descartado'; motivo: string; travas: string[]; liberaEm: string | null; criadoEm: string; enviadoEm: string | null
}
export interface ProdutoLista extends Omit<Produto, 'monitorado'> { monitorado: boolean; oferta: { loja: string; slug: string; cheio: number; preco: number; codigos: string[] } | null }

function listarFontes(db: Db, agora: Date): Fonte[] {
  return db.all<LinhaFonte>(`${FONTES} ORDER BY f.formato = 'manual', f.confianca DESC`).map((f) => {
    const leituras = db.all<Fonte['leituras'][number] & { recusas: string }>(
      'SELECT l.resultado, l.lidos, l.erro, l.recusas, r.inicio em FROM leitura l JOIN rodada r ON r.id = l.rodada_id WHERE l.fonte_id = ? ORDER BY l.id DESC LIMIT 20', f.id)
    return {
      id: f.id, nome: f.nome, formato: f.formato, loja: f.loja, ativa: !!f.ativa, confianca: f.confianca, intervaloMin: f.intervalo_min,
      ultimaEm: f.ultima_em, proximaEm: proximaDe(f, agora)?.toISOString() ?? null, simulacao: f.simulacao,
      cupons: db.get<{ n: number }>("SELECT count(*) n FROM avistamento a JOIN cupom c ON c.id = a.cupom_id WHERE a.fonte_id = ? AND a.faltas < 2 AND c.estado <> 'expirado'", f.id)!.n,
      disjuntor: { estado: f.disj_estado, falhas: f.disj_falhas, liberaEm: f.disj_libera_em },
      leituras: leituras.map(({ recusas: _, ...l }) => l).reverse(),
      recusas: JSON.parse(leituras.find((l) => l.resultado === 'ok')?.recusas ?? '[]'),
    }
  })
}

export function createApp(db: Db, relogio: () => Date = () => new Date()) {
  const app = new Hono()
  tratarErros(app)

  app.get('/api/resumo', (c) => {
    const agora = relogio()
    const n = (sql: string) => db.get<{ n: number }>(sql)!.n
    const proximas = db.all<LinhaFonte>(FONTES).map((f) => proximaDe(f, agora)).filter((d) => d !== null).map((d) => d.toISOString()).sort()
    return c.json({
      fila: n("SELECT count(*) n FROM aviso WHERE estado = 'fila'"),
      fontesRuins: n("SELECT count(*) n FROM fonte WHERE ativa = 1 AND disj_estado <> 'fechado'"),
      ultimaEm: db.get<{ inicio: string }>("SELECT inicio FROM rodada WHERE estado = 'pronta' ORDER BY id DESC LIMIT 1")?.inicio ?? null,
      proximaEm: proximas[0] ?? null,
    })
  })

  app.get('/api/cupons', (c) => c.json(listarCupons(db, relogio())))
  app.get('/api/cupons/:id', (c) => {
    const id = Id.parse(c.req.param('id'))
    const cupom = acharCupom(db, id, relogio())
    if (!cupom) throw new ErroDeRegra('Cupom não encontrado', 404)
    return c.json({
      ...cupom,
      avistamentos: db.all(`SELECT f.nome fonte, f.confianca, a.bruto, a.visto_em vistoEm, a.faltas FROM avistamento a JOIN fonte f ON f.id = a.fonte_id WHERE a.cupom_id = ? ORDER BY f.confianca DESC`, id),
      eventos: db.all('SELECT id, em, tipo, texto FROM evento WHERE cupom_id = ? ORDER BY em DESC, id DESC', id),
    })
  })
  const interpretar = (texto: string) => {
    const r = interpretarTexto(texto, contexto(db, relogio()))
    if (!r.ok) throw new ErroDeRegra(r.erro)
    return r.cupom
  }
  app.post('/api/cupons/interpretar', async (c) => c.json(interpretar(Texto.parse(await c.req.json()).texto)))
  app.post('/api/cupons', async (c) => {
    const { texto } = Texto.parse(await c.req.json())
    const agora = relogio()
    const cupom = interpretar(texto)
    if (cupom.fim && Date.parse(cupom.fim) <= agora.getTime()) throw new ErroDeRegra('Este cupom já venceu')
    const manual = db.get<{ id: number }>("SELECT id FROM fonte WHERE formato = 'manual'")!
    const r = db.tx(() => {
      const feito = avistar(db, manual.id, cupom, texto, agora)
      virarEstados(db, agora)
      processarAvisos(db, agora)
      return feito
    })
    return c.json(r, r.efeito === 'novo' ? 201 : 200)
  })
  app.patch('/api/cupons/:id', async (c) => {
    const id = Id.parse(c.req.param('id'))
    const { bloqueado } = z.object({ bloqueado: z.boolean() }).parse(await c.req.json())
    const agora = relogio()
    db.tx(() => {
      if (!db.run('UPDATE cupom SET bloqueado = ? WHERE id = ?', Number(bloqueado), id).mudou) throw new ErroDeRegra('Cupom não encontrado', 404)
      registrar(db, id, agora.toISOString(), 'bloqueio', bloqueado ? 'Bloqueado' : 'Liberado')
      processarAvisos(db, agora)
    })
    return c.json(acharCupom(db, id, agora))
  })

  app.post('/api/melhor', async (c) => c.json(compararLojas(db, Itens.parse(await c.req.json()), relogio())))

  app.get('/api/produtos', (c) => {
    const ofertas = ofertasPorProduto(db, relogio())
    return c.json(db.all<Produto>('SELECT * FROM produto ORDER BY categoria, nome').map((p): ProdutoLista => ({ ...p, monitorado: !!p.monitorado, oferta: ofertas.get(p.id) ?? null })))
  })
  app.patch('/api/produtos/:id', async (c) => {
    const id = Id.parse(c.req.param('id'))
    const m = z.object({ monitorado: z.boolean(), alvo: inteiro(1, 100_000_000).nullable() }).parse(await c.req.json())
    db.tx(() => {
      if (!db.run('UPDATE produto SET monitorado = ?, alvo = ? WHERE id = ?', Number(m.monitorado), m.alvo, id).mudou) throw new ErroDeRegra('Produto não encontrado', 404)
      processarAvisos(db, relogio())
    })
    return c.json({ ok: true })
  })

  app.get('/api/avisos', (c) => c.json(db.all<Omit<Aviso, 'codigos' | 'travas'> & { codigos: string; travas: string }>(
    `SELECT a.id, p.nome produto, a.familia, l.nome loja, l.slug, a.cheio, a.preco, a.codigos, a.texto, a.estado, a.motivo, a.travas,
       a.libera_em liberaEm, a.criado_em criadoEm, a.enviado_em enviadoEm
     FROM aviso a JOIN produto p ON p.id = a.produto_id JOIN loja l ON l.id = a.loja_id
     ORDER BY a.estado = 'fila' DESC, CASE WHEN a.estado = 'fila' THEN coalesce(a.libera_em, '9') END, coalesce(a.enviado_em, a.criado_em) DESC, a.id DESC LIMIT 200`)
    .map((a): Aviso => ({ ...a, codigos: JSON.parse(a.codigos), travas: JSON.parse(a.travas) }))))
  const naFila = (id: number) => {
    const a = db.get<LinhaAviso & { estado: string }>('SELECT * FROM aviso WHERE id = ?', id)
    if (!a) throw new ErroDeRegra('Aviso não encontrado', 404)
    if (a.estado !== 'fila') throw new ErroDeRegra('Este aviso já saiu da fila', 409)
    return a
  }
  app.post('/api/avisos/:id/enviar', (c) => {
    const agora = relogio()
    db.tx(() => {
      const a = naFila(Id.parse(c.req.param('id')))
      if (!mesmaOferta(a, ofertasPorProduto(db, agora).get(a.produto_id))) throw new ErroDeRegra('A oferta mudou, atualize a fila', 409)
      marcarEnviado(db, a, agora, canalLocal)
      processarAvisos(db, agora)
    })
    return c.json({ ok: true })
  })
  app.post('/api/avisos/:id/descartar', (c) => {
    db.tx(() => {
      const a = naFila(Id.parse(c.req.param('id')))
      db.run("UPDATE aviso SET estado = 'descartado', motivo = 'Descartado à mão', libera_em = NULL WHERE id = ?", a.id)
      processarAvisos(db, relogio())
    })
    return c.json({ ok: true })
  })
  app.post('/api/avisos/previa', async (c) => {
    const { produtoId, ...cfg } = Ajustes.extend({ produtoId: z.number().int().positive() }).parse(await c.req.json())
    const agora = relogio()
    const p = db.get<Produto>('SELECT * FROM produto WHERE id = ?', produtoId)
    const o = ofertasPorProduto(db, agora).get(produtoId)
    if (!p || !o) throw new ErroDeRegra('Produto não encontrado', 404)
    const desde = new Date(agora.getTime() - Math.max(HORA, cfg.descansoMin * MINUTO)).toISOString()
    const enviados = db.all<{ familia: string; em: string }>("SELECT familia, enviado_em em FROM aviso WHERE estado = 'enviado' AND enviado_em >= ?", desde).map((e) => ({ ...e, em: new Date(e.em) }))
    const vaga = primeiraVaga(cfg, p.familia, enviados, agora)
    return c.json({ texto: textoDoAviso(cfg.modelo, p.nome, o), quando: vaga.quando.toISOString(), travas: vaga.travas })
  })

  app.get('/api/config', (c) => {
    const cfg = lerConfig(db)
    return c.json({ ...cfg, emSilencio: fimDoSilencio(cfg, relogio()) !== null })
  })
  app.put('/api/config', async (c) => {
    const v: Config = Ajustes.parse(await c.req.json())
    db.tx(() => {
      db.run('UPDATE config SET silencio_de=?, silencio_ate=?, limite_hora=?, descanso_min=?, desconto_minimo=?, queda_minima=?, repetir_dias=?, modelo=? WHERE id = 1',
        v.silencioDe, v.silencioAte, v.limiteHora, v.descansoMin, v.descontoMinimo, v.quedaMinima, v.repetirDias, v.modelo)
      processarAvisos(db, relogio())
    })
    return c.json(lerConfig(db))
  })

  app.get('/api/fontes', (c) => c.json(listarFontes(db, relogio())))
  app.patch('/api/fontes/:id', async (c) => {
    const id = Id.parse(c.req.param('id'))
    const m = z.object({
      ativa: z.boolean(), confianca: inteiro(0, 100), intervaloMin: inteiro(5, 1440), simulacao: z.enum(['normal', 'fora', 'vazia', 'quebrada']),
    }).partial().strict().refine((x) => Object.keys(x).length > 0, 'Nada para mudar').parse(await c.req.json())
    const agora = relogio()
    db.tx(() => {
      const f = db.get<LinhaFonte>("SELECT * FROM fonte WHERE id = ? AND formato <> 'manual'", id)
      if (!f) throw new ErroDeRegra('Fonte não encontrada', 404)
      db.run('UPDATE fonte SET ativa = ?, confianca = ?, intervalo_min = ?, simulacao = ? WHERE id = ?',
        m.ativa === undefined ? f.ativa : Number(m.ativa), m.confianca ?? f.confianca, m.intervaloMin ?? f.intervalo_min, m.simulacao ?? f.simulacao, id)
      if (m.confianca === undefined || m.confianca === f.confianca) return
      // A confiança decide a fusão: os cupons desta fonte precisam ser refeitos.
      for (const a of db.all<{ cupom_id: number }>('SELECT cupom_id FROM avistamento WHERE fonte_id = ?', id)) {
        const mudou = refundir(db, a.cupom_id, agora)
        if (mudou) registrar(db, a.cupom_id, agora.toISOString(), 'mudou', mudou)
      }
      virarEstados(db, agora)
      processarAvisos(db, agora)
    })
    return c.json(listarFontes(db, agora).find((f) => f.id === id))
  })
  app.post('/api/fontes/:id/religar', (c) => {
    const id = Id.parse(c.req.param('id'))
    if (!gravarDisjuntor(db, id, NOVO).mudou) throw new ErroDeRegra('Fonte não encontrada', 404)
    return c.json({ ok: true })
  })

  app.get('/api/coletas', (c) => c.json(db.all<Rodada>(
    `SELECT r.*, coalesce(sum(l.resultado = 'ok'), 0) ok, coalesce(sum(l.resultado = 'falha'), 0) falhas, coalesce(sum(l.resultado = 'pulada'), 0) puladas
     FROM rodada r LEFT JOIN leitura l ON l.rodada_id = r.id GROUP BY r.id ORDER BY r.id DESC LIMIT 30`)))
  app.post('/api/coletas', async (c) => {
    const { fonteId } = z.object({ fonteId: z.number().int().positive().optional() }).parse(await c.req.json())
    return c.json(await coletar(db, relogio(), { origem: 'manual', fonteId }), 201)
  })
  app.post('/api/agenda', async (c) => {
    await baterAgenda(db, relogio())
    return c.json({ ok: true })
  })
  return app
}
