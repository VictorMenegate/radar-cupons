import { estadoDe, FALTAS_PARA_SUMIR, type EstadoCupom } from '../core/ciclo.ts'
import { condicoes, descreverDesconto, type Observado, type Regras } from '../core/cupom.ts'
import { fundir, type Divergencia } from '../core/fusao.ts'
import type { Contexto } from '../core/interpretar.ts'
import type { Db } from './db.ts'

interface LinhaCupom {
  id: number; loja_id: number; loja: string; slug: string; codigo: string; tipo: Regras['tipo']; valor: number; minimo: number; teto: number | null
  categoria: string | null; primeira: number; acumula: number; inicio: string | null; fim: string | null; uso: number | null
  primeiro_em: string; visto_em: string; sumiu: number; bloqueado: number; estado: EstadoCupom; origem: string; divergencias: string; fontes: string
}
export interface Cupom extends Regras {
  id: number; lojaId: number; loja: string; slug: string; codigo: string; primeiroEm: string; vistoEm: string
  bloqueado: boolean; estado: EstadoCupom; motivo: string; rotulo: string; condicoes: string[]; fontes: string[]
  origem: Record<string, string>; divergencias: Divergencia[]
}
const SELECT = `SELECT c.*, l.nome loja, l.slug,
  (SELECT json_group_array(f.nome) FROM avistamento a JOIN fonte f ON f.id = a.fonte_id WHERE a.cupom_id = c.id AND a.faltas < ${FALTAS_PARA_SUMIR}) fontes
  FROM cupom c JOIN loja l ON l.id = c.loja_id`

function montar(l: LinhaCupom, agora: Date): Cupom {
  const regras: Regras = {
    tipo: l.tipo, valor: l.valor, minimo: l.minimo, teto: l.teto, categoria: l.categoria,
    primeiraCompra: !!l.primeira, acumula: !!l.acumula, inicio: l.inicio, fim: l.fim, uso: l.uso,
  }
  return {
    ...regras, ...estadoDe({ inicio: l.inicio, fim: l.fim, uso: l.uso, primeiroEm: l.primeiro_em, sumiu: !!l.sumiu }, agora),
    id: l.id, lojaId: l.loja_id, loja: l.loja, slug: l.slug, codigo: l.codigo, primeiroEm: l.primeiro_em, vistoEm: l.visto_em,
    bloqueado: !!l.bloqueado, rotulo: descreverDesconto(regras), condicoes: condicoes(regras),
    fontes: JSON.parse(l.fontes), origem: JSON.parse(l.origem), divergencias: JSON.parse(l.divergencias),
  }
}
export const listarCupons = (db: Db, agora: Date) => db.all<LinhaCupom>(`${SELECT} ORDER BY c.id`).map((l) => montar(l, agora))
export function acharCupom(db: Db, id: number, agora: Date) {
  const l = db.get<LinhaCupom>(`${SELECT} WHERE c.id = ?`, id)
  return l && montar(l, agora)
}
export const utilizavel = (c: Cupom) => !c.bloqueado && c.estado !== 'expirado' && c.estado !== 'agendado'

export function contexto(db: Db, agora: Date): Contexto {
  return {
    agora, lojas: db.all<{ nome: string }>('SELECT nome FROM loja ORDER BY id').map((l) => l.nome),
    categorias: db.all<{ categoria: string }>('SELECT DISTINCT categoria FROM produto ORDER BY categoria').map((l) => l.categoria),
  }
}

export const registrar = (db: Db, cupomId: number, em: string, tipo: string, texto: string) =>
  db.run('INSERT INTO evento (cupom_id, em, tipo, texto) VALUES (?,?,?,?)', cupomId, em, tipo, texto)

const resumo = (r: Regras) => [descreverDesconto(r), ...condicoes(r)].join(', ')
const NOME_ESTADO: Record<EstadoCupom, string> = { agendado: 'Agendado', novo: 'Novo', ativo: 'Ativo', esgotando: 'Esgotando', expirado: 'Expirado' }

