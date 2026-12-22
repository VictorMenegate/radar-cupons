import { useEffect, useState } from 'react'
import type { PorLoja } from '../../server/ofertas.ts'
import type { ProdutoLista } from '../../server/app.ts'
import { api, useDados } from '../kit/api.ts'
import { dinheiro } from '../kit/formato.ts'
import { ir, useRota } from '../kit/rota.ts'
import { Botao, Cartao, Estado, Selo, Topo, Vazio } from '../kit/ui.tsx'
import { copiar } from './comum.tsx'

interface Linha { produtoId: number; qtd: number }
const INICIAL = '1:1,3:1'
const ler = (t: string): Linha[] => t.split(',').map((x) => x.split(':').map(Number)).filter(([id, q]) => id! > 0 && q! > 0).map(([id, q]) => ({ produtoId: id!, qtd: Math.min(99, q!) }))

function Nota({ n, vence, diferenca }: { n: PorLoja; vence: boolean; diferenca: number }) {
  const r = n.resultado
  return (
    <section className={`nota loja-${n.slug} ${vence ? 'vence' : ''}`}>
      <header><h2>{n.loja}</h2>{vence ? <Selo tom="bom">Mais barato</Selo> : r && <small>{diferenca ? `+ ${dinheiro(diferenca)}` : 'Mesmo preço'}</small>}</header>
      {!r ? <Vazio>Não vende: {n.faltam.join(', ')}</Vazio> : <>
        <strong className="total">{dinheiro(r.total)}</strong>
        <dl>
          <div><dt>Produtos</dt><dd>{dinheiro(r.subtotal)}</dd></div>
          <div><dt>Frete</dt><dd>{r.frete ? dinheiro(r.frete) : 'Grátis'}</dd></div>
          {r.passos.map((p) => (
            <div key={p.codigo} className="cortado"><dt><button type="button" title="Copiar" onClick={() => void copiar(p.codigo)}>{p.codigo}</button>
              <small>sobre {dinheiro(p.base)}{p.limite === 'teto' ? ', parou no teto' : p.limite === 'saldo' ? ', zerou o valor' : ''}</small></dt><dd>− {dinheiro(p.desconto)}</dd></div>
          ))}
          <div className="soma"><dt>Economia</dt><dd>{dinheiro(r.economia)}</dd></div>
        </dl>
        {!r.passos.length && <p className="mudo">Nenhum cupom serve.</p>}
        {r.recusados.length > 0 && <details open={vence}><summary>Por que não os outros</summary><ul>{r.recusados.map((x) => (
          <li key={x.codigo}><b className="mono">{x.codigo}</b><span>{x.motivo}{x.comEle !== undefined && ` (${dinheiro(x.comEle)})`}</span></li>
        ))}</ul></details>}
        <footer>{n.maxCupons === 1 ? 'Aceita 1 cupom' : `Aceita até ${n.maxCupons} cupons`}</footer>
      </>}
    </section>
  )
}

export function Preco() {
  const { busca } = useRota()
  const texto = busca.get('itens') ?? INICIAL
  const primeira = busca.get('primeira') === '1'
  const itens = ler(texto)
  const produtos = useDados<ProdutoLista[]>('/api/produtos')
  const chave = `${texto}|${primeira}`
  const [saida, setSaida] = useState<{ chave: string; lojas?: PorLoja[]; erro?: string }>()
  useEffect(() => {
    if (!itens.length) return
    let vale = true
    api<PorLoja[]>('/api/melhor', 'POST', { itens, primeiraCompra: primeira })
      .then((lojas) => vale && setSaida({ chave, lojas }), (e: Error) => vale && setSaida({ chave, erro: e.message }))
    return () => { vale = false }
  }, [chave])
  const mudar = (l: Linha[], p = primeira) => ir(`/preco?itens=${l.map((i) => `${i.produtoId}:${i.qtd}`).join(',')}${p ? '&primeira=1' : ''}`)
  const nomes = new Map(produtos.dados?.map((p) => [p.id, p]))
  const livres = produtos.dados?.filter((p) => !itens.some((i) => i.produtoId === p.id)) ?? []
  const melhor = saida?.lojas?.[0]?.resultado?.total
  return (
    <>
      <Topo titulo="Melhor preço" />
      <div className="compra">
        <Cartao titulo="Carrinho">
          <Estado {...produtos}>
            <ul className="carrinho">{itens.map((i) => (
              <li key={i.produtoId}><span>{nomes.get(i.produtoId)?.nome ?? 'Produto'}</span>
                <div className="passo">
                  <button type="button" aria-label="Tirar um" onClick={() => mudar(itens.flatMap((x) => (x !== i ? [x] : x.qtd > 1 ? [{ ...x, qtd: x.qtd - 1 }] : [])))}>−</button><b>{i.qtd}</b>
                  <button type="button" aria-label="Pôr mais um" disabled={i.qtd >= 99} onClick={() => mudar(itens.map((x) => (x === i ? { ...x, qtd: x.qtd + 1 } : x)))}>+</button>
                </div></li>
            ))}</ul>
            {itens.length < 20 && <select aria-label="Incluir produto" value="" onChange={(e) => mudar([...itens, { produtoId: Number(e.target.value), qtd: 1 }])}>
              <option value="" disabled>Incluir produto</option>{livres.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
            </select>}
            <label className="marcar"><input type="checkbox" checked={primeira} onChange={(e) => mudar(itens, e.target.checked)} />Primeira compra</label>
            {itens.length > 0 && <Botao pequeno tipo="fantasma" onClick={() => mudar([])}>Esvaziar</Botao>}
          </Estado>
        </Cartao>
        {!itens.length ? <Vazio>Inclua um produto</Vazio> : (
          <Estado carregando={!saida} erro={saida?.chave === chave ? saida.erro : undefined}>
            <div className="notas" aria-busy={saida?.chave !== chave}>{saida?.lojas?.map((n) => (
              <Nota key={n.slug} n={n} vence={n.resultado !== null && n.resultado.total === melhor} diferenca={(n.resultado?.total ?? 0) - (melhor ?? 0)} />
            ))}</div>
          </Estado>
        )}
      </div>
    </>
  )
}
