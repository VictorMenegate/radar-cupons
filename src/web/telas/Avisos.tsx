import { useEffect, useState } from 'react'
import { VARIAVEIS } from '../../core/modelo.ts'
import { minutoDoDia, relogio } from '../../core/tempo.ts'
import type { Aviso, ProdutoLista } from '../../server/app.ts'
import type { Config } from '../../server/ofertas.ts'
import { api, useDados } from '../kit/api.ts'
import { dataHora } from '../kit/formato.ts'
import { Abas, Botao, Campo, Cartao, Estado, Selo, tentar, Topo, Vazio } from '../kit/ui.tsx'
import { daqui, hora, NomeLoja } from './comum.tsx'

const TRAVA: Record<string, string> = { silencio: 'Silêncio', descanso: 'Descanso da família', limite: 'Limite por hora' }
type ConfigLida = Config & { emSilencio: boolean }

/** As 24 horas em volta de agora: o silêncio, o que saiu e o que ainda vai sair. */
function Dia({ avisos, cfg }: { avisos: Aviso[]; cfg: ConfigLida }) {
  const agora = Date.now()
  const inicio = Math.floor(agora / 3_600_000) * 3_600_000 - 11 * 3_600_000
  const lugar = (t: number) => ((t - inicio) / 86_400_000) * 100
  const cabe = (iso: string | null): iso is string => iso !== null && lugar(Date.parse(iso)) >= 0 && lugar(Date.parse(iso)) <= 100
  const quieto = (m: number) => (cfg.silencioDe < cfg.silencioAte ? m >= cfg.silencioDe && m < cfg.silencioAte : cfg.silencioDe > cfg.silencioAte && (m >= cfg.silencioDe || m < cfg.silencioAte))
  // Trechos contínuos de silêncio, em fatias de 15 minutos.
  const silencios: { de: number; n: number }[] = []
  for (let i = 0; i < 96; i++) {
    if (!quieto(minutoDoDia(new Date(inicio + i * 900_000)))) continue
    const u = silencios.at(-1)
    if (u && u.de + u.n === i) u.n++
    else silencios.push({ de: i, n: 1 })
  }
  // Avisos do mesmo minuto viram um ponto só, com a conta.
  const pontos = new Map<string, { quando: string; estado: string; nomes: string[] }>()
  for (const a of avisos) {
    const quando = a.estado === 'enviado' ? a.enviadoEm : a.estado === 'fila' ? a.liberaEm : null
    if (!cabe(quando)) continue
    const chave = a.estado + quando.slice(0, 16)
    const p = pontos.get(chave) ?? { quando, estado: a.estado, nomes: [] }
    p.nomes.push(a.produto)
    pontos.set(chave, p)
  }
  return (
    <div className="dia" role="img" aria-label="Avisos enviados e marcados nas 24 horas em volta de agora">
      <div className="faixa">
        {silencios.map((s) => <i key={s.de} className="quieto" style={{ left: `${(s.de / 96) * 100}%`, width: `${(s.n / 96) * 100}%` }} />)}
        {[...pontos].map(([k, p]) => <i key={k} className={`ponto ${p.estado}`} title={`${hora(p.quando)} ${p.nomes.join(', ')}`} style={{ left: `${lugar(Date.parse(p.quando))}%` }}>{p.nomes.length > 1 && p.nomes.length}</i>)}
        <i className="agora" style={{ left: `${lugar(agora)}%` }} />
      </div>
      <div className="horas">{Array.from({ length: 9 }, (_, i) => <span key={i} style={{ left: `${(i / 8) * 100}%` }}>{hora(new Date(inicio + i * 3 * 3_600_000).toISOString())}</span>)}</div>
      <p><span><i className="ponto enviado" />Enviado</span><span><i className="ponto fila" />Na fila</span><span><i className="quieto" />Silêncio</span></p>
    </div>
  )
}

