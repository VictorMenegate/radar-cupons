/** Horário de Brasília com deslocamento fixo: o país não tem horário de verão desde 2019. */
const FUSO = -3 * 3_600_000
export const MINUTO = 60_000
export const HORA = 60 * MINUTO
export const DIA = 24 * HORA

export function local(d: Date) {
  const l = new Date(d.getTime() + FUSO)
  return { ano: l.getUTCFullYear(), mes: l.getUTCMonth() + 1, dia: l.getUTCDate(), hora: l.getUTCHours(), minuto: l.getUTCMinutes() }
}

/** Monta um instante a partir da hora de Brasília; null quando a data não existe (31/02). */
export function deLocal(ano: number, mes: number, dia: number, hora = 0, minuto = 0, segundo = 0): Date | null {
  if (mes < 1 || mes > 12 || hora > 23 || minuto > 59) return null
  const l = new Date(Date.UTC(ano, mes - 1, dia, hora, minuto, segundo))
  if (l.getUTCDate() !== dia || l.getUTCMonth() !== mes - 1) return null
  return new Date(l.getTime() - FUSO)
}

export const minutoDoDia = (d: Date) => local(d).hora * 60 + local(d).minuto
export const mais = (d: Date, ms: number) => new Date(d.getTime() + ms)
const dois = (n: number) => String(n).padStart(2, '0')
export const relogio = (minutos: number) => `${dois(Math.floor(minutos / 60))}:${dois(minutos % 60)}`
export function diaHora(d: Date) {
  const l = local(d)
  return `${dois(l.dia)}/${dois(l.mes)} às ${dois(l.hora)}:${dois(l.minuto)}`
}
