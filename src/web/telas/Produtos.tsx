import { useState } from 'react'
import type { ProdutoLista } from '../../server/app.ts'
import { api, useDados } from '../kit/api.ts'
import { centavos, dinheiro, pct } from '../kit/formato.ts'
import { avisar, Cartao, Estado, Selo, Tabela, tentar, Topo } from '../kit/ui.tsx'
import { NomeLoja } from './comum.tsx'

const digitado = (c: number | null) => (c === null ? '' : (c / 100).toFixed(2).replace('.', ','))
function Alvo({ p, aoSalvar }: { p: ProdutoLista; aoSalvar: (alvo: number | null) => void }) {
  const [t, setT] = useState(digitado(p.alvo))
  const gravar = () => {
    const v = t.trim() ? centavos(t) : null
    if (t.trim() && (v === null || v <= 0)) { avisar('Preço inválido', 'ruim'); setT(digitado(p.alvo)); return }
    if (v !== p.alvo) aoSalvar(v)
  }
  return <input className="alvo" inputMode="decimal" aria-label={`Alvo de ${p.nome}`} placeholder="Sem alvo" value={t} onChange={(e) => setT(e.target.value)} onBlur={gravar} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
}

export function Produtos({ aoMudar }: { aoMudar: () => void }) {
  const d = useDados<ProdutoLista[]>('/api/produtos')
  const salvar = (p: ProdutoLista, m: Partial<Pick<ProdutoLista, 'alvo' | 'monitorado'>>) => tentar(async () => {
    await api(`/api/produtos/${p.id}`, 'PATCH', { alvo: p.alvo, monitorado: p.monitorado, ...m })
    await d.recarregar()
    aoMudar()
  }, 'Salvo')
  return (
    <>
      <Topo titulo="Produtos" />
      <Cartao><Estado {...d}><Tabela linhas={d.dados ?? []} chave={(p) => p.id} colunas={[
        { titulo: 'Avisar', ver: (p) => <input type="checkbox" aria-label={`Avisar sobre ${p.nome}`} checked={p.monitorado} onChange={(e) => void salvar(p, { monitorado: e.target.checked })} /> },
        { titulo: 'Produto', ver: (p) => <a href={`#/preco?itens=${p.id}:1`}>{p.nome}<small className="mudo bloco">{p.familia}</small></a> },
        { titulo: 'Loja', ver: (p) => p.oferta && <NomeLoja slug={p.oferta.slug}>{p.oferta.loja}</NomeLoja> },
        { titulo: 'Cupons', ver: (p) => <span className="mono">{p.oferta?.codigos.join(' + ') || <span className="mudo">Nenhum</span>}</span> },
        { titulo: 'Melhor preço', num: true, ver: (p) => p.oferta && <><b>{dinheiro(p.oferta.preco)}</b>{p.oferta.preco < p.oferta.cheio && <small><s>{dinheiro(p.oferta.cheio)}</s> {pct(Math.floor(100 - (p.oferta.preco * 100) / p.oferta.cheio) / 100, 0)}</small>}</> },
        { titulo: 'Alvo', ver: (p) => <span className="linha-flex sem-quebra"><Alvo key={`${p.id}:${p.alvo}`} p={p} aoSalvar={(alvo) => void salvar(p, { alvo })} />{p.alvo !== null && p.oferta && p.oferta.preco <= p.alvo && <Selo tom="bom">Chegou</Selo>}</span> },
      ]} /></Estado></Cartao>
    </>
  )
}
