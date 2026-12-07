import { describe, expect, it } from 'vitest'
import { errorLine, errorText, named } from './errors'

describe('errorText', () => {
  it('keeps the error class and the message on one line', () => {
    expect(errorText(new TypeError('x is not\n  a function'))).toBe('TypeError: x is not a function')
  })

  it('drops the bare "Error" class, which says nothing', () => {
    expect(errorText(new Error('database is locked'))).toBe('database is locked')
  })

  it('reads strings and message-shaped objects, and is empty for nothing', () => {
    expect(errorText('boom')).toBe('boom')
    expect(errorText({ message: 'no such table: meals' })).toBe('no such table: meals')
    expect(errorText(null)).toBe('')
    expect(errorText(undefined)).toBe('')
  })

  it('caps the length so a screenshot stays readable', () => {
    expect(errorText('a'.repeat(500))).toHaveLength(160)
  })

  it('never shows an API key that a provider echoed back', () => {
    const text = errorText('Incorrect API key provided: sk-proj-abcdefgh12345678. Also AIzaSyA1234567890abcdefg and sk-ant-api03-abcdefgh1234')
    expect(text).not.toMatch(/abcdefgh|AIzaSyA1/)
    expect(text).toContain('[key]')
  })
})

describe('named', () => {
  it('puts the name of the failure site and the cause after the copy', () => {
    expect(named('WEIGHT-SAVE', 'Couldn’t save your weight.', new Error('database is locked'))).toBe(
      'Couldn’t save your weight. (Error WEIGHT-SAVE: database is locked)',
    )
  })

  it('shows the name alone when there is no cause to report', () => {
    expect(named('SCAN-NO-KEY', 'Add a key.')).toBe('Add a key. (Error SCAN-NO-KEY)')
  })
})

describe('errorLine', () => {
  it('is the name, then the cause when there is one', () => {
    expect(errorLine('SCAN-HTTP-400', 'image exceeds 5 MB')).toBe('Error SCAN-HTTP-400: image exceeds 5 MB')
    expect(errorLine('MEAL-NO-KEY')).toBe('Error MEAL-NO-KEY')
    expect(errorLine('MEAL-NO-KEY', '')).toBe('Error MEAL-NO-KEY')
  })
})
