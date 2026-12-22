import { describe, expect, test } from 'vitest'
import { aplicar, elegivel, melhorPreco, ratear, type Carrinho, type CupomDeCalculo, type Politica } from '../src/core/preco.ts'

const cupom = (codigo: string, x: Partial<CupomDeCalculo> = {}): CupomDeCalculo => ({
  codigo, tipo: 'percentual', valor: 1000, minimo: 0, teto: null, categoria: null, primeiraCompra: false, acumula: true, inicio: null, fim: null, uso: null, ...x,
})
const cesta = (precos: [string, number, number?][], x: Partial<Carrinho> = {}): Carrinho => ({
  itens: precos.map(([categoria, preco, qtd = 1], i) => ({ nome: `P${i}`, categoria, preco, qtd })), frete: 0, primeiraCompra: false, ...x,
})
const duas: Politica = { maxCupons: 2, ordem: 'percentual_antes' }
const codigos = (r: ReturnType<typeof melhorPreco>) => r.passos.map((p) => p.codigo)

describe('elegibilidade', () => {
  test('mínimo exato passa e um centavo a menos não', () => {
    const c = cupom('A', { minimo: 10000 })
    expect(elegivel(c, cesta([['Café', 10000]]))).toBeNull()
    expect(elegivel(c, cesta([['Café', 9999]]))).toEqual({ motivo: 'Mínimo R$ 100, faltam R$ 0,01', faltam: 1 })
  })
  test('mínimo conta só a categoria que o cupom alcança', () => {
    const c = cupom('A', { minimo: 10000, categoria: 'Café' })
    expect(elegivel(c, cesta([['Café', 4000, 2], ['Papelaria', 50000]]))?.faltam).toBe(2000)
  })
  test('categoria, primeira compra e frete já grátis', () => {
    expect(elegivel(cupom('A', { categoria: 'Café' }), cesta([['Plantas', 100]]))?.motivo).toBe('Só Café')
    expect(elegivel(cupom('A', { primeiraCompra: true }), cesta([['Plantas', 100]]))?.motivo).toBe('Só na primeira compra')
    expect(elegivel(cupom('A', { tipo: 'frete', valor: 10000 }), cesta([['Plantas', 100]]))?.motivo).toBe('O frete já é grátis')
  })
})

describe('aplicação', () => {
  const um = (c: CupomDeCalculo, precos: [string, number][], frete = 0) => {
    const { itens } = cesta(precos)
    return aplicar(c, { saldos: itens.map((i) => i.preco), frete }, itens)
  }
  test('teto corta o percentual e aparece no passo', () => expect(um(cupom('A', { valor: 5000, teto: 1500 }), [['X', 10000]]).passo).toMatchObject({ desconto: 1500, limite: 'teto' }))
  test('desconto igual ao teto não foi cortado', () => expect(um(cupom('A', { valor: 1500, teto: 1500 }), [['X', 10000]]).passo.limite).toBeNull())
  test('fixo maior que o saldo zera sem ficar negativo', () => {
    const r = um(cupom('A', { tipo: 'fixo', valor: 9000 }), [['X', 5000]])
    expect(r).toMatchObject({ passo: { desconto: 5000, limite: 'saldo' }, conta: { saldos: [0] } })
  })
  test('percentual arredonda o desconto para baixo', () => expect(um(cupom('A', { valor: 1500 }), [['X', 999]]).passo.desconto).toBe(149))
  test('cupom de categoria não toca nos outros itens', () => expect(um(cupom('A', { categoria: 'X' }), [['X', 1000], ['Y', 1000]]).conta.saldos).toEqual([900, 1000]))
  test('frete parcial com teto', () => expect(um(cupom('A', { tipo: 'frete', valor: 5000, teto: 700 }), [['X', 1000]], 2000)).toMatchObject({ conta: { frete: 1300, saldos: [1000] } }))
  test('rateio soma o desconto exato e nunca passa do saldo', () => {
    expect(ratear([3333, 3333, 3334], 1000).reduce((a, b) => a + b)).toBe(1000)
    expect(ratear([1, 1, 1], 2)).toEqual([1, 1, 0])
    expect(ratear([0, 0], 0)).toEqual([0, 0])
  })
})

