import { DIA, HORA } from './tempo.ts'

export type EstadoCupom = 'agendado' | 'novo' | 'ativo' | 'esgotando' | 'expirado'
export interface Vida { inicio: string | null; fim: string | null; uso: number | null; primeiroEm: string; sumiu: boolean }

export const USO_ALTO = 80
const PRAZO_CURTO = 12 * HORA
/** Leituras bem-sucedidas seguidas sem o cupom até considerar que a fonte o retirou. */
export const FALTAS_PARA_SUMIR = 2

export function estadoDe(v: Vida, agora: Date): { estado: EstadoCupom; motivo: string } {
  const t = agora.getTime()
  const fim = v.fim ? Date.parse(v.fim) : null
  if (fim !== null && fim <= t) return { estado: 'expirado', motivo: 'Venceu' }
  if ((v.uso ?? 0) >= 100) return { estado: 'expirado', motivo: 'Esgotou' }
  if (v.sumiu) return { estado: 'expirado', motivo: 'Saiu das fontes' }
  if (v.inicio && Date.parse(v.inicio) > t) return { estado: 'agendado', motivo: 'Ainda não começou' }
  if ((v.uso ?? 0) >= USO_ALTO) return { estado: 'esgotando', motivo: `${v.uso}% usado` }
  if (fim !== null && fim - t <= PRAZO_CURTO) return { estado: 'esgotando', motivo: 'Vence em breve' }
  if (t - Date.parse(v.primeiroEm) < DIA) return { estado: 'novo', motivo: 'Visto há menos de um dia' }
  return { estado: 'ativo', motivo: 'Em uso' }
}

/** Queda brusca costuma ser página quebrada, não fim de todas as ofertas: conta como falha da fonte. */
export const leituraSuspeita = (antes: number, agora: number) => antes >= 4 && agora < antes * 0.3
