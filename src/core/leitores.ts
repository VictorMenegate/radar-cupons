import { interpretarCampos, interpretarTexto, type Campos, type Contexto, type Lido } from './interpretar.ts'

export type Formato = 'json' | 'csv' | 'texto'
export type Linha = { bruto: string } & Lido

function linhaCsv(linha: string): string[] {
  const saida: string[] = []
  let atual = ''
  let aspas = false
  for (let i = 0; i < linha.length; i++) {
    const c = linha[i]!
    if (aspas && c === '"' && linha[i + 1] === '"') { atual += '"'; i++ }
    else if (c === '"') aspas = !aspas
    else if (c === ';' && !aspas) { saida.push(atual); atual = '' }
    else atual += c
  }
  return [...saida, atual].map((s) => s.trim())
}

const COLUNAS: Record<string, keyof Campos> = {
  loja: 'loja', codigo: 'codigo', desconto: 'desconto', minimo: 'minimo', teto: 'teto', categoria: 'categoria',
  primeira_compra: 'primeira', acumula: 'acumula', inicio: 'inicio', fim: 'fim', uso: 'uso',
}

/** Um item ruim vira recusa com motivo; só o envelope quebrado derruba a leitura inteira. */
export function lerPayload(formato: Formato, payload: string, ctx: Contexto, lojaPadrao?: string): Linha[] {
  if (formato === 'texto') {
    return payload.split('\n').map((l) => l.trim()).filter(Boolean).map((bruto) => ({ bruto, ...interpretarTexto(bruto, ctx, lojaPadrao) }))
  }
  let itens: { bruto: string; campos: Campos }[]
  if (formato === 'json') {
    let raiz: unknown
    try { raiz = JSON.parse(payload) } catch { throw new Error('Resposta não é JSON') }
    const lista = (raiz as { cupons?: unknown } | null)?.cupons
    if (!Array.isArray(lista)) throw new Error('Feed sem a lista “cupons”')
    itens = lista.map((o: unknown) => ({ bruto: JSON.stringify(o), campos: mapear(Object.entries(o !== null && typeof o === 'object' ? o : {})) }))
  } else {
    const [cabecalho, ...linhas] = payload.split(/\r?\n/).filter((l) => l.trim())
    const nomes = linhaCsv(cabecalho ?? '')
    if (!nomes.includes('codigo')) throw new Error('Planilha sem a coluna “codigo”')
    itens = linhas.map((bruto) => ({ bruto, campos: mapear(linhaCsv(bruto).map((v, i) => [nomes[i] ?? '', v])) }))
  }
  return itens.map(({ bruto, campos }) => ({ bruto, ...interpretarCampos({ ...campos, loja: campos.loja || lojaPadrao }, ctx) }))
}

function mapear(pares: [string, unknown][]): Campos {
  const c: Campos = {}
  for (const [nome, valor] of pares) {
    const campo = COLUNAS[nome]
    if (campo && valor !== null && valor !== undefined && valor !== '') c[campo] = String(valor)
  }
  return c
}
