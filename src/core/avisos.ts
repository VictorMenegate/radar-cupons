import { DIA, HORA, MINUTO, mais, minutoDoDia } from './tempo.ts'

export interface ConfigAvisos {
  /** Minutos desde a meia-noite. Início igual ao fim desliga o silêncio. */
  silencioDe: number
  silencioAte: number
  limiteHora: number
  descansoMin: number
  /** Desconto mínimo sobre o preço cheio para virar oferta, em pontos-base. */
  descontoMinimo: number
  /** Queda sobre o último aviso do produto que justifica avisar de novo. */
  quedaMinima: number
  repetirDias: number
}
export interface Enviado { familia: string; em: Date }
export type Trava = 'silencio' | 'descanso' | 'limite'
export interface NaFila { id: number; familia: string; desconto: number; furaDescanso: boolean }
export interface Planejado { id: number; quando: Date; travas: Trava[] }

/** Fim do silêncio em que o instante cai, ou null. Entende a janela que atravessa a meia-noite. */
export function fimDoSilencio(cfg: Pick<ConfigAvisos, 'silencioDe' | 'silencioAte'>, t: Date): Date | null {
  const { silencioDe: de, silencioAte: ate } = cfg
  const m = minutoDoDia(t)
  const dentro = de < ate ? m >= de && m < ate : de > ate && (m >= de || m < ate)
  if (!dentro) return null
  const falta = (ate - m + 1440) % 1440
  const cheio = Math.floor(t.getTime() / MINUTO) * MINUTO
  return new Date(cheio + falta * MINUTO)
}

const abs = (a: Date, b: Date) => Math.abs(a.getTime() - b.getTime())

/**
 * Primeiro instante em que todas as travas deixam passar. Uma empurra para dentro da outra (o descanso
 * acaba no meio do silêncio), por isso repete até nada mudar. O tempo só avança, então termina.
 */
export function primeiraVaga(cfg: ConfigAvisos, familia: string, enviados: Enviado[], agora: Date, furaDescanso = false) {
  let t = agora
  const travas = new Set<Trava>()
  for (;;) {
    const silencio = fimDoSilencio(cfg, t)
    if (silencio) { t = silencio; travas.add('silencio'); continue }
    // Olha os dois lados: a fila tem envios já marcados para depois deste instante.
    const irmao = furaDescanso ? undefined : enviados.find((e) => e.familia === familia && abs(e.em, t) < cfg.descansoMin * MINUTO)
    if (irmao) { t = mais(irmao.em, cfg.descansoMin * MINUTO); travas.add('descanso'); continue }
    const vizinhos = enviados.filter((e) => abs(e.em, t) < HORA)
    if (vizinhos.length >= cfg.limiteHora) {
      t = mais(new Date(Math.min(...vizinhos.map((e) => e.em.getTime()))), HORA)
      travas.add('limite')
      continue
    }
    return { quando: t, travas: [...travas] }
  }
}

/** Marca hora para a fila inteira, do maior desconto ao menor. Cada marcado conta para os próximos. */
export function planejar(cfg: ConfigAvisos, fila: NaFila[], enviados: Enviado[], agora: Date): Planejado[] {
  const agenda = [...enviados]
  return fila.toSorted((a, b) => b.desconto - a.desconto || a.id - b.id).map((f) => {
    const vaga = primeiraVaga(cfg, f.familia, agenda, agora, f.furaDescanso)
    agenda.push({ familia: f.familia, em: vaga.quando })
    return { id: f.id, ...vaga }
  })
}

export interface Oferta { preco: number; cheio: number; alvo: number | null }
/** `ultimo` é o aviso mais recente do mesmo produto. */
export function mereceAviso(cfg: ConfigAvisos, o: Oferta, ultimo: { preco: number; em: Date } | null, agora: Date): { avisa: boolean; motivo: string; furaDescanso: boolean } {
  const nao = (motivo: string) => ({ avisa: false, motivo, furaDescanso: false })
  const noAlvo = o.alvo !== null && o.preco <= o.alvo
  const bom = o.preco < o.cheio && (o.cheio - o.preco) * 10_000 >= o.cheio * cfg.descontoMinimo
  if (!noAlvo && !bom) return nao('Desconto baixo')
  const motivo = noAlvo ? 'Preço no alvo' : 'Desconto bom'
  if (!ultimo || agora.getTime() - ultimo.em.getTime() >= cfg.repetirDias * DIA) return { avisa: true, motivo, furaDescanso: false }
  const caiu = o.preco < ultimo.preco && (ultimo.preco - o.preco) * 10_000 >= ultimo.preco * cfg.quedaMinima
  return caiu ? { avisa: true, motivo: 'Caiu mais', furaDescanso: true } : nao('Já avisado')
}
