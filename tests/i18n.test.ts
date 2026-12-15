import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { formatNumber, formatPercent, isText, setLanguage, t } from '../src/core/i18n'
import { findPen, penName, STABILO_PEN_68 } from '../src/core/pens'

describe('languages', () => {
  afterEach(() => setLanguage('en'))

  it('starts in English and changes to German', () => {
    const pen = findPen('68-46')!
    expect([t('Pen {0}', 1), penName(pen), formatNumber(1234.5), formatPercent(50)]).toEqual(['Pen 1', 'black', '1,234.5', '50%'])
    setLanguage('de')
    expect([t('Pen {0}', 1), penName(pen), formatPercent(50)]).toEqual(['Stift 1', 'schwarz', '50 %'])
  })

  it('has a translation for each text on the page', () => {
    const body = readFileSync('index.html', 'utf8').split('<body>')[1]
    const texts = [
      ...[...body.matchAll(/>([^<>]+)</g)].map((m) => m[1].trim()),
      ...[...body.matchAll(/(?:title|aria-label|placeholder)="([^"]*)"/g)].map((m) => m[1]),
    ]
    const same = ['', 'BendArrt', 'EN', 'DE', 'English', 'Deutsch', 'SVG', 'PNG', '−', '+']
    expect(texts.filter((text) => !same.includes(text) && !isText(text))).toEqual([])
  })

  it('has both names for each pen', () => {
    for (const pen of STABILO_PEN_68) expect(pen.name && pen.german, pen.id).toBeTruthy()
  })
})
