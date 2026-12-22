import type { ReactNode } from 'react'
import { avisar } from '../kit/ui.tsx'

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`
/** "5 h", "3 dias": tamanho do intervalo, sem dizer se é passado. */
export function quanto(ms: number) {
  const min = Math.max(1, Math.round(Math.abs(ms) / 60_000))
  if (min < 60) return `${min} min`
  if (min < 48 * 60) return `${Math.floor(min / 60)} h`
  return plural(Math.floor(min / 1440), 'dia', 'dias')
}
export const ha = (iso: string) => `há ${quanto(Date.now() - Date.parse(iso))}`
export const daqui = (iso: string) => (Date.parse(iso) <= Date.now() ? 'agora' : `em ${quanto(Date.parse(iso) - Date.now())}`)
export const hora = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })

export async function copiar(texto: string) {
  try { await navigator.clipboard.writeText(texto); avisar(`${texto} copiado`) } catch { avisar('O navegador não deixou copiar', 'ruim') }
}
export const NomeLoja = (p: { slug: string; children: ReactNode }) => <span className={`nome-loja loja-${p.slug}`}>{p.children}</span>
