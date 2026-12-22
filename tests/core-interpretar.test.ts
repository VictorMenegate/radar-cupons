import { describe, expect, test } from 'vitest'
import { interpretarCampos, interpretarTexto, lerCentavos, lerCodigo, lerData, lerDesconto } from '../src/core/interpretar.ts'
import { lerPayload } from '../src/core/leitores.ts'

// 22/12/2026, 15h em Brasília.
const agora = new Date('2026-12-22T18:00:00Z')
const ctx = { agora, lojas: ['Mercadão', 'Vitrine', 'Praça Nova'], categorias: ['Café', 'Papelaria', 'Plantas'] }
const ler = (t: string, loja?: string) => interpretarTexto(t, ctx, loja)

test.each([
  ['R$ 1.234,56', 123456], ['80', 8000], ['80,5', 8050], ['80.50', 8050], ['R$1.500', 150000], ['R$ 80.', 8000],
  ['1.23.4', null], ['', null], ['abc', null], ['-5', null],
])('lerCentavos(%s)', (t, v) => expect(lerCentavos(t)).toBe(v))

test('código é dobrado para maiúsculas sem acento nem espaço', () => {
  expect(lerCodigo(' “café 15” ')).toBe('CAFE15')
  expect(lerCodigo('ab')).toBeNull()
  expect(lerCodigo('A$B12')).toBeNull()
})

test.each([
  ['15% OFF', { tipo: 'percentual', valor: 1500 }], ['7,5%', { tipo: 'percentual', valor: 750 }], ['R$ 20,00', { tipo: 'fixo', valor: 2000 }],
  ['Frete grátis', { tipo: 'frete', valor: 10000 }], ['50% no frete', { tipo: 'frete', valor: 5000 }], ['15% + frete grátis', { tipo: 'percentual', valor: 1500 }],
  ['Até 70% OFF', 'Desconto variável (“até X%”)'], ['120%', 'Percentual fora de 0 a 100'], ['0%', 'Percentual fora de 0 a 100'], ['brinde', 'Sem valor de desconto'],
])('lerDesconto(%s)', (t, v) => expect(lerDesconto(t)).toEqual(v))

describe('datas', () => {
  const iso = (t: string, lado: 'inicio' | 'fim' = 'fim') => lerData(t, agora, lado)?.toISOString() ?? null
  test('sem hora, o fim vale até o último segundo do dia em Brasília', () => {
    expect(iso('24/12')).toBe('2026-12-25T02:59:59.000Z')
    expect(iso('24/12', 'inicio')).toBe('2026-12-24T03:00:00.000Z')
  })
  test('sem ano, vale a ocorrência mais próxima', () => {
    expect(iso('05/01')).toBe('2027-01-06T02:59:59.000Z')
    expect(iso('20/12')).toBe('2026-12-21T02:59:59.000Z')
  })
  test('hora em vários jeitos', () => {
    for (const t of ['24/12 18h30', '24/12 às 18:30', '24/12/2026, 18:30', '24/12/26 as 18h30']) expect(iso(t)).toBe('2026-12-24T21:30:00.000Z')
  })
  test('hoje e amanhã usam o dia de Brasília, não o de Greenwich', () => {
    const noite = new Date('2026-12-23T01:00:00Z') // 22h do dia 22
    expect(lerData('hoje', noite, 'fim')!.toISOString()).toBe('2026-12-23T02:59:59.000Z')
    expect(lerData('amanhã', noite, 'fim')!.toISOString()).toBe('2026-12-24T02:59:59.000Z')
  })
  test('data impossível não vira outra data', () => {
    for (const t of ['31/02', '10/13', '24/12 25h', 'logo', '']) expect(iso(t)).toBeNull()
  })
  test('29/02 só existe em ano bissexto', () => {
    expect(iso('29/02/2028')).not.toBeNull()
    expect(iso('29/02/2027')).toBeNull()
  })
})

