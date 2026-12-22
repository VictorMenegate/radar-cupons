import { describe, expect, test } from 'vitest'
import { fimDoSilencio, mereceAviso, planejar, primeiraVaga, type ConfigAvisos } from '../src/core/avisos.ts'
import { preencher, validarModelo } from '../src/core/modelo.ts'
import { HORA, mais, MINUTO } from '../src/core/tempo.ts'

const cfg: ConfigAvisos = { silencioDe: 22 * 60, silencioAte: 8 * 60, limiteHora: 2, descansoMin: 180, descontoMinimo: 1000, quedaMinima: 500, repetirDias: 7 }
/** Hora de Brasília em 22/12/2026. */
const as = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 22, h + 3, m))

describe('silêncio', () => {
  test('atravessa a meia-noite', () => {
    expect(fimDoSilencio(cfg, as(21, 59))).toBeNull()
    expect(fimDoSilencio(cfg, as(22))).toEqual(as(32))
    expect(fimDoSilencio(cfg, as(3, 15))).toEqual(as(8))
    expect(fimDoSilencio(cfg, as(8))).toBeNull()
  })
  test('no mesmo dia e desligado', () => {
    expect(fimDoSilencio({ silencioDe: 720, silencioAte: 780 }, as(12, 30))).toEqual(as(13))
    expect(fimDoSilencio({ silencioDe: 720, silencioAte: 720 }, as(12))).toBeNull()
  })
  test('segundos não empurram para o minuto seguinte', () => expect(fimDoSilencio(cfg, new Date(as(3).getTime() + 30_500))).toEqual(as(8)))
})

describe('vaga', () => {
  test('livre sai agora', () => expect(primeiraVaga(cfg, 'A', [], as(10))).toEqual({ quando: as(10), travas: [] }))
  test('descanso é por família', () => {
    const enviados = [{ familia: 'A', em: as(9) }]
    expect(primeiraVaga(cfg, 'A', enviados, as(10))).toEqual({ quando: as(12), travas: ['descanso'] })
    expect(primeiraVaga(cfg, 'B', enviados, as(10)).quando).toEqual(as(10))
    expect(primeiraVaga(cfg, 'A', enviados, as(10), true).quando).toEqual(as(10))
  })
  test('descanso que termina no silêncio espera a manhã', () => {
    expect(primeiraVaga(cfg, 'A', [{ familia: 'A', em: as(20) }], as(21))).toEqual({ quando: as(32), travas: ['descanso', 'silencio'] })
  })
  test('limite usa janela deslizante, não a hora cheia', () => {
    const enviados = [{ familia: 'A', em: as(9, 40) }, { familia: 'B', em: as(9, 50) }]
    expect(primeiraVaga(cfg, 'C', enviados, as(10, 5))).toEqual({ quando: as(10, 40), travas: ['limite'] })
  })
})

describe('plano da fila', () => {
  const item = (id: number, familia: string, desconto = 1000) => ({ id, familia, desconto, furaDescanso: false })
  test('maior desconto primeiro; os outros se espalham', () => {
    const p = planejar(cfg, [item(1, 'A', 1000), item(2, 'A', 3000), item(3, 'B', 2000)], [], as(10))
    expect(p.map((x) => [x.id, x.quando])).toEqual([[2, as(10)], [3, as(10)], [1, as(13)]])
  })
  test('qualquer plano respeita silêncio, limite e descanso ao mesmo tempo', () => {
    let s = 3
    const n = (max: number) => { s = (s * 1103515245 + 12345) % 2147483648; return Math.floor((s / 2147483648) * max) }
    for (let k = 0; k < 60; k++) {
      const c = { ...cfg, limiteHora: 1 + n(3), descansoMin: n(400) }
      const inicio = mais(as(0), n(1440) * MINUTO)
      const fila = Array.from({ length: 12 }, (_, i) => item(i, `F${n(4)}`, n(5000)))
      const p = planejar(c, fila, [], inicio)
      for (const x of p) {
        expect(x.quando.getTime()).toBeGreaterThanOrEqual(inicio.getTime())
        expect(fimDoSilencio(c, x.quando)).toBeNull()
        const hora = p.filter((y) => y.quando >= x.quando && y.quando.getTime() < x.quando.getTime() + HORA)
        expect(hora.length).toBeLessThanOrEqual(c.limiteHora)
        for (const y of p) if (y !== x && fila[y.id]!.familia === fila[x.id]!.familia) expect(Math.abs(y.quando.getTime() - x.quando.getTime())).toBeGreaterThanOrEqual(c.descansoMin * MINUTO)
      }
    }
  })
})

describe('avisar ou não', () => {
  const avalia = (preco: number, ultimo: { preco: number; em: Date } | null = null, alvo: number | null = null) => mereceAviso(cfg, { preco, cheio: 10000, alvo }, ultimo, as(10))
  test('desconto no limite exato', () => {
    expect(avalia(9000)).toMatchObject({ avisa: true, motivo: 'Desconto bom' })
    expect(avalia(9001)).toMatchObject({ avisa: false, motivo: 'Desconto baixo' })
  })
  test('alvo vale mesmo sem desconto, e desconto zero nunca é oferta', () => {
    expect(avalia(10000, null, 10000)).toMatchObject({ avisa: true, motivo: 'Preço no alvo' })
    expect(mereceAviso({ ...cfg, descontoMinimo: 0 }, { preco: 10000, cheio: 10000, alvo: null }, null, as(10)).avisa).toBe(false)
  })
  test('repete só se cair o bastante ou passar o prazo', () => {
    const ontem = { preco: 8000, em: as(-14) }
    expect(avalia(8000, ontem)).toMatchObject({ avisa: false, motivo: 'Já avisado' })
    expect(avalia(7601, ontem).avisa).toBe(false)
    expect(avalia(7600, ontem)).toEqual({ avisa: true, motivo: 'Caiu mais', furaDescanso: true })
    expect(avalia(8000, { preco: 8000, em: mais(as(10), -7 * 24 * HORA) })).toMatchObject({ avisa: true, furaDescanso: false })
  })
})

describe('modelo', () => {
  const v = { produto: 'Vaso', de: 'R$ 10', por: 'R$ 8', desconto: '20%', loja: 'Vitrine', cupons: null, validade: null }
  test('trecho opcional some quando falta o campo', () => {
    expect(preencher('{produto}\n[Cupom: {cupons}]\n[De {de} ]por {por}', v)).toBe('Vaso\nDe R$ 10 por R$ 8')
  })
  test('valor com cara de campo não é trocado de novo', () => expect(preencher('{produto}', { ...v, produto: '{loja} $& [x]' })).toBe('{loja} $& [x]'))
  test.each([['{preco}', 'Campo desconhecido: {preco}'], ['[a [b]]', 'Colchete dentro de colchete'], ['a]', 'Colchete fechado sem abrir'], ['[a', 'Falta fechar um colchete'], ['{produto', 'Chave sem par'], ['  ', 'Modelo vazio'], ['{produto} por {por}', null]])(
    'validarModelo(%s)', (m, e) => expect(validarModelo(m)).toBe(e))
})
