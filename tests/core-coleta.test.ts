import { describe, expect, test } from 'vitest'
import { estadoDe, leituraSuspeita } from '../src/core/ciclo.ts'
import type { Observado } from '../src/core/cupom.ts'
import { consultar, falha, NOVO, sucesso, type Disjuntor } from '../src/core/disjuntor.ts'
import { fundir } from '../src/core/fusao.ts'
import { HORA, mais, MINUTO } from '../src/core/tempo.ts'

const agora = new Date('2026-12-22T18:00:00Z')
const em = (h: number) => mais(agora, h * HORA).toISOString()

describe('fusão', () => {
  const visto = (fonte: string, confianca: number, dados: Partial<Observado>, vistoEm = em(-1)) => ({ fonte, confianca, vistoEm, dados: { codigo: 'A', loja: 'L', tipo: 'percentual', valor: 1000, ...dados } as Observado })
  test('fonte fraca completa o que a forte não disse, sem divergência', () => {
    const f = fundir([visto('Mural', 40, { teto: 3000 }), visto('Feed', 90, { minimo: 8000 })])
    expect(f.regras).toMatchObject({ minimo: 8000, teto: 3000, acumula: false })
    expect(f.origem).toEqual({ desconto: 'Feed', minimo: 'Feed', teto: 'Mural' })
    expect(f.divergencias).toEqual([])
  })
  test('no conflito vale a mais confiável, e o conflito aparece', () => {
    const f = fundir([visto('Mural', 40, { minimo: 6000 }), visto('Feed', 90, { minimo: 8000 })])
    expect(f.regras.minimo).toBe(8000)
    expect(f.divergencias).toEqual([{ campo: 'minimo', valores: [{ fonte: 'Feed', valor: 8000 }, { fonte: 'Mural', valor: 6000 }] }])
  })
  test('"sem teto" dito de propósito vence o teto da fonte fraca', () => {
    expect(fundir([visto('Mural', 40, { teto: 3000 }), visto('Feed', 90, { teto: null })]).regras.teto).toBeNull()
  })
  test('tipo e valor vêm juntos da mesma fonte', () => {
    const f = fundir([visto('Mural', 40, { tipo: 'fixo', valor: 1500 }), visto('Feed', 90, { valor: 1500 })])
    expect(f.regras).toMatchObject({ tipo: 'percentual', valor: 1500 })
    expect(f.divergencias[0]).toMatchObject({ campo: 'desconto' })
  })
  test('empate de confiança fica com a leitura mais nova', () => {
    expect(fundir([visto('A', 50, { minimo: 1 }, em(-5)), visto('B', 50, { minimo: 2 }, em(-1))]).regras.minimo).toBe(2)
  })
  test('uso é o maior, venha de quem vier', () => {
    expect(fundir([visto('Mural', 40, { uso: 91 }), visto('Feed', 90, { uso: 70 })]).regras.uso).toBe(91)
  })
  test('segundos de diferença no prazo não são divergência', () => {
    expect(fundir([visto('A', 50, { fim: '2026-12-24T02:59:59.000Z' }), visto('B', 40, { fim: '2026-12-24T02:59:00.000Z' })]).divergencias).toEqual([])
  })
})

describe('ciclo de vida', () => {
  const estado = (x: object) => estadoDe({ inicio: null, fim: null, uso: null, primeiroEm: em(-48), sumiu: false, ...x }, agora).estado
  test('limites', () => {
    expect(estado({})).toBe('ativo')
    expect(estado({ primeiroEm: em(-23.9) })).toBe('novo')
    expect(estado({ primeiroEm: em(-24) })).toBe('ativo')
    expect(estado({ uso: 79 })).toBe('ativo')
    expect(estado({ uso: 80 })).toBe('esgotando')
    expect(estado({ fim: em(12) })).toBe('esgotando')
    expect(estado({ fim: em(12.1) })).toBe('ativo')
    expect(estado({ fim: em(0) })).toBe('expirado')
    expect(estado({ uso: 100 })).toBe('expirado')
    expect(estado({ sumiu: true })).toBe('expirado')
    expect(estado({ inicio: em(1) })).toBe('agendado')
    expect(estado({ inicio: em(0) })).toBe('ativo')
  })
  test('acabar pesa mais que ser novo', () => expect(estado({ primeiroEm: em(-1), uso: 95 })).toBe('esgotando'))
  test('queda brusca é suspeita, fonte pequena não', () => {
    expect(leituraSuspeita(10, 2)).toBe(true)
    expect(leituraSuspeita(10, 3)).toBe(false)
    expect(leituraSuspeita(3, 0)).toBe(false)
  })
})

describe('disjuntor', () => {
  const quebrar = (d: Disjuntor, vezes: number) => { for (let i = 0; i < vezes; i++) d = falha(d, agora); return d }
  test('abre na terceira falha seguida', () => {
    expect(quebrar(NOVO, 2)).toMatchObject({ estado: 'fechado', falhas: 2 })
    expect(quebrar(NOVO, 3)).toMatchObject({ estado: 'aberto', falhas: 3, liberaEm: em(1) })
  })
  test('sucesso no meio zera a conta', () => expect(quebrar(sucesso(), 2).estado).toBe('fechado'))
  test('aberto barra até a hora e depois testa uma vez', () => {
    const d = quebrar(NOVO, 3)
    expect(consultar(d, mais(agora, 59 * MINUTO)).passa).toBe(false)
    expect(consultar(d, mais(agora, HORA))).toMatchObject({ passa: true, disjuntor: { estado: 'meia' } })
  })
  test('falhar no teste reabre com o dobro da espera, até o teto', () => {
    let d = quebrar(NOVO, 3)
    const esperas: number[] = []
    for (let i = 0; i < 5; i++) {
      const t = new Date(d.liberaEm!)
      d = falha(consultar(d, t).disjuntor, t)
      esperas.push((Date.parse(d.liberaEm!) - t.getTime()) / HORA)
    }
    expect(esperas).toEqual([2, 4, 8, 8, 8])
  })
  test('passar no teste fecha e esquece as aberturas', () => expect(sucesso()).toEqual(NOVO))
})
