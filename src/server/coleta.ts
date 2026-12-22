import { FALTAS_PARA_SUMIR, leituraSuspeita } from '../core/ciclo.ts'
import { consultar, falha, sucesso, type Disjuntor } from '../core/disjuntor.ts'
import { lerPayload, type Formato } from '../core/leitores.ts'
import { MINUTO, mais } from '../core/tempo.ts'
import { avistar, contexto, refundir, registrar, virarEstados } from './cupons.ts'
import type { Db } from './db.ts'
import { ErroDeRegra } from './erros.ts'
import { processarAvisos } from './ofertas.ts'
import { adaptadorSimulado, avancarMundo, type Adaptador, type Simulacao } from './simulador.ts'

export interface LinhaFonte {
  id: number; nome: string; slug: string; formato: Formato | 'manual'; loja_id: number | null; loja: string | null; ativa: number; confianca: number
  intervalo_min: number; ultima_em: string | null; ultimo_total: number; simulacao: Simulacao
  disj_estado: Disjuntor['estado']; disj_falhas: number; disj_aberturas: number; disj_libera_em: string | null
}
export const FONTES = 'SELECT f.*, l.nome loja FROM fonte f LEFT JOIN loja l ON l.id = f.loja_id'
const disjuntorDe = (f: LinhaFonte): Disjuntor => ({ estado: f.disj_estado, falhas: f.disj_falhas, aberturas: f.disj_aberturas, liberaEm: f.disj_libera_em })
export const gravarDisjuntor = (db: Db, id: number, d: Disjuntor) =>
  db.run('UPDATE fonte SET disj_estado = ?, disj_falhas = ?, disj_aberturas = ?, disj_libera_em = ? WHERE id = ?', d.estado, d.falhas, d.aberturas, d.liberaEm, id)

/** Próxima leitura prevista; o disjuntor aberto pode adiá-la. */
export function proximaDe(f: LinhaFonte, agora: Date): Date | null {
  if (!f.ativa || f.formato === 'manual') return null
  const pelaAgenda = f.ultima_em ? mais(new Date(f.ultima_em), f.intervalo_min * MINUTO) : agora
  const libera = f.disj_estado === 'aberto' && f.disj_libera_em ? new Date(f.disj_libera_em) : pelaAgenda
  return libera > pelaAgenda ? libera : pelaAgenda
}

const ESPERA_FONTE = 10_000
function comPrazo<T>(p: Promise<T>): Promise<T> {
  let alarme: ReturnType<typeof setTimeout>
  return Promise.race([p, new Promise<T>((_, nao) => { alarme = setTimeout(() => nao(new Error('Tempo esgotado')), ESPERA_FONTE) })]).finally(() => clearTimeout(alarme))
}

