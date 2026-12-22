export const VARIAVEIS = ['produto', 'de', 'por', 'desconto', 'loja', 'cupons', 'validade'] as const
export type Variavel = (typeof VARIAVEIS)[number]
export type Valores = Record<Variavel, string | null>

/** Devolve o primeiro problema do modelo, ou null. */
export function validarModelo(modelo: string): string | null {
  let aberto = false
  for (const c of modelo) {
    if (c === '[') { if (aberto) return 'Colchete dentro de colchete'; aberto = true }
    if (c === ']') { if (!aberto) return 'Colchete fechado sem abrir'; aberto = false }
  }
  if (aberto) return 'Falta fechar um colchete'
  for (const m of modelo.matchAll(/\{([^{}]*)\}/g)) {
    if (!(VARIAVEIS as readonly string[]).includes(m[1]!)) return `Campo desconhecido: {${m[1]}}`
  }
  if (/[{}]/.test(modelo.replace(/\{[^{}]*\}/g, ''))) return 'Chave sem par'
  return modelo.trim() ? null : 'Modelo vazio'
}

const SUMIU = '\u0000'

/** Trecho entre colchetes some quando algum campo dele está vazio. A troca é uma passada só: o valor nunca é relido como modelo. */
export function preencher(modelo: string, valores: Valores): string {
  const erro = validarModelo(modelo)
  if (erro) throw new Error(erro)
  const trocar = (t: string) => t.replace(/\{(\w+)\}/g, (_, v: Variavel) => valores[v] ?? '')
  const partes = modelo.split(/(\[[^\]]*\])/).map((p) => {
    if (!p.startsWith('[')) return trocar(p)
    const campos = [...p.matchAll(/\{(\w+)\}/g)].map((m) => m[1] as Variavel)
    return campos.some((v) => !valores[v]) ? SUMIU : trocar(p.slice(1, -1))
  })
  // Linha que ficou só com trechos sumidos sai inteira, sem deixar buraco.
  return partes.join('').split('\n').filter((l) => !l.includes(SUMIU) || l.replaceAll(SUMIU, '').trim()).join('\n').replaceAll(SUMIU, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}
