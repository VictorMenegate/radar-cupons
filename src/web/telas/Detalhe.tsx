import { brlCurto, descreverDesconto, type TipoCupom } from '../../core/cupom.ts'
import type { Cupom } from '../../server/cupons.ts'
import { api, useDados } from '../kit/api.ts'
import { dataHora } from '../kit/formato.ts'
import { Botao, Dialogo, Estado, Selo, tentar, type Tom } from '../kit/ui.tsx'
import { copiar } from './comum.tsx'

interface Completo extends Cupom {
  avistamentos: { fonte: string; confianca: number; bruto: string; vistoEm: string; faltas: number }[]
  eventos: { id: number; em: string; tipo: string; texto: string }[]
}
const NOME: Record<string, string> = { desconto: 'Desconto', minimo: 'Mínimo', teto: 'Teto', categoria: 'Categoria', primeiraCompra: 'Primeira compra', acumula: 'Acumula', inicio: 'Início', fim: 'Validade' }
export const TOM: Record<Cupom['estado'], Tom> = { agendado: 'neutro', novo: 'destaque', ativo: 'bom', esgotando: 'aviso', expirado: 'neutro' }

function legivel(campo: string, v: unknown): string {
  if (campo === 'desconto') { const [tipo, valor] = String(v).split(':'); return descreverDesconto({ tipo: tipo as TipoCupom, valor: Number(valor) }) }
  if (typeof v === 'boolean') return v ? 'sim' : 'não'
  if (v === null) return campo === 'categoria' ? 'todas' : 'nenhum'
  if (campo === 'inicio' || campo === 'fim') return dataHora(String(v))
  return typeof v === 'number' ? brlCurto(v) : String(v)
}

export function Detalhe(p: { id: number; aoFechar: () => void; aoMudar: () => void }) {
  const d = useDados<Completo>(`/api/cupons/${p.id}`)
  const c = d.dados
  const bloquear = () => tentar(async () => {
    await api(`/api/cupons/${p.id}`, 'PATCH', { bloqueado: !c!.bloqueado })
    await d.recarregar()
    p.aoMudar()
  }, c!.bloqueado ? 'Cupom liberado' : 'Cupom fora das contas')
  return (
    <Dialogo titulo={c ? `${c.codigo} · ${c.loja}` : 'Cupom'} aoFechar={p.aoFechar} largo
      pe={c && <>{c.estado !== 'expirado' && <Botao onClick={() => void bloquear()}>{c.bloqueado ? 'Liberar' : 'Bloquear'}</Botao>}<Botao tipo="primario" onClick={() => void copiar(c.codigo)}>Copiar código</Botao></>}>
      <Estado {...d}>{c && <>
        <div className="linha-flex"><strong className="grande">{c.rotulo}</strong><Selo tom={TOM[c.estado]}>{c.motivo}</Selo>{c.bloqueado && <Selo tom="ruim">Bloqueado</Selo>}</div>
        <p className="mudo">{[...c.condicoes, c.fim ? `Vence ${dataHora(c.fim)}` : 'Sem prazo'].join(' · ')}</p>
        {c.divergencias.length > 0 && <div className="divergencias"><h3>As fontes discordam</h3>{c.divergencias.map((x) => (
          <p key={x.campo}><b>{NOME[x.campo]}</b>{x.valores.map((v) => <span key={v.fonte} className={legivel(x.campo, v.valor) === legivel(x.campo, x.valores[0]!.valor) ? '' : 'perdeu'}>{legivel(x.campo, v.valor)} <small>{v.fonte}</small></span>)}</p>
        ))}</div>}
        <h3>O que cada fonte disse</h3>
        <ul className="ditos">{c.avistamentos.map((a) => (
          <li key={a.fonte} className={a.faltas >= 2 ? 'ausente' : ''}><div><b>{a.fonte}</b><small>{a.faltas >= 2 ? 'Retirou' : `Visto ${dataHora(a.vistoEm)}`}</small></div><code>{a.bruto}</code></li>
        ))}</ul>
        <h3>Histórico</h3>
        <ol className="historia">{c.eventos.map((e) => <li key={e.id}><time>{dataHora(e.em)}</time><span>{e.tipo === 'descoberto' ? `Descoberto: ${e.texto}` : e.texto}</span></li>)}</ol>
      </>}</Estado>
    </Dialogo>
  )
}