export interface Pedido { origem: 'agenda' | 'manual'; fonteId?: number; mundoAnda?: boolean; adaptador?: (f: LinhaFonte) => Adaptador }
/** Uma rodada: escolhe as fontes, lê todas em paralelo fora da transação e grava tudo de uma vez. */
export async function coletar(db: Db, agora: Date, pedido: Pedido): Promise<{ id: number; novos: number; mudaram: number; expiraram: number } | null> {
  const em = agora.toISOString()
  const inicio = db.tx(() => {
    // Processo que caiu no meio deixaria a trava presa para sempre.
    db.run("UPDATE rodada SET estado = 'interrompida', fim = ? WHERE estado = 'rodando' AND inicio < ?", em, mais(agora, -2 * MINUTO).toISOString())
    let fontes = db.all<LinhaFonte>(`${FONTES} WHERE f.formato <> 'manual' AND f.ativa = 1 ORDER BY f.id`)
    if (pedido.fonteId !== undefined) {
      fontes = fontes.filter((f) => f.id === pedido.fonteId)
      if (!fontes.length) throw new ErroDeRegra('Fonte inexistente ou pausada', 404)
    }
    if (pedido.origem === 'agenda') fontes = fontes.filter((f) => proximaDe(f, agora)! <= agora)
    if (!fontes.length) return null
    if (db.get("SELECT 1 FROM rodada WHERE estado = 'rodando'")) {
      if (pedido.origem === 'agenda') return null
      throw new ErroDeRegra('Já há uma coleta rodando', 409)
    }
    const { id } = db.run("INSERT INTO rodada (origem, estado, inicio) VALUES (?, 'rodando', ?)", pedido.origem, em)
    if (pedido.mundoAnda ?? true) avancarMundo(db, agora)
    return { id, fontes: fontes.map((f) => ({ f, ...consultar(disjuntorDe(f), agora) })) }
  })
  if (!inicio) return null

  const lidas = await Promise.all(inicio.fontes.map(async (x) => {
    if (!x.passa) return { ...x, pulada: true as const }
    try {
      const adaptador = pedido.adaptador?.(x.f) ?? adaptadorSimulado(db, { ...x.f, formato: x.f.formato as Formato })
      return { ...x, linhas: lerPayload(x.f.formato as Formato, await comPrazo(adaptador.ler(agora)), contexto(db, agora), x.f.loja ?? undefined) }
    } catch (e) {
      return { ...x, erro: (e as Error).message }
    }
  }))

  try {
    return db.tx(() => {
      let novos = 0
      let mudaram = 0
      for (const x of lidas) {
        const gravar = (resultado: string, lidos = 0, erro: string | null = null, recusas: unknown[] = []) =>
          db.run('INSERT INTO leitura (rodada_id, fonte_id, resultado, lidos, erro, recusas) VALUES (?,?,?,?,?,?)', inicio.id, x.f.id, resultado, lidos, erro, JSON.stringify(recusas))
        if ('pulada' in x) { gravar('pulada', 0, 'Disjuntor aberto'); continue }
        db.run('UPDATE fonte SET ultima_em = ? WHERE id = ?', em, x.f.id)
        const falhar = (erro: string) => { gravarDisjuntor(db, x.f.id, falha(x.disjuntor, agora)); gravar('falha', 0, erro) }
        if ('erro' in x) { falhar(x.erro); continue }
        const bons = x.linhas.filter((l) => l.ok)
        if (leituraSuspeita(x.f.ultimo_total, bons.length)) { falhar(`Vieram ${bons.length} cupons, antes eram ${x.f.ultimo_total}`); continue }
        const vistos = new Set<number>()
        for (const l of bons) {
          const r = avistar(db, x.f.id, l.cupom, l.bruto, agora)
          vistos.add(r.id)
          if (r.efeito === 'novo') novos++
          if (r.efeito === 'mudou') mudaram++
        }
        // Só leitura que deu certo prova ausência.
        for (const a of db.all<{ id: number; cupom_id: number; faltas: number }>('SELECT id, cupom_id, faltas FROM avistamento WHERE fonte_id = ? AND faltas < ?', x.f.id, FALTAS_PARA_SUMIR)) {
          if (vistos.has(a.cupom_id)) continue
          db.run('UPDATE avistamento SET faltas = faltas + 1 WHERE id = ?', a.id)
          if (a.faltas + 1 < FALTAS_PARA_SUMIR) continue
          const mudou = refundir(db, a.cupom_id, agora)
          if (mudou) { registrar(db, a.cupom_id, em, 'mudou', mudou); mudaram++ }
        }
        gravarDisjuntor(db, x.f.id, sucesso())
        db.run('UPDATE fonte SET ultimo_total = ? WHERE id = ?', bons.length, x.f.id)
        gravar('ok', bons.length, null, x.linhas.filter((l) => !l.ok).map((l) => ({ bruto: l.bruto, erro: l.erro })))
      }
      const expiraram = virarEstados(db, agora)
      processarAvisos(db, agora)
      db.run("UPDATE rodada SET estado = 'pronta', fim = ?, novos = ?, mudaram = ?, expiraram = ? WHERE id = ?", em, novos, mudaram, expiraram, inicio.id)
      return { id: inicio.id, novos, mudaram, expiraram }
    })
  } catch (e) {
    db.run("UPDATE rodada SET estado = 'interrompida', fim = ? WHERE id = ?", em, inicio.id)
    throw e
  }
}

/** Batida da agenda: vence cupom, solta aviso que já pode sair e lê as fontes da vez. */
export async function baterAgenda(db: Db, agora: Date) {
  if (await coletar(db, agora, { origem: 'agenda' })) return
  db.tx(() => { virarEstados(db, agora); processarAvisos(db, agora) })
}
