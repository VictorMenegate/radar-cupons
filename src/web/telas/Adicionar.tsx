import { useEffect, useState } from 'react'
import { condicoes, descreverDesconto, type Observado } from '../../core/cupom.ts'
import { api } from '../kit/api.ts'
import { dataHora } from '../kit/formato.ts'
import { avisar, Botao, Campo, Dialogo, tentar } from '../kit/ui.tsx'

const EXEMPLO = 'Cupom TERRA22 no Mercadão: 22% em plantas, mínimo R$ 60, máximo R$ 35, até amanhã às 18h'

export function Adicionar(p: { aoFechar: () => void; aoSalvar: (id: number) => void }) {
  const [texto, setTexto] = useState('')
  const [lido, setLido] = useState<{ de: string; cupom?: Observado; erro?: string }>()
  useEffect(() => {
    if (texto.trim().length < 5) return
    let vale = true
    const t = setTimeout(() => {
      api<Observado>('/api/cupons/interpretar', 'POST', { texto }).then((cupom) => vale && setLido({ de: texto, cupom }), (e: Error) => vale && setLido({ de: texto, erro: e.message }))
    }, 250)
    return () => { vale = false; clearTimeout(t) }
  }, [texto])
  const atual = lido?.de === texto ? lido : undefined
  const c = atual?.cupom
  const salvar = () => tentar(async () => {
    const r = await api<{ id: number; efeito: string }>('/api/cupons', 'POST', { texto })
    avisar(r.efeito === 'novo' ? 'Cupom adicionado' : r.efeito === 'mudou' ? 'Cupom atualizado' : 'Já estava igual')
    p.aoSalvar(r.id)
  })
  return (
    <Dialogo titulo="Adicionar cupom" aoFechar={p.aoFechar} pe={<Botao tipo="primario" disabled={!c} onClick={() => void salvar()}>Salvar</Botao>}>
      <Campo rotulo="Cole a mensagem">{(id) => <textarea id={id} rows={4} maxLength={500} placeholder={EXEMPLO} value={texto} onChange={(e) => setTexto(e.target.value)} />}</Campo>
      {!texto && <div><Botao pequeno onClick={() => setTexto(EXEMPLO)}>Usar o exemplo</Botao></div>}
      {atual?.erro && <div className="erro" role="alert">{atual.erro}</div>}
      {c && <dl className="ficha">
        <dt>Código</dt><dd className="mono">{c.codigo}</dd><dt>Loja</dt><dd>{c.loja}</dd><dt>Desconto</dt><dd>{descreverDesconto(c)}</dd>
        <dt>Condições</dt><dd>{condicoes({ minimo: 0, teto: null, categoria: null, primeiraCompra: false, acumula: false, inicio: null, fim: null, uso: null, ...c }).join(', ') || 'Nenhuma'}</dd>
        <dt>Validade</dt><dd>{c.fim ? dataHora(c.fim) : 'Sem prazo'}</dd>
      </dl>}
    </Dialogo>
  )
}
