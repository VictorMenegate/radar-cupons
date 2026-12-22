import type { Formato } from '../core/leitores.ts'
import { DIA, HORA, diaHora, mais } from '../core/tempo.ts'
import type { Db } from './db.ts'

/** Contrato de uma fonte: devolve o conteúdo bruto ou lança. Uma fonte real entra por aqui. */
export interface Adaptador { ler(agora: Date): Promise<string> }
export type Simulacao = 'normal' | 'fora' | 'vazia' | 'quebrada'

export interface Mundo {
  id: number; loja: string; codigo: string; tipo: 'percentual' | 'fixo' | 'frete'; valor: number
  minimo: number | null; teto: number | null; categoria: string | null; primeira: number; acumula: number
  entra: string; sai: string | null; fim: string | null; uso: number | null; ritmo: number; fontes: string; mural: string | null
}

const reais = (c: number) => (c / 100).toFixed(2)
const brasileiro = (c: number) => `R$ ${(c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`
const desconto = (m: Mundo) => (m.tipo === 'fixo' ? brasileiro(m.valor) : m.tipo === 'frete' ? 'Frete grátis' : `${m.valor / 100}%`)
const usoEm = (m: Mundo, t: Date) => (m.uso === null ? null : Math.min(100, Math.round(m.uso + (m.ritmo * (t.getTime() - Date.parse(m.entra))) / HORA)))
const simNao = (n: number) => (n ? 'sim' : 'não')

function escrever(formato: Formato, lista: Mundo[], agora: Date): string {
  if (formato === 'json') {
    return JSON.stringify({ cupons: lista.map((m) => ({
      codigo: m.codigo, loja: m.loja, desconto: desconto(m), minimo: m.minimo && reais(m.minimo), teto: m.teto && reais(m.teto),
      categoria: m.categoria ?? 'todas', primeira_compra: !!m.primeira, acumula: !!m.acumula, inicio: m.entra, fim: m.fim, uso: usoEm(m, agora),
    })) })
  }
  if (formato === 'csv') {
    return ['codigo;desconto;minimo;teto;categoria;primeira_compra;acumula;fim;uso', ...lista.map((m) => [
      m.codigo, desconto(m), m.minimo ? brasileiro(m.minimo) : '', m.teto ? brasileiro(m.teto) : '', m.categoria ?? 'todas',
      simNao(m.primeira), simNao(m.acumula), m.fim ? diaHora(new Date(m.fim)) : '', usoEm(m, agora) ?? '',
    ].join(';'))].join('\n')
  }
  return lista.map((m) => m.mural ?? [
    `Cupom ${m.codigo} na ${m.loja}: ${desconto(m)}${m.categoria ? ` em ${m.categoria.toLowerCase()}` : ''}`,
    m.minimo ? `mínimo ${brasileiro(m.minimo)}` : '', m.teto ? `máximo ${brasileiro(m.teto)}` : '',
    m.fim ? `até ${diaHora(new Date(m.fim))}` : '', m.primeira ? 'só primeira compra' : '', m.acumula ? 'acumula' : '',
  ].filter(Boolean).join(', ')).join('\n')
}

const CONVERSA = ['Alguém tem cupom de café para hoje?', 'Até 70% OFF em ferramentas, corre', 'JARDIM30 funcionou para alguém?']

export function adaptadorSimulado(db: Db, fonte: { slug: string; formato: Formato; simulacao: Simulacao }): Adaptador {
  return {
    async ler(agora) {
      if (fonte.simulacao === 'fora') throw new Error('Sem resposta (503)')
      if (fonte.simulacao === 'quebrada') return '<html><body>Página em manutenção</body></html>'
      const t = agora.toISOString()
      const lista = fonte.simulacao === 'vazia' ? [] : db.all<Mundo>(
        `SELECT m.* FROM mundo m WHERE entra <= ? AND (sai IS NULL OR sai > ?) AND (fim IS NULL OR fim > ?)
         AND EXISTS (SELECT 1 FROM json_each(m.fontes) WHERE value = ?) ORDER BY m.id`, t, t, t, fonte.slug)
      const texto = escrever(fonte.formato, lista, agora)
      return fonte.slug === 'mural' && fonte.simulacao === 'normal' ? `${texto}\n${CONVERSA.join('\n')}` : texto
    },
  }
}

const MOTES = ['GIRO', 'SAFRA', 'TRILHA', 'RABISCO', 'OFICINA', 'BROTO', 'RELAMPAGO', 'PAUTA']
const CATEGORIA: Record<string, string> = { SAFRA: 'Café', TRILHA: 'Esporte', RABISCO: 'Papelaria', OFICINA: 'Ferramentas', BROTO: 'Plantas', PAUTA: 'Papelaria' }
const VAGAS = 30

/** Uma novidade por rodada, até encher: a coleta ao vivo sempre tem o que mostrar sem crescer sem fim. */
export function avancarMundo(db: Db, agora: Date) {
  const vivos = db.get<{ n: number }>('SELECT count(*) n FROM mundo WHERE (fim IS NULL OR fim > ?1) AND (sai IS NULL OR sai > ?1)', agora.toISOString())!.n
  if (vivos >= VAGAS) return
  const n = db.get<{ n: number }>('SELECT coalesce(max(id), 0) + 1 n FROM mundo')!.n
  const mote = MOTES[n % MOTES.length]!
  const [loja, fontes] = ([['Mercadão', ['feed-mercadao', 'mural']], ['Vitrine', ['planilha-vitrine']], ['Praça Nova', ['boletim-praca', 'mural']]] as const)[n % 3]!
  const fixo = n % 4 === 0
  db.run(
    `INSERT INTO mundo (loja, codigo, tipo, valor, minimo, teto, categoria, acumula, entra, fim, uso, ritmo, fontes) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    loja, `${mote}${10 + n}`, fixo ? 'fixo' : 'percentual', fixo ? 1000 + (n % 5) * 500 : 800 + (n % 9) * 100,
    fixo ? 9000 : (n % 3) * 3000, fixo ? null : 2500 + (n % 4) * 1000, CATEGORIA[mote] ?? null, n % 2,
    agora.toISOString(), mais(agora, 8 * HORA + (n % 5) * 0.5 * DIA).toISOString(), 0, 2 + (n % 5), JSON.stringify(fontes))
}
