export type TipoCupom = 'percentual' | 'fixo' | 'frete'

/** Regras completas de um cupom, já com os padrões aplicados. */
export interface Regras {
  tipo: TipoCupom
  /** Percentual e frete em pontos-base (1500 = 15%); fixo em centavos. */
  valor: number
  minimo: number
  teto: number | null
  categoria: string | null
  primeiraCompra: boolean
  acumula: boolean
  inicio: string | null
  fim: string | null
  /** Quanto do limite de usos já foi, de 0 a 100. */
  uso: number | null
}

/** O que uma fonte disse. Campo ausente é "não informado", diferente de "não tem". */
export interface Observado extends Partial<Omit<Regras, 'tipo' | 'valor'>> {
  codigo: string
  loja: string
  tipo: TipoCupom
  valor: number
}

const real = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
const cheio = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })
const nbsp = /\u00a0/g
export const brl = (c: number) => real.format(c / 100).replace(nbsp, ' ')
/** Sem centavos quando são zero: "R$ 80". */
export const brlCurto = (c: number) => (c % 100 ? brl(c) : cheio.format(c / 100).replace(nbsp, ' '))
export const porcento = (pb: number) => `${(pb / 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`

export function descreverDesconto(r: Pick<Regras, 'tipo' | 'valor'>) {
  if (r.tipo === 'fixo') return brlCurto(r.valor)
  if (r.tipo === 'percentual') return porcento(r.valor)
  return r.valor === 10_000 ? 'Frete grátis' : `Frete ${porcento(r.valor)} menor`
}

export function condicoes(r: Regras): string[] {
  return [
    r.categoria ? `Só ${r.categoria}` : null,
    r.minimo ? `Mínimo ${brlCurto(r.minimo)}` : null,
    r.teto !== null ? `Até ${brlCurto(r.teto)}` : null,
    r.primeiraCompra ? 'Primeira compra' : null,
    r.acumula ? 'Acumula' : null,
  ].filter((t) => t !== null)
}
