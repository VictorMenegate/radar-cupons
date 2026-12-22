import type { Observado, Regras } from './cupom.ts'

export interface Avistamento { fonte: string; confianca: number; vistoEm: string; dados: Observado }
export interface Divergencia { campo: Campo; valores: { fonte: string; valor: string | number | boolean | null }[] }
export interface Fundido { regras: Regras; origem: Partial<Record<Campo, string>>; divergencias: Divergencia[] }
const CAMPOS = ['minimo', 'teto', 'categoria', 'primeiraCompra', 'acumula', 'inicio', 'fim'] as const
type Campo = 'desconto' | (typeof CAMPOS)[number]

/** Uma fonte informa segundos e a outra não: a mesma hora e minuto é o mesmo prazo. */
const comparavel = (campo: Campo, v: unknown) => ((campo === 'inicio' || campo === 'fim') && typeof v === 'string' ? v.slice(0, 16) : v)

/**
 * O mesmo código na mesma loja é um cupom só. Cada campo vem da fonte mais confiável que o informou
 * (empate: a leitura mais recente), então uma fonte fraca ainda completa o que a forte não disse.
 */
export function fundir(avistamentos: Avistamento[]): Fundido {
  if (!avistamentos.length) throw new Error('Nada para fundir')
  const ordem = avistamentos.toSorted((a, b) => b.confianca - a.confianca || b.vistoEm.localeCompare(a.vistoEm) || a.fonte.localeCompare(b.fonte))
  const lider = ordem[0]!
  // Tipo e valor andam juntos: 15 de uma fonte com "percentual" de outra não descreve cupom nenhum.
  const regras: Regras = {
    tipo: lider.dados.tipo, valor: lider.dados.valor,
    minimo: 0, teto: null, categoria: null, primeiraCompra: false, acumula: false, inicio: null, fim: null, uso: null,
  }
  const origem: Fundido['origem'] = { desconto: lider.fonte }
  const divergencias: Divergencia[] = []
  const descontos = ordem.map((a) => ({ fonte: a.fonte, valor: `${a.dados.tipo}:${a.dados.valor}` }))
  if (new Set(descontos.map((d) => d.valor)).size > 1) divergencias.push({ campo: 'desconto', valores: descontos })
  for (const campo of CAMPOS) {
    const quem = ordem.filter((a) => a.dados[campo] !== undefined)
    if (!quem.length) continue
    Object.assign(regras, { [campo]: quem[0]!.dados[campo] })
    origem[campo] = quem[0]!.fonte
    const valores = quem.map((a) => ({ fonte: a.fonte, valor: a.dados[campo]! }))
    if (new Set(quem.map((a) => comparavel(campo, a.dados[campo]))).size > 1) divergencias.push({ campo, valores })
  }
  // O contador de usos só anda para a frente: o maior número é o mais novo, venha de quem vier.
  const usos = ordem.map((a) => a.dados.uso).filter((u): u is number => typeof u === 'number')
  if (usos.length) regras.uso = Math.max(...usos)
  return { regras, origem, divergencias }
}
