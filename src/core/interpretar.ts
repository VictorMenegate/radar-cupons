import type { Observado, TipoCupom } from './cupom.ts'
import { deLocal, local, mais, DIA } from './tempo.ts'

export interface Contexto { agora: Date; lojas: string[]; categorias: string[] }
export type Lido = { ok: true; cupom: Observado } | { ok: false; erro: string }

/** Campos soltos, do jeito que um feed ou planilha entrega: tudo texto. */
export interface Campos {
  loja?: string; codigo?: string; desconto?: string; minimo?: string; teto?: string; categoria?: string
  primeira?: string; acumula?: string; inicio?: string; fim?: string; uso?: string
}

export const dobrar = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
const chave = (s: string) => dobrar(s).toLowerCase().trim()
const recusar = (erro: string): Lido => ({ ok: false, erro })

export function lerCentavos(texto: string): number | null {
  const t = texto.replace(/r\$|\s/gi, '').replace(/[.,]$/, '')
  // "1.234,56", "80,5", "80" e também "80.50", que feeds em JSON costumam mandar.
  if (/^(\d{1,3}(\.\d{3})+|\d+)(,\d{1,2})?$/.test(t)) return Math.round(Number(t.replaceAll('.', '').replace(',', '.')) * 100)
  if (/^\d+\.\d{1,2}$/.test(t)) return Math.round(Number(t) * 100)
  return null
}

