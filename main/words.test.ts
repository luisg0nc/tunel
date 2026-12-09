import { describe, expect, it } from 'vitest'
import { RESULT } from './testResult'
import { figure, kmh, liftWords, sentence, verdictOf, wayWords } from './words'

describe('the words of a number', () => {
  it('keeps three figures and no trailing zero', () => {
    expect(figure(310.2)).toBe('310')
    expect(figure(0.04567)).toBe('0.0457')
    expect(figure(5)).toBe('5')
    expect(figure(-0)).toBe('0')
    expect(figure(12345)).toBe('12300')
  })

  it('says a speed in km/h', () => {
    expect(figure(kmh(27.8))).toBe('100')
  })

  it('capitalises a sentence, and says a way', () => {
    expect(sentence('nearly settled')).toBe('Nearly settled')
    expect(wayWords([-1, 0, 0])).toBe('-x')
    expect(wayWords([0, 0, 1])).toBe('+z')
    expect(wayWords([0.6, 0.8, 0])).toBe('(0.6, 0.8, 0)')
  })

  it('calls a lift that is negative a downforce', () => {
    expect(liftWords(-88)).toEqual({ word: 'downforce', n: 88 })
    expect(liftWords(12)).toEqual({ word: 'lift', n: 12 })
    expect(liftWords(0)).toEqual({ word: 'lift', n: 0 })
  })
})

describe('verdictOf', () => {
  it('leads with how it settled, then the drag and the lift or downforce, the speed and the mesh', () => {
    expect(verdictOf(RESULT)).toBe('Settled: drag 310 N, downforce 88 N at 100 km/h (normal).')
  })

  it('says lift for a positive lift, and each way of settling', () => {
    const lifting = { ...RESULT, forces: { ...RESULT.forces, total: { ...RESULT.forces.total, lift_n: 12.34 } } }
    expect(verdictOf({ ...lifting, settled: 'nearly' })).toBe('Nearly settled: drag 310 N, lift 12.3 N at 100 km/h (normal).')
    expect(verdictOf({ ...lifting, settled: 'not settled' })).toMatch(/^Not settled: /)
  })

  it('adds that a quick one is for comparing, not for a number', () => {
    expect(verdictOf({ ...RESULT, mesh: { ...RESULT.mesh, name: 'quick' } })).toBe(
      'Settled: drag 310 N, downforce 88 N at 100 km/h (quick). Good for comparing, not for a final number.'
    )
  })
})
