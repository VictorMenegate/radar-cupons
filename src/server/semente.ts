import { HORA, mais } from '../core/tempo.ts'
import { coletar } from './coleta.ts'
import type { Db } from './db.ts'

export const MODELO = '{produto}\n[De {de} por {por} ({desconto} a menos)]\nLoja: {loja}\n[Cupom: {cupons}]\n[Vale até {validade}]'

type Produto = [nome: string, familia: string, categoria: string, precos: (number | null)[], alvo?: number, monitorado?: 0]
const PRODUTOS: Produto[] = [
  ['Café torra média, 1 kg', 'Café em grãos', 'Café', [8990, 9290, 8790], 7200],
  ['Café torra clara, 250 g', 'Café em grãos', 'Café', [3490, 3290, null]],
  ['Moedor manual inox', 'Moedores', 'Café', [15990, 14990, 16490], 12000],
  ['Moedor elétrico 40 mm', 'Moedores', 'Café', [48900, 51900, 47900]],
  ['Caderno pautado A5', 'Cadernos', 'Papelaria', [4290, 3990, 4190]],
  ['Caderno pontilhado A4', 'Cadernos', 'Papelaria', [6490, 6290, null]],
  ['Caneta tinteiro, pena F', 'Canetas', 'Papelaria', [12900, 13900, 12490], 9900],
  ['Canetas gel, 12 cores', 'Canetas', 'Papelaria', [3890, 3690, 3990]],
  ['Parafusadeira 12 V', 'Furadeiras', 'Ferramentas', [27900, null, 26990], 23000],
  ['Furadeira de impacto 650 W', 'Furadeiras', 'Ferramentas', [31900, null, 32900]],
  ['Jogo de chaves, 24 peças', 'Chaves', 'Ferramentas', [11990, 12490, 10990]],
  ['Vaso de cerâmica 22 cm', 'Vasos', 'Plantas', [7990, 8490, 7690]],
  ['Kit de jardinagem, 5 peças', 'Jardim', 'Plantas', [9990, 9490, null], 8000],
  ['Halteres 5 kg, par', 'Halteres', 'Esporte', [14990, 15490, 13990]],
  ['Tapete de ioga 6 mm', 'Ioga', 'Esporte', [11900, 10990, 12490]],
  ['Garrafa térmica 950 ml', 'Garrafas', 'Esporte', [13990, 12990, 13490], undefined, 0],
]

interface Oferta {
  loja: 'Mercadão' | 'Vitrine' | 'Praça Nova'; codigo: string; tipo?: 'fixo' | 'frete'; valor: number; minimo?: number; teto?: number; categoria?: string
  primeira?: 1; acumula?: 1; /** Horas a partir de agora. */ entra?: number; sai?: number; fim?: number; uso?: number; ritmo?: number; fontes: string[]; mural?: string
}
const [FEED, PLANILHA, BOLETIM, MURAL, CLUBE] = ['feed-mercadao', 'planilha-vitrine', 'boletim-praca', 'mural', 'clube'] as const
const OFERTAS: Oferta[] = [
  { loja: 'Mercadão', codigo: 'CAFE15', valor: 1500, minimo: 8000, teto: 3000, categoria: 'Café', acumula: 1, fim: 9, uso: 30, ritmo: 1, fontes: [FEED, CLUBE, MURAL], mural: 'Cupom CAFE15 no Mercadão: 15% em café, mínimo R$ 60, máximo R$ 30' },
  { loja: 'Mercadão', codigo: 'BEMVINDO30', tipo: 'fixo', valor: 3000, minimo: 15000, primeira: 1, uso: 12, ritmo: 0.1, fontes: [FEED, MURAL] },
  { loja: 'Mercadão', codigo: 'LEVA20', tipo: 'fixo', valor: 2000, minimo: 20000, acumula: 1, fim: 76, uso: 45, ritmo: 0.4, fontes: [FEED, CLUBE] },
  { loja: 'Mercadão', codigo: 'PAPEL12', valor: 1200, categoria: 'Papelaria', acumula: 1, entra: -14, fim: 120, uso: 5, ritmo: 0.9, fontes: [FEED] },
  { loja: 'Mercadão', codigo: 'OFICINA18', valor: 1800, teto: 5000, categoria: 'Ferramentas', entra: -5, fim: 52, uso: 60, ritmo: 5.2, fontes: [FEED, MURAL] },
  { loja: 'Mercadão', codigo: 'FRETELIVRE', tipo: 'frete', valor: 10000, minimo: 7900, acumula: 1, fontes: [FEED] },
  { loja: 'Mercadão', codigo: 'MADRUGA10', valor: 1000, teto: 1500, fim: -6, uso: 40, ritmo: 1, fontes: [FEED, MURAL] },
  { loja: 'Mercadão', codigo: 'TREINO25', valor: 2500, teto: 4000, categoria: 'Esporte', entra: -40, uso: 35, ritmo: 2.1, fim: 60, fontes: [FEED] },
  { loja: 'Vitrine', codigo: 'VITRINE10', valor: 1000, teto: 4000, acumula: 1, fim: 240, uso: 22, ritmo: 0.2, fontes: [PLANILHA, CLUBE, MURAL] },
  { loja: 'Vitrine', codigo: 'MAIS15', tipo: 'fixo', valor: 1500, minimo: 10000, acumula: 1, fim: 30, uso: 38, ritmo: 0.7, fontes: [PLANILHA] },
  { loja: 'Vitrine', codigo: 'MOVIMENTO20', valor: 2000, teto: 2500, categoria: 'Esporte', entra: -9, fim: 100, uso: 3, ritmo: 1, fontes: [PLANILHA, MURAL] },
  { loja: 'Vitrine', codigo: 'JARDIM20', valor: 2000, minimo: 9000, teto: 3500, categoria: 'Plantas', entra: -26, fim: 5, uso: 50, ritmo: 1.1, fontes: [PLANILHA] },
  { loja: 'Vitrine', codigo: 'ESCRITA25', valor: 2500, teto: 2000, categoria: 'Papelaria', entra: -30, sai: -5, uso: 20, ritmo: 1, fontes: [PLANILHA, MURAL] },
  { loja: 'Vitrine', codigo: 'GIRASSOL', tipo: 'fixo', valor: 1200, minimo: 3000, categoria: 'Papelaria', entra: -1, fim: 44, fontes: [MURAL], mural: 'GIRASSOL na Vitrine tá dando R$ 12 de desconto em papelaria a partir de R$ 30' },
  { loja: 'Vitrine', codigo: 'ENTREGA0', tipo: 'frete', valor: 10000, acumula: 1, fim: 150, uso: 15, ritmo: 0.4, fontes: [PLANILHA] },
  { loja: 'Vitrine', codigo: 'PRIMEIRA20', valor: 2000, teto: 5000, primeira: 1, fim: 400, fontes: [PLANILHA] },
  { loja: 'Praça Nova', codigo: 'PRACA8', valor: 800, fim: 200, fontes: [BOLETIM, MURAL] },
  { loja: 'Praça Nova', codigo: 'TINTA25', tipo: 'fixo', valor: 2500, minimo: 12000, categoria: 'Papelaria', entra: -20, fim: 28, fontes: [BOLETIM] },
  { loja: 'Praça Nova', codigo: 'GRAO20', valor: 2000, teto: 6000, categoria: 'Café', entra: -12, fim: 34, fontes: [BOLETIM, CLUBE] },
  { loja: 'Praça Nova', codigo: 'BROCA40', tipo: 'fixo', valor: 4000, minimo: 25000, categoria: 'Ferramentas', entra: -34, fim: 90, fontes: [BOLETIM, MURAL] },
  { loja: 'Praça Nova', codigo: 'FOLHA15', valor: 1500, minimo: 7000, categoria: 'Plantas', entra: -8, fim: 70, fontes: [BOLETIM, MURAL] },
  { loja: 'Praça Nova', codigo: 'NOITE12', valor: 1200, teto: 2000, fim: -13, fontes: [BOLETIM] },
]
const RODADAS = [-46, -40, -34, -28, -22, -16, -11, -7, -4, -1.6, -0.3]

