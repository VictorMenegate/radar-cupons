import { useState } from 'react'
import type { Cupom } from '../../server/cupons.ts'
import { api, useDados } from '../kit/api.ts'
import { ir } from '../kit/rota.ts'
import { Abas, avisar, Botao, Estado, tentar, Topo, Vazio } from '../kit/ui.tsx'
import { Adicionar } from './Adicionar.tsx'
import { copiar, daqui, ha, quanto } from './comum.tsx'
import { Detalhe } from './Detalhe.tsx'

export interface Resumo { fila: number; fontesRuins: number; ultimaEm: string | null; proximaEm: string | null }
type Aba = 'valendo' | 'novo' | 'esgotando' | 'expirado'
const DIA = 86_400_000

function Tiquete({ c }: { c: Cupom }) {
  const agora = Date.now()
  const falta = c.fim ? Date.parse(c.fim) - agora : null
  const total = c.fim ? Date.parse(c.fim) - Date.parse(c.inicio ?? c.primeiroEm) : null
  const morto = c.estado === 'expirado'
  const [valor, sinal] = c.tipo === 'percentual' ? [c.rotulo.replace('%', ''), '%'] : c.tipo === 'fixo' ? [c.rotulo.replace('R$ ', ''), 'R$'] : ['Frete', 'grátis']
  return (
    <article className={`tiquete loja-${c.slug} ${morto ? 'morto' : ''} ${c.bloqueado ? 'bloqueado' : ''}`}>
      <div className={`canhoto tipo-${c.tipo}`}><strong><span>{valor}</span><i>{sinal}</i></strong><small>{c.loja}</small></div>
      <div className="corpo">
        <div className="codigo">
          <button type="button" onClick={() => void copiar(c.codigo)} title="Copiar" disabled={morto}>{c.codigo}</button>
          {c.divergencias.length > 0 && !morto && <span className="diverge" title="As fontes discordam">≠</span>}
        </div>
        <a className="abrir" href={`#/cupom/${c.id}`} aria-label={`Detalhes de ${c.codigo}`}>{c.condicoes.map((x) => x.replaceAll(' ', '\u00a0')).join(' · ') || 'Loja toda, sem mínimo'}</a>
        <footer>
          <span className={c.estado === 'esgotando' ? 'urgente' : ''}>{morto ? c.motivo : falta !== null ? `Vence em ${quanto(falta)}` : 'Sem prazo'}</span>
          {c.uso !== null && !morto && !c.bloqueado && <span className={c.uso >= 80 ? 'urgente' : ''}>{c.uso}% usado</span>}
          {!morto && falta !== null && total !== null && <i className="pavio" style={{ width: `${Math.max(3, Math.min(100, (falta / total) * 100))}%` }} />}
        </footer>
      </div>
      {morto ? <b className="carimbo">Expirou</b> : c.bloqueado ? <b className="carimbo">Bloqueado</b> : c.estado === 'novo' && <b className="fita">Novo</b>}
    </article>
  )
}

export function Cupons({ aberto, resumo, aoMudar }: { aberto?: number; resumo?: Resumo; aoMudar: () => void }) {
  const cupons = useDados<Cupom[]>('/api/cupons')
  const [aba, setAba] = useState<Aba>('valendo')
  const [loja, setLoja] = useState('')
  const [categoria, setCategoria] = useState('')
  const [busca, setBusca] = useState('')
  const [lendo, setLendo] = useState(false)
  const [novo, setNovo] = useState(false)
  const todos = cupons.dados ?? []
  const naAba = (c: Cupom, a: Aba) => (a === 'valendo' ? c.estado !== 'expirado' : c.estado === a)
  const visiveis = todos.filter((c) => naAba(c, aba) && (!loja || c.slug === loja) && (!categoria || c.categoria === categoria) && c.codigo.includes(busca.trim().toUpperCase()))
    .sort((a, b) => (a.fim ?? '9').localeCompare(b.fim ?? '9') || a.codigo.localeCompare(b.codigo))
  const falta = (c: Cupom) => (c.fim ? Date.parse(c.fim) - Date.now() : Infinity)
  const grupos = aba === 'expirado' ? [{ nome: 'Fora do ar', lista: visiveis.toReversed() }] : [
    { nome: 'Próximas 24 horas', lista: visiveis.filter((c) => falta(c) <= DIA) },
    { nome: 'Esta semana', lista: visiveis.filter((c) => falta(c) > DIA && falta(c) <= 7 * DIA) },
    { nome: 'Com folga', lista: visiveis.filter((c) => falta(c) > 7 * DIA) },
  ]
  const recarregar = () => { void cupons.recarregar(); aoMudar() }
  const coletar = async () => {
    setLendo(true)
    await tentar(async () => {
      const r = await api<{ novos: number; mudaram: number; expiraram: number } | null>('/api/coletas', 'POST', {})
      avisar(r ? `Novos: ${r.novos} · mudaram: ${r.mudaram} · expiraram: ${r.expiraram}` : 'Nenhuma fonte ativa')
    })
    setLendo(false)
    recarregar()
  }
  const lojas = [...new Map(todos.map((c) => [c.slug, c.loja]))].sort((a, b) => a[1].localeCompare(b[1]))
  return (
    <>
      <Topo titulo="Cupons" sub={resumo?.ultimaEm && `Lido ${ha(resumo.ultimaEm)}${resumo.proximaEm ? ` · próxima leitura ${daqui(resumo.proximaEm)}` : ''}`}>
        <Botao onClick={() => setNovo(true)}>Adicionar</Botao>
        <Botao tipo="primario" disabled={lendo} onClick={() => void coletar()}>{lendo ? 'Coletando' : 'Coletar agora'}</Botao>
      </Topo>
      <div className="filtros">
        <Abas atual={aba} aoTrocar={setAba} itens={([['valendo', 'Valendo'], ['novo', 'Novos'], ['esgotando', 'Esgotando'], ['expirado', 'Expirados']] as const)
          .map(([id, rotulo]) => ({ id, rotulo, conta: todos.filter((c) => naAba(c, id)).length }))} />
        <div className="linha-flex">
          <input type="search" aria-label="Buscar código" placeholder="Código" value={busca} onChange={(e) => setBusca(e.target.value)} />
          <select aria-label="Loja" value={loja} onChange={(e) => setLoja(e.target.value)}><option value="">Todas as lojas</option>{lojas.map(([s, n]) => <option key={s} value={s}>{n}</option>)}</select>
          <select aria-label="Categoria" value={categoria} onChange={(e) => setCategoria(e.target.value)}>
            <option value="">Todas as categorias</option>{[...new Set(todos.map((c) => c.categoria).filter((c) => c !== null))].sort().map((c) => <option key={c}>{c}</option>)}
          </select>
        </div>
      </div>
      <Estado {...cupons}>
        {!visiveis.length && <Vazio>Nenhum cupom assim</Vazio>}
        {grupos.filter((g) => g.lista.length).map((g) => (
          <section key={g.nome} className="mural"><h2>{g.nome}<b>{g.lista.length}</b></h2><div className="parede">{g.lista.map((c) => <Tiquete key={c.id} c={c} />)}</div></section>
        ))}
      </Estado>
      {novo && <Adicionar aoFechar={() => setNovo(false)} aoSalvar={(id) => { setNovo(false); recarregar(); ir(`/cupom/${id}`) }} />}
      {aberto !== undefined && <Detalhe key={aberto} id={aberto} aoFechar={() => ir('/')} aoMudar={recarregar} />}
    </>
  )
}