/** Guarda o que a fonte disse e refaz a fusão. Devolve o que aconteceu com o cupom. */
export function avistar(db: Db, fonteId: number, dados: Observado, bruto: string, agora: Date): { id: number; efeito: 'novo' | 'mudou' | 'igual' } {
  const em = agora.toISOString()
  const loja = db.get<{ id: number }>('SELECT id FROM loja WHERE nome = ?', dados.loja)!
  let id = db.get<{ id: number }>('SELECT id FROM cupom WHERE loja_id = ? AND codigo = ?', loja.id, dados.codigo)?.id
  const novo = id === undefined
  id ??= db.run(
    'INSERT INTO cupom (loja_id, codigo, tipo, valor, minimo, primeira, acumula, primeiro_em, visto_em) VALUES (?,?,?,?,0,0,0,?,?)',
    loja.id, dados.codigo, dados.tipo, dados.valor, em, em).id
  db.run(
    `INSERT INTO avistamento (cupom_id, fonte_id, dados, bruto, visto_em) VALUES (?,?,?,?,?)
     ON CONFLICT (cupom_id, fonte_id) DO UPDATE SET dados = excluded.dados, bruto = excluded.bruto, visto_em = excluded.visto_em, faltas = 0`,
    id, fonteId, JSON.stringify(dados), bruto, em)
  const mudou = refundir(db, id, agora)
  if (novo) registrar(db, id, em, 'descoberto', resumo(acharCupom(db, id, agora)!))
  else if (mudou) registrar(db, id, em, 'mudou', mudou)
  return { id, efeito: novo ? 'novo' : mudou ? 'mudou' : 'igual' }
}

/** Recalcula o cupom a partir dos avistamentos. Devolve "antes → depois" quando as condições mudaram. */
export function refundir(db: Db, id: number, agora: Date): string | null {
  const todos = db.all<{ fonte: string; confianca: number; visto_em: string; dados: string; faltas: number }>(
    'SELECT f.nome fonte, f.confianca, a.visto_em, a.dados, a.faltas FROM avistamento a JOIN fonte f ON f.id = a.fonte_id WHERE a.cupom_id = ?', id)
  const presentes = todos.filter((a) => a.faltas < FALTAS_PARA_SUMIR)
  const antes = acharCupom(db, id, agora)!
  // Quando sumiu de todas, as últimas condições conhecidas continuam na tela.
  const f = fundir((presentes.length ? presentes : todos).map((a) => ({ fonte: a.fonte, confianca: a.confianca, vistoEm: a.visto_em, dados: JSON.parse(a.dados) })))
  const r = f.regras
  const visto = todos.map((a) => a.visto_em).sort().at(-1)!
  db.run(
    `UPDATE cupom SET tipo=?, valor=?, minimo=?, teto=?, categoria=?, primeira=?, acumula=?, inicio=?, fim=?, uso=?, visto_em=?, sumiu=?, origem=?, divergencias=? WHERE id=?`,
    r.tipo, r.valor, r.minimo, r.teto, r.categoria, Number(r.primeiraCompra), Number(r.acumula), r.inicio, r.fim, r.uso, visto,
    Number(!presentes.length), JSON.stringify(f.origem), JSON.stringify(f.divergencias), id)
  if (resumo(antes) !== resumo(r)) return `${resumo(antes)} → ${resumo(r)}`
  return antes.fim?.slice(0, 16) !== r.fim?.slice(0, 16) ? 'Prazo alterado' : null
}

/** Registra as trocas de estado desde a última passada. Devolve quantos expiraram. */
export function virarEstados(db: Db, agora: Date): number {
  let expiraram = 0
  for (const l of db.all<LinhaCupom>(SELECT)) {
    const c = montar(l, agora)
    if (c.estado === l.estado) continue
    db.run('UPDATE cupom SET estado = ? WHERE id = ?', c.estado, c.id)
    registrar(db, c.id, agora.toISOString(), 'estado', `${NOME_ESTADO[c.estado]}: ${c.motivo.toLowerCase()}`)
    if (c.estado === 'expirado') expiraram++
  }
  return expiraram
}
