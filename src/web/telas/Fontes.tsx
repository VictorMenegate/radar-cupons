import { useState } from 'react'
import type { Fonte, Rodada } from '../../server/app.ts'
import { api, useDados } from '../kit/api.ts'
import { dataHora } from '../kit/formato.ts'
import { Botao, Campo, Cartao, Dialogo, Estado, Selo, Tabela, tentar, Topo } from '../kit/ui.tsx'
import { daqui, ha } from './comum.tsx'

const FORMATO = { json: 'JSON', csv: 'CSV', texto: 'Texto livre', manual: 'Colado' }
const RESULTADO = { ok: 'lidos', falha: 'falha', pulada: 'pulada' }

function Circuito({ d }: { d: Fonte['disjuntor'] }) {
  if (d.estado === 'aberto') {
    const pronto = d.liberaEm !== null && Date.parse(d.liberaEm) <= Date.now()
    return <Selo tom="ruim">{pronto ? 'Aberto, vai testar' : `Aberto, testa ${daqui(d.liberaEm!)}`}</Selo>
  }
  if (d.estado === 'meia') return <Selo tom="aviso">Testando</Selo>
  return d.falhas ? <Selo tom="aviso">{d.falhas === 1 ? '1 falha' : `${d.falhas} falhas seguidas`}</Selo> : <Selo tom="bom">Normal</Selo>
}

function Ajuste({ f, aoFechar, salvar }: { f: Fonte; aoFechar: () => void; salvar: (m: object) => Promise<boolean> }) {
  const [v, setV] = useState({ confianca: f.confianca, intervaloMin: f.intervaloMin, simulacao: f.simulacao })
  return (
    <Dialogo titulo={f.nome} aoFechar={aoFechar} pe={<Botao tipo="primario" onClick={() => void salvar(v).then((ok) => { if (ok) aoFechar() })}>Salvar</Botao>}>
      <Campo rotulo={`Confiança: ${v.confianca}`} dica="Quando duas fontes discordam, vale a maior.">{(id) => <input id={id} type="range" min={0} max={100} value={v.confianca} onChange={(e) => setV({ ...v, confianca: e.target.valueAsNumber })} />}</Campo>
      <Campo rotulo="Ler a cada (min)">{(id) => <input id={id} type="number" min={5} max={1440} value={Number.isFinite(v.intervaloMin) ? v.intervaloMin : ''} onChange={(e) => setV({ ...v, intervaloMin: e.target.valueAsNumber })} />}</Campo>
      <Campo rotulo="Simular">{(id) => <select id={id} value={v.simulacao} onChange={(e) => setV({ ...v, simulacao: e.target.value as Fonte['simulacao'] })}>
        <option value="normal">Funcionando</option><option value="fora">Fora do ar</option><option value="vazia">Resposta vazia</option><option value="quebrada">Página quebrada</option>
      </select>}</Campo>
    </Dialogo>
  )
}

