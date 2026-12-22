import { brl, brlCurto, type Regras } from './cupom.ts'

export interface Item { nome: string; categoria: string; preco: number; qtd: number }
export interface Carrinho { itens: Item[]; frete: number; primeiraCompra: boolean }
export interface Politica { maxCupons: number; ordem: 'percentual_antes' | 'fixo_antes' }
export interface CupomDeCalculo extends Regras { codigo: string }

export interface Passo { codigo: string; tipo: Regras['tipo']; base: number; desconto: number; limite: 'teto' | 'saldo' | null }
export interface Recusado { codigo: string; motivo: string; /** Quanto falta para o mínimo. */ faltam?: number; /** Melhor total possível usando este cupom. */ comEle?: number }
export interface Resultado { subtotal: number; frete: number; cheio: number; total: number; economia: number; passos: Passo[]; recusados: Recusado[] }

const soma = (n: number[]) => n.reduce((a, b) => a + b, 0)

/** O mínimo olha o preço cheio dos itens que o cupom alcança, antes de qualquer desconto. */
export function elegivel(c: CupomDeCalculo, carrinho: Carrinho): { motivo: string; faltam?: number } | null {
  if (c.primeiraCompra && !carrinho.primeiraCompra) return { motivo: 'Só na primeira compra' }
  const alcance = carrinho.itens.filter((i) => c.categoria === null || i.categoria === c.categoria)
  if (!alcance.length) return { motivo: `Só ${c.categoria}` }
  const base = soma(alcance.map((i) => i.preco * i.qtd))
  if (base < c.minimo) return { motivo: `Mínimo ${brlCurto(c.minimo)}, faltam ${brl(c.minimo - base)}`, faltam: c.minimo - base }
  if (c.tipo === 'frete' && carrinho.frete === 0) return { motivo: 'O frete já é grátis' }
  return null
}

/** Reparte o desconto pelo saldo de cada item sem perder centavo (maiores restos). */
export function ratear(saldos: number[], desconto: number): number[] {
  const total = soma(saldos)
  if (total === 0) return saldos.map(() => 0)
  const partes = saldos.map((s, i) => ({ i, inteiro: Math.floor((s * desconto) / total), resto: (s * desconto) % total }))
  let falta = desconto - soma(partes.map((p) => p.inteiro))
  for (const p of partes.toSorted((a, b) => b.resto - a.resto || a.i - b.i)) {
    if (falta <= 0) break
    p.inteiro++
    falta--
  }
  return partes.map((p) => p.inteiro)
}

interface Conta { saldos: number[]; frete: number }
export function aplicar(c: CupomDeCalculo, conta: Conta, itens: Item[]): { conta: Conta; passo: Passo } {
  const passo = (base: number, bruto: number): Passo => {
    const teto = c.tipo !== 'fixo' && c.teto !== null ? c.teto : Infinity
    const desconto = Math.min(bruto, teto, base)
    return { codigo: c.codigo, tipo: c.tipo, base, desconto, limite: desconto === bruto ? null : desconto === base ? 'saldo' : 'teto' }
  }
  if (c.tipo === 'frete') {
    const p = passo(conta.frete, Math.floor((conta.frete * c.valor) / 10_000))
    return { conta: { ...conta, frete: conta.frete - p.desconto }, passo: p }
  }
  const alcance = conta.saldos.map((s, i) => (c.categoria === null || itens[i]!.categoria === c.categoria ? s : 0))
  const base = soma(alcance)
  // Percentual arredonda para baixo: melhor prometer um centavo a mais do que a loja cobrar acima do anunciado.
  const p = passo(base, c.tipo === 'fixo' ? c.valor : Math.floor((base * c.valor) / 10_000))
  const partes = ratear(alcance, p.desconto)
  return { conta: { ...conta, saldos: conta.saldos.map((s, i) => s - partes[i]!) }, passo: p }
}

/**
 * Testa toda sequência permitida. A loja fixa a ordem entre tipos; dentro do mesmo tipo quem digita
 * escolhe, e a ordem muda o total quando há teto. Empate fica com menos cupons.
 */
export function melhorPreco(carrinho: Carrinho, cupons: CupomDeCalculo[], politica: Politica): Resultado {
  const { itens } = carrinho
  const subtotal = soma(itens.map((i) => i.preco * i.qtd))
  const recusados: Recusado[] = []
  const aptos: CupomDeCalculo[] = []
  for (const c of cupons.toSorted((a, b) => a.codigo.localeCompare(b.codigo))) {
    const problema = elegivel(c, carrinho)
    if (problema) recusados.push({ codigo: c.codigo, ...problema })
    else aptos.push(c)
  }
  const posicao = (c: CupomDeCalculo) => (c.tipo === 'frete' ? 2 : (c.tipo === 'percentual') === (politica.ordem === 'percentual_antes') ? 0 : 1)
  let melhor = { total: subtotal + carrinho.frete, passos: [] as Passo[] }
  const comCada = new Map<string, number>()

  const explorar = (conta: Conta, usados: CupomDeCalculo[], passos: Passo[]) => {
    const total = soma(conta.saldos) + conta.frete
    if (total < melhor.total || (total === melhor.total && passos.length < melhor.passos.length)) melhor = { total, passos }
    for (const u of usados) comCada.set(u.codigo, Math.min(comCada.get(u.codigo) ?? Infinity, total))
    if (usados.length >= politica.maxCupons || usados.some((u) => !u.acumula)) return
    const piso = usados.length ? posicao(usados.at(-1)!) : 0
    for (const c of aptos) {
      if (usados.includes(c) || posicao(c) < piso || (usados.length > 0 && !c.acumula)) continue
      const r = aplicar(c, conta, itens)
      explorar(r.conta, [...usados, c], [...passos, r.passo])
    }
  }
  explorar({ saldos: itens.map((i) => i.preco * i.qtd), frete: carrinho.frete }, [], [])

  for (const c of aptos) {
    if (melhor.passos.some((p) => p.codigo === c.codigo)) continue
    recusados.push({ codigo: c.codigo, motivo: c.acumula || !melhor.passos.length ? 'Rende menos' : 'Não acumula', comEle: comCada.get(c.codigo) })
  }
  const cheio = subtotal + carrinho.frete
  return { subtotal, frete: carrinho.frete, cheio, total: melhor.total, economia: cheio - melhor.total, passos: melhor.passos, recusados }
}