describe('melhor combinação', () => {
  test('sem cupom que sirva, devolve o preço cheio com o motivo', () => {
    const r = melhorPreco(cesta([['Café', 5000]], { frete: 1000 }), [cupom('A', { categoria: 'Plantas' })], duas)
    expect(r).toMatchObject({ cheio: 6000, total: 6000, economia: 0, passos: [], recusados: [{ codigo: 'A', motivo: 'Só Plantas' }] })
  })
  test('dois que acumulam vencem um maior sozinho, e o contrário', () => {
    const par = [cupom('A'), cupom('B')]
    expect(codigos(melhorPreco(cesta([['X', 10000]]), [...par, cupom('SOLO', { valor: 1800, acumula: false })], duas))).toEqual(['A', 'B'])
    const r = melhorPreco(cesta([['X', 10000]]), [...par, cupom('SOLO', { valor: 2000, acumula: false })], duas)
    expect(codigos(r)).toEqual(['SOLO'])
    expect(r.recusados).toContainEqual({ codigo: 'A', motivo: 'Rende menos', comEle: 8100 })
  })
  test('a ordem entre dois percentuais importa quando um tem teto', () => {
    // Primeiro o com teto (corta 500 dos dois jeitos), depois 20%: 7600. Ao contrário: 7500.
    const r = melhorPreco(cesta([['X', 10000]]), [cupom('A', { teto: 500 }), cupom('B', { valor: 2000 })], duas)
    expect(r.total).toBe(7500)
    expect(codigos(r)).toEqual(['B', 'A'])
  })
  test('a loja decide se o fixo entra antes ou depois do percentual', () => {
    const lista = [cupom('P', { valor: 5000 }), cupom('F', { tipo: 'fixo', valor: 2000 })]
    expect(melhorPreco(cesta([['X', 10000]]), lista, duas).total).toBe(3000)
    expect(melhorPreco(cesta([['X', 10000]]), lista, { maxCupons: 2, ordem: 'fixo_antes' }).total).toBe(4000)
  })
  test('limite de cupons por pedido', () => {
    const lista = ['A', 'B', 'C'].map((c) => cupom(c))
    expect(melhorPreco(cesta([['X', 10000]]), lista, { ...duas, maxCupons: 1 }).passos).toHaveLength(1)
    expect(melhorPreco(cesta([['X', 10000]]), lista, { ...duas, maxCupons: 3 }).total).toBe(7290)
  })
  test('no empate usa menos cupons', () => {
    const r = melhorPreco(cesta([['X', 1000]]), [cupom('A', { tipo: 'fixo', valor: 1000 }), cupom('B', { tipo: 'fixo', valor: 500 })], duas)
    expect(codigos(r)).toEqual(['A'])
  })
  test('mínimo usa o preço cheio mesmo depois de outro desconto', () => {
    expect(melhorPreco(cesta([['X', 10000]]), [cupom('A'), cupom('B', { minimo: 10000 })], duas).passos).toHaveLength(2)
  })
  test('confere com a busca exaustiva em carrinhos sorteados', () => {
    let s = 7
    const n = (max: number) => { s = (s * 1103515245 + 12345) % 2147483648; return Math.floor((s / 2147483648) * max) }
    const cats = ['X', 'Y']
    for (let k = 0; k < 300; k++) {
      const carrinho = cesta(Array.from({ length: 1 + n(3) }, () => [cats[n(2)]!, 100 + n(20000), 1 + n(3)] as [string, number, number]), { frete: n(2) * 1500 })
      const lista = Array.from({ length: 5 }, (_, i) => cupom(`C${i}`, {
        tipo: (['percentual', 'fixo', 'frete'] as const)[n(3)]!, valor: 500 + n(4000), minimo: n(2) * n(20000), teto: n(2) ? 300 + n(3000) : null, categoria: n(3) ? null : cats[n(2)]!, acumula: n(4) > 0,
      }))
      const politica: Politica = { maxCupons: 1 + n(3), ordem: n(2) ? 'fixo_antes' : 'percentual_antes' }
      const r = melhorPreco(carrinho, lista, politica)
      expect(r.total).toBe(forcaBruta(carrinho, lista, politica))
      expect(r.cheio - r.passos.reduce((a, p) => a + p.desconto, 0)).toBe(r.total)
    }
  })
})

/** Gera todas as listas ordenadas e só depois joga fora as proibidas. */
function forcaBruta(carrinho: Carrinho, lista: CupomDeCalculo[], politica: Politica): number {
  let sequencias: CupomDeCalculo[][] = [[]]
  const todas = [...sequencias]
  for (let i = 0; i < 3; i++) {
    sequencias = sequencias.flatMap((q) => lista.filter((c) => !q.includes(c)).map((c) => [...q, c]))
    todas.push(...sequencias)
  }
  const ordem = politica.ordem === 'fixo_antes' ? ['fixo', 'percentual', 'frete'] : ['percentual', 'fixo', 'frete']
  const permitida = (q: CupomDeCalculo[]) => q.length <= politica.maxCupons && (q.length < 2 || q.every((c) => c.acumula)) && q.every((c) => !elegivel(c, carrinho))
    && q.every((c, i) => i === 0 || ordem.indexOf(q[i - 1]!.tipo) <= ordem.indexOf(c.tipo))
  return Math.min(...todas.filter(permitida).map((q) => {
    let conta = { saldos: carrinho.itens.map((i) => i.preco * i.qtd), frete: carrinho.frete }
    for (const c of q) conta = aplicar(c, conta, carrinho.itens).conta
    return conta.saldos.reduce((a, b) => a + b, 0) + conta.frete
  }))
}