describe('texto livre', () => {
  test('frase completa', () => {
    expect(ler('Cupom CAFE15 no Mercadão: 15% em café, mínimo R$ 80, máximo R$ 30, até 24/12 às 18h, primeira compra, acumula')).toEqual({
      ok: true, cupom: {
        codigo: 'CAFE15', loja: 'Mercadão', tipo: 'percentual', valor: 1500, minimo: 8000, teto: 3000, categoria: 'Café',
        fim: '2026-12-24T21:00:00.000Z', primeiraCompra: true, acumula: true,
      },
    })
  })
  test('ordem trocada e desconto fixo não se confunde com o mínimo', () => {
    const r = ler('A partir de R$ 120 na Praça Nova: use TINTA25 e ganhe R$ 25')
    expect(r).toMatchObject({ ok: true, cupom: { codigo: 'TINTA25', tipo: 'fixo', valor: 2500, minimo: 12000 } })
  })
  test('"a partir de" com data é início, com dinheiro é mínimo', () => {
    const r = ler('BROTO10 na Vitrine 10% a partir de 26/12, compras de R$ 50')
    expect(r).toMatchObject({ ok: true, cupom: { inicio: '2026-12-26T03:00:00.000Z', minimo: 5000 } })
  })
  test('"não acumula" não é "acumula"', () => {
    expect(ler('BROTO10 na Vitrine 10%, não acumula')).toMatchObject({ cupom: { acumula: false } })
  })
  test('o que não foi dito fica ausente', () => {
    expect(ler('BROTO10 na Vitrine 10%')).toEqual({ ok: true, cupom: { codigo: 'BROTO10', loja: 'Vitrine', tipo: 'percentual', valor: 1000 } })
  })
  test('loja padrão da fonte entra quando o texto não diz', () => {
    expect(ler('Cupom BROTO10: 10%', 'Vitrine')).toMatchObject({ ok: true, cupom: { loja: 'Vitrine' } })
  })
  test.each([
    ['Alguém tem cupom de café para hoje?', 'Sem código válido'], ['BROTO10 dá 10%', 'Loja não informada'], ['BROTO10 na Vitrine', 'Sem valor de desconto'],
    ['BROTO10 na Vitrine: até 30% de desconto', 'Desconto variável (“até X%”)'], ['BROTO10 na Vitrine 10% em café e plantas', 'Mais de uma categoria no texto'],
    ['BROTO10 na Vitrine 10% até 31/02', 'Data ilegível: 31/02'],
  ])('recusa: %s', (t, erro) => expect(ler(t)).toEqual({ ok: false, erro }))
})

describe('campos de feed', () => {
  const base = { codigo: 'X10', loja: 'vitrine', desconto: '10%' }
  test('categoria desconhecida é recusada, não ignorada', () => {
    expect(interpretarCampos({ ...base, categoria: 'Louças' }, ctx)).toEqual({ ok: false, erro: 'Categoria desconhecida: Louças' })
    expect(interpretarCampos({ ...base, categoria: 'todas' }, ctx)).toMatchObject({ cupom: { categoria: null } })
  })
  test('teto zero quer dizer sem teto', () => expect(interpretarCampos({ ...base, teto: '0' }, ctx)).toMatchObject({ cupom: { teto: null } }))
  test('fim antes do início', () => {
    expect(interpretarCampos({ ...base, inicio: '24/12', fim: '23/12' }, ctx)).toMatchObject({ ok: false, erro: 'Termina antes de começar' })
  })
  test('uso passa de 100 e é aparado', () => expect(interpretarCampos({ ...base, uso: '112%' }, ctx)).toMatchObject({ cupom: { uso: 100 } }))
})

describe('envelopes', () => {
  test('CSV com aspas, ponto e vírgula dentro do campo e linha ruim', () => {
    const r = lerPayload('csv', 'codigo;obs;desconto;minimo\r\n"X10";"a;b";"10%";"R$ 1.000,00"\r\nY;;5%;\r\n"Z""99";;5%;', ctx, 'Vitrine')
    expect(r.map((l) => l.ok)).toEqual([true, false, true])
    expect(r[0]).toMatchObject({ cupom: { minimo: 100000 }, bruto: '"X10";"a;b";"10%";"R$ 1.000,00"' })
  })
  test('JSON com item nulo recusa só o item', () => {
    const r = lerPayload('json', JSON.stringify({ cupons: [null, { codigo: 'X10', loja: 'Vitrine', desconto: '10%', acumula: true, minimo: 0 }] }), ctx)
    expect(r.map((l) => l.ok)).toEqual([false, true])
    expect(r[1]).toMatchObject({ cupom: { acumula: true } })
  })
  test('envelope quebrado derruba a leitura', () => {
    expect(() => lerPayload('json', '<html>', ctx)).toThrow('não é JSON')
    expect(() => lerPayload('json', '[]', ctx)).toThrow('cupons')
    expect(() => lerPayload('csv', '<html>', ctx)).toThrow('codigo')
  })
})