function Numero(p: { rotulo: string; valor: number; un: string; min: number; max: number; aoMudar: (n: number) => void }) {
  return <Campo rotulo={p.rotulo}>{(id) => <span className="com-unidade"><input id={id} type="number" min={p.min} max={p.max} value={Number.isFinite(p.valor) ? p.valor : ''} onChange={(e) => p.aoMudar(e.target.valueAsNumber)} /><i>{p.un}</i></span>}</Campo>
}

function Regras({ cfg, produtos, aoSalvar }: { cfg: ConfigLida; produtos: ProdutoLista[]; aoSalvar: () => void }) {
  const { emSilencio: _, ...inicial } = cfg
  const [v, setV] = useState<Config>(inicial)
  const [produtoId, setProdutoId] = useState(() => (produtos.find((p) => p.monitorado && p.oferta?.codigos.length) ?? produtos[0])!.id)
  const [previa, setPrevia] = useState<{ texto?: string; quando?: string; travas?: string[]; erro?: string }>({})
  const pedido = JSON.stringify({ ...v, produtoId })
  useEffect(() => {
    let vale = true
    const t = setTimeout(() => {
      api<{ texto: string; quando: string; travas: string[] }>('/api/avisos/previa', 'POST', JSON.parse(pedido)).then((r) => vale && setPrevia(r), (e: Error) => vale && setPrevia({ erro: e.message }))
    }, 200)
    return () => { vale = false; clearTimeout(t) }
  }, [pedido])
  const por = (m: Partial<Config>) => setV((x) => ({ ...x, ...m }))
  const deHora = (t: string) => { const [h, m] = t.split(':').map(Number); return (h ?? 0) * 60 + (m ?? 0) }
  const mudou = JSON.stringify(v) !== JSON.stringify(inicial)
  return (
    <div className="grade lado">
      <Cartao titulo="Mensagem" acao={<select aria-label="Produto da prévia" value={produtoId} onChange={(e) => setProdutoId(Number(e.target.value))}>{produtos.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}</select>}>
        <div className="balao previa">{previa.erro ? <span className="tom-ruim">{previa.erro}</span> : previa.texto}</div>
        {previa.quando && <p className="mudo quando">{previa.travas!.length ? `Sairia ${dataHora(previa.quando)}: ${previa.travas!.map((t) => TRAVA[t]!.toLowerCase()).join(', ')}` : 'Sairia agora'}</p>}
        <Campo rotulo="Modelo">{(id) => <textarea id={id} className="mono" rows={7} maxLength={600} value={v.modelo} onChange={(e) => por({ modelo: e.target.value })} />}</Campo>
        <div className="variaveis">{VARIAVEIS.map((x) => <button type="button" key={x} onClick={() => por({ modelo: `${v.modelo}{${x}}` })}>{`{${x}}`}</button>)}</div>
        <p className="mudo quando">Trecho entre [colchetes] some se o campo estiver vazio.</p>
      </Cartao>
      <Cartao titulo="Quando avisar">
        <div className="grade dupla">
          <Campo rotulo="Silêncio das">{(id) => <input id={id} type="time" value={relogio(v.silencioDe)} onChange={(e) => por({ silencioDe: deHora(e.target.value) })} />}</Campo>
          <Campo rotulo="Até">{(id) => <input id={id} type="time" value={relogio(v.silencioAte)} onChange={(e) => por({ silencioAte: deHora(e.target.value) })} />}</Campo>
          <Numero rotulo="Limite" un="por hora" min={1} max={60} valor={v.limiteHora} aoMudar={(n) => por({ limiteHora: n })} />
          <Numero rotulo="Descanso da família" un="min" min={0} max={10080} valor={v.descansoMin} aoMudar={(n) => por({ descansoMin: n })} />
          <Numero rotulo="Desconto mínimo" un="%" min={0} max={100} valor={v.descontoMinimo / 100} aoMudar={(n) => por({ descontoMinimo: Math.round(n * 100) })} />
          <Numero rotulo="Repetir se cair" un="%" min={1} max={100} valor={v.quedaMinima / 100} aoMudar={(n) => por({ quedaMinima: Math.round(n * 100) })} />
          <Numero rotulo="Ou depois de" un="dias" min={1} max={90} valor={v.repetirDias} aoMudar={(n) => por({ repetirDias: n })} />
        </div>
        <div className="linha-flex pe-cartao">
          <Botao tipo="primario" disabled={!mudou} onClick={() => void tentar(() => api('/api/config', 'PUT', v), 'Regras salvas').then((ok) => { if (ok) aoSalvar() })}>Salvar</Botao>
          {mudou && <Botao tipo="fantasma" onClick={() => setV(inicial)}>Desfazer</Botao>}
        </div>
      </Cartao>
    </div>
  )
}

