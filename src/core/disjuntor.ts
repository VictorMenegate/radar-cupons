import { HORA, MINUTO, mais } from './tempo.ts'

export interface Disjuntor {
  estado: 'fechado' | 'aberto' | 'meia'
  /** Falhas seguidas. */
  falhas: number
  /** Aberturas seguidas sem nenhum sucesso no meio: dobra a espera. */
  aberturas: number
  liberaEm: string | null
}
export const LIMITE_FALHAS = 3
const ESPERA = 60 * MINUTO
const ESPERA_MAX = 8 * HORA
export const NOVO: Disjuntor = { estado: 'fechado', falhas: 0, aberturas: 0, liberaEm: null }

/** Antes de ler. Aberto com a espera cumprida vira meia abertura: passa uma tentativa só. */
export function consultar(d: Disjuntor, agora: Date): { passa: boolean; disjuntor: Disjuntor } {
  if (d.estado !== 'aberto') return { passa: true, disjuntor: d }
  if (d.liberaEm && Date.parse(d.liberaEm) > agora.getTime()) return { passa: false, disjuntor: d }
  return { passa: true, disjuntor: { ...d, estado: 'meia' } }
}

export const sucesso = (): Disjuntor => ({ ...NOVO })

export function falha(d: Disjuntor, agora: Date): Disjuntor {
  const falhas = d.falhas + 1
  if (d.estado === 'fechado' && falhas < LIMITE_FALHAS) return { ...d, falhas }
  const espera = Math.min(ESPERA * 2 ** d.aberturas, ESPERA_MAX)
  return { estado: 'aberto', falhas, aberturas: d.aberturas + 1, liberaEm: mais(agora, espera).toISOString() }
}