export function lerCodigo(texto: string): string | null {
  const t = dobrar(texto).toUpperCase().replace(/[\s"'“”#]/g, '')
  return /^[A-Z0-9_-]{3,20}$/.test(t) ? t : null
}

export function lerDesconto(texto: string): { tipo: TipoCupom; valor: number } | string {
  const t = chave(texto)
  if (/ate \d+([.,]\d+)?\s*%/.test(t)) return 'Desconto variável (“até X%”)'
  const p = /(\d+(?:[.,]\d+)?)\s*%/.exec(t)
  if (p) {
    const valor = Math.round(Number(p[1]!.replace(',', '.')) * 100)
    if (valor <= 0 || valor > 10_000) return 'Percentual fora de 0 a 100'
    return { tipo: /frete(?! gratis)/.test(t) ? 'frete' : 'percentual', valor }
  }
  if (/frete gratis/.test(t)) return { tipo: 'frete', valor: 10_000 }
  const m = /r\$\s*\d[\d.]*(?:,\d{1,2})?/.exec(t)
  const c = m && lerCentavos(m[0])
  return c ? { tipo: 'fixo', valor: c } : 'Sem valor de desconto'
}

/** Aceita ISO, "24/12", "24/12/2026", "24/12 às 18h30", "hoje" e "amanhã". Sem hora vale o dia inteiro. */
export function lerData(texto: string, agora: Date, lado: 'inicio' | 'fim'): Date | null {
  const t = chave(texto)
  if (/^\d{4}-\d{2}-\d{2}t/.test(t)) {
    const d = new Date(texto.trim())
    return Number.isNaN(d.getTime()) ? null : d
  }
  const m = /^(?:(hoje|amanha)|(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?)(?:,?\s*(?:as\s*)?(\d{1,2})(?:h|:)(\d{2})?)?$/.exec(t)
  if (!m) return null
  const [h, mi, s] = m[5] ? [Number(m[5]), Number(m[6] ?? 0), 0] : lado === 'fim' ? [23, 59, 59] : [0, 0, 0]
  if (m[1]) {
    const d = local(m[1] === 'hoje' ? agora : mais(agora, DIA))
    return deLocal(d.ano, d.mes, d.dia, h, mi, s)
  }
  const [dia, mes] = [Number(m[2]), Number(m[3])]
  if (m[4]) return deLocal(Number(m[4]) + (m[4].length === 2 ? 2000 : 0), mes, dia, h, mi, s)
  // Sem ano, vale a ocorrência mais próxima: em dezembro, "05/01" é do ano que vem e "20/12" acabou de passar.
  const ano = local(agora).ano
  const opcoes = [ano - 1, ano, ano + 1].map((a) => deLocal(a, mes, dia, h, mi, s)).filter((d) => d !== null)
  const longe = (d: Date) => Math.abs(d.getTime() - agora.getTime())
  return opcoes.sort((a, b) => longe(a) - longe(b))[0] ?? null
}

const achar = (lista: string[], texto: string) => lista.find((x) => chave(x) === chave(texto))
const SIM = /^(sim|s|true|1)$/i
const NAO = /^(nao|n|false|0)$/i

export function interpretarCampos(c: Campos, ctx: Contexto): Lido {
  const codigo = lerCodigo(c.codigo ?? '')
  if (!codigo) return recusar('Sem código válido')
  const loja = achar(ctx.lojas, c.loja ?? '')
  if (!loja) return recusar(c.loja ? `Loja desconhecida: ${c.loja}` : 'Loja não informada')
  const d = lerDesconto(c.desconto ?? '')
  if (typeof d === 'string') return recusar(d)
  const cupom: Observado = { codigo, loja, ...d }
  for (const campo of ['minimo', 'teto'] as const) {
    if (!c[campo]) continue
    const v = lerCentavos(c[campo])
    if (v === null) return recusar(`Valor ilegível em ${campo}: ${c[campo]}`)
    if (campo === 'teto' && v === 0) cupom.teto = null
    else cupom[campo] = v
  }
  for (const campo of ['inicio', 'fim'] as const) {
    if (!c[campo]) continue
    const v = lerData(c[campo], ctx.agora, campo)
    if (!v) return recusar(`Data ilegível: ${c[campo]}`)
    cupom[campo] = v.toISOString()
  }
  if (cupom.inicio && cupom.fim && cupom.inicio >= cupom.fim) return recusar('Termina antes de começar')
  if (c.categoria) {
    if (/^(todas?|tudo)$/i.test(c.categoria)) cupom.categoria = null
    else {
      const cat = achar(ctx.categorias, c.categoria)
      // Ignorar a restrição faria o cupom valer onde não vale.
      if (!cat) return recusar(`Categoria desconhecida: ${c.categoria}`)
      cupom.categoria = cat
    }
  }
  for (const [campo, destino] of [['primeira', 'primeiraCompra'], ['acumula', 'acumula']] as const) {
    const t = dobrar(c[campo] ?? '')
    if (SIM.test(t)) cupom[destino] = true
    else if (NAO.test(t)) cupom[destino] = false
  }
  if (c.uso) {
    const u = Number(c.uso.replace('%', '').replace(',', '.'))
    if (Number.isFinite(u) && u >= 0) cupom.uso = Math.min(100, Math.round(u))
  }
  return { ok: true, cupom }
}

const PALAVRAS = new Set(['CUPOM', 'CODIGO', 'FRETE', 'GRATIS', 'DESCONTO', 'PRIMEIRA', 'COMPRA', 'ACUMULA', 'MINIMO', 'MAXIMO', 'HOJE', 'AMANHA', 'CORRE', 'VALE', 'TETO', 'OFERTA', 'PROMO'])
function acharCodigo(t: string): string | null {
  const parece = (s: string) => !PALAVRAS.has(s.toUpperCase()) && (/\d/.test(s) ? /[A-Za-z]/.test(s) : s.length >= 4 && s === s.toUpperCase())
  const marcado = /\b(?:cupom|codigo|use)\s*:?\s*["“#]?([A-Za-z0-9_-]{3,20})/gi
  for (const m of t.matchAll(marcado)) if (parece(m[1]!)) return m[1]!
  for (const m of t.matchAll(/\b[A-Z][A-Z0-9_-]{3,19}\b/g)) if (parece(m[0])) return m[0]
  return null
}

/** Lê uma frase escrita por gente: "CAFE15 no Mercadão: 15% em café, mínimo R$ 80, máximo R$ 30, até 24/12". */
export function interpretarTexto(texto: string, ctx: Contexto, lojaPadrao?: string): Lido {
  const t = dobrar(texto).replace(/\s+/g, ' ')
  const codigo = acharCodigo(t)
  if (!codigo) return recusar('Sem código válido')
  let resto = t.replace(codigo, ' ')
  const tirar = (re: RegExp) => {
    const m = re.exec(resto)
    if (m) resto = resto.replace(m[0], ' ')
    return m?.[1]
  }
  const valor = String.raw`R?\$?\s*\d[\d.]*(?:,\d{1,2})?(?![\d.,]*\s*%|\d*\/)`
  const minimo = tirar(new RegExp(String.raw`\b(?:min(?:imo)?\.?|acima de|a partir de|compras? de)\s*(?:de\s*)?:?\s*(${valor})`, 'i'))
  const teto = tirar(/\b(?:max(?:imo)?\.?|limitado a|teto|ate)\s*(?:de\s*)?:?\s*(R\$\s*\d[\d.]*(?:,\d{1,2})?)/i)
  const dia = String.raw`(?:hoje|amanha|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)(?:,?\s*(?:as\s*)?\d{1,2}(?:h|:)(?:\d{2})?)?`
  const inicio = tirar(new RegExp(String.raw`\b(?:a partir de|comeca(?: em)?|desde)\s+(${dia})`, 'i'))
  const fim = tirar(new RegExp(String.raw`\b(?:ate|vence(?: em)?|validade:?|so)\s+(${dia})`, 'i'))
  const contem = (nome: string) => new RegExp(String.raw`\b${chave(nome).replace(/[^a-z0-9 ]/g, '.')}\b`).test(resto.toLowerCase())
  const categorias = ctx.categorias.filter(contem)
  if (categorias.length > 1) return recusar('Mais de uma categoria no texto')
  return interpretarCampos({
    codigo, desconto: resto, minimo, teto, inicio, fim,
    loja: ctx.lojas.find(contem) ?? lojaPadrao,
    categoria: categorias[0],
    primeira: /primeira compra|novos? clientes?/i.test(resto) ? 'sim' : undefined,
    acumula: /nao (?:e )?acumul/i.test(resto) ? 'nao' : /acumul/i.test(resto) ? 'sim' : undefined,
  }, ctx)
}