function CartaoFonte({ f, aoMudar }: { f: Fonte; aoMudar: () => void }) {
  const [ajuste, setAjuste] = useState(false)
  const mandar = (url: string, metodo: string, corpo?: unknown, ok?: string) => tentar(() => api(url, metodo, corpo), ok).then((r) => { aoMudar(); return r })
  const ultima = f.leituras.at(-1)
  const teto = Math.max(1, ...f.leituras.map((l) => l.lidos))
  return (
    <section className={`cartao fonte ${f.disjuntor.estado} ${f.ativa ? '' : 'pausada'}`}>
      <header><div><h2>{f.nome}</h2><small className="mudo">{[FORMATO[f.formato], f.loja ?? 'Várias lojas', `confiança ${f.confianca}`].join(' · ')}</small></div>{f.formato !== 'manual' && (f.ativa ? <Circuito d={f.disjuntor} /> : <Selo>Pausada</Selo>)}</header>
      {f.formato === 'manual' ? <p className="mudo">{f.cupons === 1 ? '1 cupom valendo' : `${f.cupons} cupons valendo`}</p> : <>
        <div className="pulso" role="img" aria-label="Últimas leituras">{f.leituras.map((l, i) => (
          <i key={i} className={l.resultado} style={{ height: l.resultado === 'ok' ? `${Math.max(12, (l.lidos / teto) * 100)}%` : undefined }} title={`${dataHora(l.em)}: ${l.resultado === 'ok' ? `${l.lidos} ` : ''}${RESULTADO[l.resultado]}`} />
        ))}</div>
        <p className="mudo">{ultima?.erro && (ultima.resultado === 'falha' || f.disjuntor.estado === 'aberto') && <b className="tom-ruim bloco">{ultima.erro}</b>}
          {f.cupons} valendo{f.ultimaEm && ` · lida ${ha(f.ultimaEm)}`}{f.proximaEm && ` · próxima ${daqui(f.proximaEm)}`}</p>
        {f.recusas.length > 0 && <details><summary>{f.recusas.length === 1 ? '1 linha recusada' : `${f.recusas.length} linhas recusadas`}</summary><ul className="recusas">{f.recusas.map((r, i) => <li key={i}><q>{r.bruto}</q><small>{r.erro}</small></li>)}</ul></details>}
        <div className="linha-flex pe-cartao">
          {f.ativa && <Botao pequeno disabled={f.disjuntor.estado === 'aberto' && Date.parse(f.disjuntor.liberaEm!) > Date.now()} onClick={() => void mandar('/api/coletas', 'POST', { fonteId: f.id }, 'Fonte consultada')}>Ler agora</Botao>}
          {f.disjuntor.estado !== 'fechado' && <Botao pequeno onClick={() => void mandar(`/api/fontes/${f.id}/religar`, 'POST', undefined, 'Disjuntor fechado')}>Religar</Botao>}
          <Botao pequeno tipo="fantasma" onClick={() => setAjuste(true)}>Ajustar</Botao>
          <Botao pequeno tipo="fantasma" onClick={() => void mandar(`/api/fontes/${f.id}`, 'PATCH', { ativa: !f.ativa }, f.ativa ? 'Fonte pausada' : 'Fonte ativa')}>{f.ativa ? 'Pausar' : 'Retomar'}</Botao>
        </div>
      </>}
      {ajuste && <Ajuste f={f} aoFechar={() => setAjuste(false)} salvar={(m) => mandar(`/api/fontes/${f.id}`, 'PATCH', m, 'Fonte ajustada')} />}
    </section>
  )
}

export function Fontes({ aoMudar }: { aoMudar: () => void }) {
  const fontes = useDados<Fonte[]>('/api/fontes')
  const rodadas = useDados<Rodada[]>('/api/coletas')
  const recarregar = () => { void fontes.recarregar(); void rodadas.recarregar(); aoMudar() }
  return (
    <>
      <Topo titulo="Fontes" />
      <Estado {...fontes}><div className="grade fontes">{fontes.dados?.map((f) => <CartaoFonte key={f.id} f={f} aoMudar={recarregar} />)}</div></Estado>
      <Cartao titulo="Rodadas"><Estado {...rodadas}><Tabela linhas={rodadas.dados ?? []} chave={(r) => r.id} colunas={[
        { titulo: 'Quando', ver: (r) => dataHora(r.inicio) },
        { titulo: 'Origem', ver: (r) => (r.origem === 'manual' ? 'Manual' : 'Agenda') },
        { titulo: 'Fontes', ver: (r) => <span className="linha-flex sem-quebra">{r.ok > 0 && <Selo tom="bom">{r.ok} ok</Selo>}{r.falhas > 0 && <Selo tom="ruim">{r.falhas} {r.falhas === 1 ? 'falha' : 'falhas'}</Selo>}{r.puladas > 0 && <Selo>{r.puladas} {r.puladas === 1 ? 'pulada' : 'puladas'}</Selo>}{r.estado === 'interrompida' && <Selo tom="aviso">Interrompida</Selo>}</span> },
        { titulo: 'Novos', num: true, ver: (r) => r.novos }, { titulo: 'Mudaram', num: true, ver: (r) => r.mudaram }, { titulo: 'Expiraram', num: true, ver: (r) => r.expiraram },
      ]} /></Estado></Cartao>
    </>
  )
}
