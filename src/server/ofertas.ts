import { mereceAviso, planejar, type ConfigAvisos } from '../core/avisos.ts'
import { brl, porcento } from '../core/cupom.ts'
import { preencher } from '../core/modelo.ts'
import { melhorPreco, type Carrinho, type Item, type Politica, type Resultado } from '../core/preco.ts'
import { DIA, diaHora } from '../core/tempo.ts'
import { listarCupons, utilizavel, type Cupom } from './cupons.ts'
import type { Db } from './db.ts'
import { ErroDeRegra } from './erros.ts'

export interface Produto { id: number; nome: string; familia: string; categoria: string; monitorado: number; alvo: number | null }
interface Loja { id: number; nome: string; slug: string; max_cupons: number; ordem: Politica['ordem']; frete: number; frete_gratis_de: number | null }
export interface Config extends ConfigAvisos { modelo: string }

export function lerConfig(db: Db): Config {
  return db.get<Config>(`SELECT silencio_de silencioDe, silencio_ate silencioAte, limite_hora limiteHora, descanso_min descansoMin,
    desconto_minimo descontoMinimo, queda_minima quedaMinima, repetir_dias repetirDias, modelo FROM config WHERE id = 1`)!
}

const calcular = (carrinho: Carrinho, loja: Loja, cupons: Cupom[]) =>
  melhorPreco(carrinho, cupons.filter((c) => c.lojaId === loja.id && utilizavel(c)), { maxCupons: loja.max_cupons, ordem: loja.ordem })

export interface PorLoja { loja: string; slug: string; maxCupons: number; faltam: string[]; resultado: Resultado | null }
export function compararLojas(db: Db, pedido: { itens: { produtoId: number; qtd: number }[]; primeiraCompra: boolean }, agora: Date): PorLoja[] {
  const cupons = listarCupons(db, agora)
  const produtos = pedido.itens.map((i) => {
    const p = db.get<Produto>('SELECT * FROM produto WHERE id = ?', i.produtoId)
    if (!p) throw new ErroDeRegra('Produto não encontrado', 404)
    return { ...p, qtd: i.qtd }
  })
  const lista = db.all<Loja>('SELECT * FROM loja ORDER BY id').map((loja): PorLoja => {
    const itens: Item[] = []
    const faltam: string[] = []
    for (const p of produtos) {
      const preco = db.get<{ preco: number }>('SELECT preco FROM preco WHERE produto_id = ? AND loja_id = ?', p.id, loja.id)?.preco
      if (preco === undefined) faltam.push(p.nome)
      else itens.push({ nome: p.nome, categoria: p.categoria, preco, qtd: p.qtd })
    }
    const subtotal = itens.reduce((a, i) => a + i.preco * i.qtd, 0)
    const frete = loja.frete_gratis_de !== null && subtotal >= loja.frete_gratis_de ? 0 : loja.frete
    return {
      loja: loja.nome, slug: loja.slug, maxCupons: loja.max_cupons, faltam,
      resultado: faltam.length ? null : calcular({ itens, frete, primeiraCompra: pedido.primeiraCompra }, loja, cupons),
    }
  })
  return lista.sort((a, b) => (a.resultado?.total ?? Infinity) - (b.resultado?.total ?? Infinity))
}

export interface OfertaProduto { lojaId: number; loja: string; slug: string; cheio: number; preco: number; codigos: string[]; fim: string | null }
/** Uma unidade, sem frete e sem supor primeira compra: o aviso vai para muita gente. */
export function ofertasPorProduto(db: Db, agora: Date): Map<number, OfertaProduto> {
  const cupons = listarCupons(db, agora)
  const lojas = new Map(db.all<Loja>('SELECT * FROM loja').map((l) => [l.id, l]))
  const melhores = new Map<number, OfertaProduto>()
  for (const p of db.all<Produto & { loja_id: number; preco: number }>('SELECT p.*, r.loja_id, r.preco FROM produto p JOIN preco r ON r.produto_id = p.id ORDER BY p.id, r.loja_id')) {
    const loja = lojas.get(p.loja_id)!
    const r = calcular({ itens: [{ nome: p.nome, categoria: p.categoria, preco: p.preco, qtd: 1 }], frete: 0, primeiraCompra: false }, loja, cupons)
    if (r.total >= (melhores.get(p.id)?.preco ?? Infinity)) continue
    const codigos = r.passos.map((x) => x.codigo)
    const fins = cupons.filter((c) => c.lojaId === loja.id && codigos.includes(c.codigo) && c.fim).map((c) => c.fim!)
    melhores.set(p.id, { lojaId: loja.id, loja: loja.nome, slug: loja.slug, cheio: r.subtotal, preco: r.total, codigos, fim: fins.sort()[0] ?? null })
  }
  return melhores
}

export function textoDoAviso(modelo: string, produto: string, o: OfertaProduto) {
  const queda = o.cheio - o.preco
  return preencher(modelo, {
    produto, de: queda ? brl(o.cheio) : null, por: brl(o.preco), loja: o.loja,
    desconto: queda ? porcento(Math.floor((queda * 100) / o.cheio) * 100) : null,
    cupons: o.codigos.join(' + ') || null, validade: o.fim ? diaHora(new Date(o.fim)) : null,
  })
}

/** Para onde o aviso sai. O app traz só o canal local, que mostra a mensagem na própria tela. */
export interface Canal { enviar(texto: string): void }
export const canalLocal: Canal = { enviar() {} }