export function Avisos({ aoMudar }: { aoMudar: () => void }) {
  const avisos = useDados<Aviso[]>('/api/avisos')
  const cfg = useDados<ConfigLida>('/api/config')
  const produtos = useDados<ProdutoLista[]>('/api/produtos')
  const [aba, setAba] = useState<Aviso['estado'] | 'regras'>('fila')
  const lista = avisos.dados ?? []
  const recarregar = () => { void avisos.recarregar(); void cfg.recarregar(); aoMudar() }
  const agir = (a: Aviso, acao: 'enviar' | 'descartar') => tentar(() => api(`/api/avisos/${a.id}/${acao}`, 'POST'), acao === 'enviar' ? 'Enviado' : 'Descartado').then(recarregar)
  const visiveis = lista.filter((a) => a.estado === aba)
  return (
    <>
      <Topo titulo="Avisos">{cfg.dados?.emSilencio && <Selo tom="aviso">Em silêncio até {relogio(cfg.dados.silencioAte)}</Selo>}</Topo>
      <Estado {...cfg}>{cfg.dados && <Dia avisos={lista} cfg={cfg.dados} />}</Estado>
      <Abas atual={aba} aoTrocar={setAba} itens={[
        ...([['fila', 'Fila'], ['enviado', 'Enviados'], ['descartado', 'Descartados']] as const).map(([id, rotulo]) => ({ id, rotulo, conta: lista.filter((a) => a.estado === id).length })),
        { id: 'regras' as const, rotulo: 'Regras e texto' },
      ]} />
      {aba === 'regras' ? <Estado carregando={cfg.carregando || produtos.carregando} erro={cfg.erro ?? produtos.erro}>{cfg.dados && produtos.dados && <Regras key={JSON.stringify(cfg.dados)} cfg={cfg.dados} produtos={produtos.dados} aoSalvar={recarregar} />}</Estado> : (
        <Estado {...avisos}>
          {!visiveis.length ? <Vazio>Nada por aqui</Vazio> : <ul className="mensagens">{visiveis.map((a) => (
            <li key={a.id}>
              <div className={`balao ${a.estado}`}>{a.texto}</div>
              <div className="sobre">
                <b>{a.estado === 'enviado' ? dataHora(a.enviadoEm!) : a.estado === 'fila' ? (a.liberaEm ? `Sai ${daqui(a.liberaEm)}` : 'Vence antes de poder sair') : a.motivo}</b>
                {a.estado === 'fila' && a.liberaEm && <span className="mudo">{dataHora(a.liberaEm)}</span>}
                <span className="linha-flex">{a.estado === 'fila' && a.travas.map((t) => <Selo key={t} tom="aviso">{TRAVA[t]}</Selo>)}{a.estado !== 'descartado' && <Selo>{a.motivo}</Selo>}</span>
                <span className="mudo"><NomeLoja slug={a.slug}>{a.loja}</NomeLoja> · {a.familia}</span>
                {a.estado === 'fila' && <span className="linha-flex"><Botao pequeno onClick={() => void agir(a, 'enviar')}>Enviar já</Botao><Botao pequeno tipo="fantasma" onClick={() => void agir(a, 'descartar')}>Descartar</Botao></span>}
              </div>
            </li>
          ))}</ul>}
        </Estado>
      )}
    </>
  )
}