/** Dados fictícios. Os cupons, eventos e avisos saem da própria coleta, rodada em horários passados. */
export async function semear(db: Db, agora = new Date()) {
  if (db.get('SELECT 1 FROM loja LIMIT 1')) return
  const hora = (h: number) => mais(agora, h * HORA).toISOString()
  const base = new Date(Math.floor(agora.getTime() / HORA) * HORA)
  const cheia = (h: number) => mais(base, h * HORA).toISOString()
  db.tx(() => {
    for (const l of [['Mercadão', 'mercadao', 2, 'percentual_antes', 1990, 19900], ['Vitrine', 'vitrine', 3, 'fixo_antes', 1490, null], ['Praça Nova', 'praca', 1, 'percentual_antes', 1290, 25000]]) {
      db.run('INSERT INTO loja (nome, slug, max_cupons, ordem, frete, frete_gratis_de) VALUES (?,?,?,?,?,?)', ...l)
    }
    for (const [nome, familia, categoria, precos, alvo, monitorado] of PRODUTOS) {
      const { id } = db.run('INSERT INTO produto (nome, familia, categoria, alvo, monitorado) VALUES (?,?,?,?,?)', nome, familia, categoria, alvo ?? null, monitorado ?? 1)
      precos.forEach((p, i) => { if (p) db.run('INSERT INTO preco (produto_id, loja_id, preco) VALUES (?,?,?)', id, i + 1, p) })
    }
    for (const f of [
      ['Feed Mercadão', FEED, 'json', 1, 90, 60], ['Planilha Vitrine', PLANILHA, 'csv', 2, 80, 120], ['Boletim Praça Nova', BOLETIM, 'texto', 3, 75, 180],
      ['Clube do Cupom', CLUBE, 'json', null, 60, 60], ['Mural de ofertas', MURAL, 'texto', null, 40, 30], ['Adicionado à mão', 'manual', 'manual', null, 100, 60],
    ]) db.run('INSERT INTO fonte (nome, slug, formato, loja_id, confianca, intervalo_min) VALUES (?,?,?,?,?,?)', ...f)
    db.run('INSERT INTO config (id, silencio_de, silencio_ate, limite_hora, descanso_min, desconto_minimo, queda_minima, repetir_dias, modelo) VALUES (1,?,?,?,?,?,?,?,?)',
      22 * 60, 8 * 60, 2, 720, 1200, 500, 7, MODELO)
    for (const o of OFERTAS) {
      db.run('INSERT INTO mundo (loja, codigo, tipo, valor, minimo, teto, categoria, primeira, acumula, entra, sai, fim, uso, ritmo, fontes, mural) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        o.loja, o.codigo, o.tipo ?? 'percentual', o.valor, o.minimo ?? null, o.teto ?? null, o.categoria ?? null, o.primeira ?? 0, o.acumula ?? 0,
        hora(o.entra ?? -60), o.sai === undefined ? null : hora(o.sai), o.fim === undefined ? null : cheia(o.fim), o.uso ?? null, o.ritmo ?? 0, JSON.stringify(o.fontes), o.mural ?? null)
    }
  })
  for (const h of RODADAS) {
    if (h === -16) db.run("UPDATE fonte SET simulacao = 'fora' WHERE slug = ?", CLUBE)
    await coletar(db, new Date(hora(h)), { origem: 'agenda', mundoAnda: false })
  }
}
