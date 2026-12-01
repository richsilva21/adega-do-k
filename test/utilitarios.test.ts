import { describe, expect, it } from 'vitest'
import { centavosParaCampo, formatarReais, paraCentavos, paraPercentual, percentualDe, percentualParaCampo } from '../src/renderer/src/lib/dinheiro'
import { centavosCsv, gerarCsv } from '../src/renderer/src/lib/csv'
import { escapar } from '../src/renderer/src/lib/comprovante'

describe('dinheiro', () => {
  it.each([
    ['12', 1200],
    ['12,5', 1250],
    ['12,50', 1250],
    ['0,99', 99],
    ['1.234,56', 123456],
    ['R$ 1.234,56', 123456],
    ['12.50', 1250],
    ['1.234', 123400],
    ['1.234.567', 123456700],
    [',5', 50],
    ['-3,10', -310]
  ])('paraCentavos(%s) = %d', (t, c) => expect(paraCentavos(t)).toBe(c))

  it.each(['', 'abc', '12,345', '1,2,3', '12.3.4,5,6', '1e3'])('rejeita %s', (t) => expect(paraCentavos(t)).toBeNull())

  it('formata em reais', () => {
    expect(formatarReais(123456).replace(/\s/g, ' ')).toBe('R$ 1.234,56')
    expect(centavosParaCampo(1250)).toBe('12,50')
    expect(centavosParaCampo(-5)).toBe('-0,05')
  })

  it('percentual arredonda ao centavo sem float acumulado', () => {
    expect(percentualDe(13880, 10)).toBe(1388)
    expect(percentualDe(999, 5)).toBe(50)
  })
})

describe('percentual', () => {
  it.each([
    ['4,98', 4.98],
    ['4.98', 4.98],
    ['1,999', 1.999],
    ['0', 0],
    ['2%', 2]
  ])('paraPercentual(%s) = %d', (t, v) => expect(paraPercentual(t)).toBe(v))
  it.each(['', 'abc', '4,9876', '-1', '1,2,3'])('rejeita %s', (t) => expect(paraPercentual(t)).toBeNull())
  it('formata para o campo', () => expect(percentualParaCampo(4.98)).toBe('4,98'))
})

describe('csv', () => {
  it('usa ; e BOM, escapa aspas e impede fórmulas', () => {
    const csv = gerarCsv(['a', 'b'], [['x;y', '=CMD()'], ['"q"', -10]])
    expect(csv.startsWith('﻿')).toBe(true)
    expect(csv).toContain('"x;y";\'=CMD()')
    expect(csv).toContain('"""q""";-10')
    expect(centavosCsv(-1234)).toBe('-12,34')
  })
})

describe('comprovante', () => {
  it('escapa HTML de nomes de produto', () => {
    expect(escapar('<img src=x onerror=alert(1)>')).toBe('&lt;img src=x onerror=alert(1)&gt;')
  })
})