export interface LinhaAviso { id: number; produto_id: number; loja_id: number; familia: string; cheio: number; preco: number; codigos: string; texto: string; fura_descanso: number }
const descartar = (db: Db, id: number, motivo: string) => db.run("UPDATE aviso SET estado = 'descartado', motivo = ?, libera_em = NULL WHERE id = ?", motivo, id)
export const mesmaOferta = (a: LinhaAviso, o: OfertaProduto | undefined) => !!o && a.loja_id === o.lojaId && a.preco === o.preco && a.codigos === JSON.stringify(o.codigos)

export function marcarEnviado(db: Db, a: LinhaAviso, agora: Date, canal: Canal) {
  canal.enviar(a.texto)
  db.run("UPDATE aviso SET estado = 'enviado', enviado_em = ?, libera_em = NULL, travas = '[]' WHERE id = ?", agora.toISOString(), a.id)
}

/** Põe na fila o que merece aviso, tira o que perdeu a validade e envia o que as travas liberam. */
export function processarAvisos(db: Db, agora: Date, canal: Canal = canalLocal) {
  const cfg = lerConfig(db)
  const ofertas = ofertasPorProduto(db, agora)
  const em = agora.toISOString()
  db.tx(() => {
    for (const p of db.all<Produto>('SELECT * FROM produto ORDER BY id')) {
      const o = ofertas.get(p.id)
      const fila = db.get<LinhaAviso>("SELECT * FROM aviso WHERE produto_id = ? AND estado = 'fila'", p.id)
      const ultimo = db.get<{ preco: number; enviado_em: string }>("SELECT preco, enviado_em FROM aviso WHERE produto_id = ? AND estado = 'enviado' ORDER BY enviado_em DESC LIMIT 1", p.id)
      const m = p.monitorado && o ? mereceAviso(cfg, { ...o, alvo: p.alvo }, ultimo ? { preco: ultimo.preco, em: new Date(ultimo.enviado_em) } : null, agora) : null
      if (fila && !m?.avisa) descartar(db, fila.id, p.monitorado ? 'A oferta acabou na fila' : 'Produto sem monitoramento')
      if (!o || !m?.avisa) continue
      const texto = textoDoAviso(cfg.modelo, p.nome, o)
      if (fila && mesmaOferta(fila, o)) { db.run('UPDATE aviso SET texto = ? WHERE id = ?', texto, fila.id); continue }
      const codigos = JSON.stringify(o.codigos)
      // Descarte feito à mão vale enquanto a oferta for exatamente a mesma.
      if (db.get("SELECT 1 FROM aviso WHERE produto_id = ? AND loja_id = ? AND preco = ? AND codigos = ? AND estado = 'descartado' AND motivo = 'Descartado à mão' AND criado_em > ?",
        p.id, o.lojaId, o.preco, codigos, new Date(agora.getTime() - cfg.repetirDias * DIA).toISOString())) { if (fila) descartar(db, fila.id, 'A oferta mudou'); continue }
      if (fila) descartar(db, fila.id, 'Trocado por uma oferta nova')
      db.run(`INSERT INTO aviso (produto_id, loja_id, familia, cheio, preco, codigos, texto, estado, motivo, fura_descanso, criado_em) VALUES (?,?,?,?,?,?,?,'fila',?,?,?)`,
        p.id, o.lojaId, p.familia, o.cheio, o.preco, codigos, texto, m.motivo, Number(m.furaDescanso), em)
    }
    const fila = db.all<LinhaAviso>("SELECT * FROM aviso WHERE estado = 'fila'")
    // O descanso da família pode ser mais longo que a hora do limite: busca a maior das duas janelas.
    const desde = new Date(agora.getTime() - Math.max(60, cfg.descansoMin) * 60_000).toISOString()
    const enviados = db.all<{ familia: string; enviado_em: string }>("SELECT familia, enviado_em FROM aviso WHERE estado = 'enviado' AND enviado_em >= ?", desde)
      .map((e) => ({ familia: e.familia, em: new Date(e.enviado_em) }))
    const nota = (a: LinhaAviso) => ({ id: a.id, familia: a.familia, desconto: Math.round(((a.cheio - a.preco) * 10_000) / a.cheio), furaDescanso: !!a.fura_descanso })
    let vivos = fila
    for (;;) {
      const plano = planejar(cfg, vivos.map(nota), enviados, agora)
      const perdido = plano.find(({ id, quando }) => {
        const fim = ofertas.get(vivos.find((a) => a.id === id)!.produto_id)?.fim
        return quando > agora && fim && Date.parse(fim) <= quando.getTime()
      })
      if (perdido) {
        // Vai vencer antes de sair: não pode ocupar a vaga de quem ainda chega a tempo.
        db.run('UPDATE aviso SET libera_em = NULL, travas = ? WHERE id = ?', JSON.stringify(perdido.travas), perdido.id)
        vivos = vivos.filter((a) => a.id !== perdido.id)
        continue
      }
      for (const { id, quando, travas } of plano) {
        if (quando.getTime() <= agora.getTime()) marcarEnviado(db, fila.find((a) => a.id === id)!, agora, canal)
        else db.run('UPDATE aviso SET libera_em = ?, travas = ? WHERE id = ?', quando.toISOString(), JSON.stringify(travas), id)
      }
      break
    }
  })
}
