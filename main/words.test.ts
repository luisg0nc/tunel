import { describe, expect, it } from 'vitest'
import { RESULT } from './testResult'
import { aheadWords, figure, groundWords, kmh, liftWords, meshWords, SIDE_WORDS, sentence, settledWords, signed, trustWords, verdictOf, wallWords, wayWords } from './words'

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

describe('how far to trust a result', () => {
  it('says the mesh, with how close the solve came', () => {
    expect(meshWords(RESULT)).toBe('Mesh normal: 3012340 cells, wall layers on 82 percent of the skin, y+ from 4 to 190, worst residual 0.00008.')
  })

  it('says that no wall layers were made, and leaves y+ out when there is none', () => {
    const mesh = { ...RESULT.mesh, layers_share: null, yplus: null }
    expect(wallWords(mesh)).toBe('no wall layers were made')
    expect(meshWords({ ...RESULT, mesh })).toBe('Mesh normal: 3012340 cells, no wall layers were made, worst residual 0.00008.')
    // Layers with no y+ says the share alone, and no y+ with no layers is not asked after.
    expect(wallWords({ ...RESULT.mesh, yplus: null })).toBe('wall layers on 82 percent of the skin')
    expect(wallWords({ ...RESULT.mesh, layers_share: null })).toBe('no wall layers were made')
  })

  it('says nothing more of a result that settled', () => {
    expect(settledWords(RESULT)).toBeNull()
    expect(trustWords(RESULT)).toEqual([meshWords(RESULT)])
  })

  it('says a result that did not settle is not final, and a quick one is for comparing', () => {
    const loose = { ...RESULT, settled: 'not settled' as const, mesh: { ...RESULT.mesh, name: 'quick' as const } }
    expect(settledWords(loose)).toBe('Not settled: the drag still moved by 0.4 percent over the last fifth of the run, and the worst residual was 0.00008. Do not take the forces as final.')
    expect(trustWords(loose)).toEqual([settledWords(loose), meshWords(loose), 'Good for comparing, not for a final number.'])
  })
})

describe('aheadWords', () => {
  it('says the study\'s own ahead, and the turns beside it only where there are some', () => {
    expect(aheadWords({ ahead: [1, 0, 0], yaw_deg: 0, pitch_deg: 0 })).toBe('+x')
    expect(aheadWords({ ahead: [1, 0, 0], yaw_deg: 10, pitch_deg: 0 })).toBe('+x, yaw 10 degrees')
    expect(aheadWords({ ahead: [0, -1, 0], yaw_deg: -5.25, pitch_deg: 3 })).toBe('-y, yaw -5.25 degrees, pitch 3 degrees')
  })
})

describe('groundWords', () => {
  it('says free air, the lowest point, and a height in the project\'s frame', () => {
    expect(groundWords(null, { ground_at: null })).toBe('none, free air')
    expect(groundWords({ offset_mm: 12, moving: true }, { ground_at: null })).toBe('under the lowest point of the parts, moving with the air')
    expect(groundWords({ offset_mm: -540, moving: false }, { ground_at: -40 })).toBe("at -40 mm along up, in the project's frame, standing still")
  })

  it('never says the engine\'s offset, which is in the first item\'s frame', () => {
    expect(groundWords({ offset_mm: -540, moving: true }, { ground_at: -40 })).not.toContain('540')
  })
})

describe('signed', () => {
  it('shows the sign of a force, and none for nothing', () => {
    expect(signed(0.4)).toBe('+0.4')
    expect(signed(-12.34)).toBe('-12.3')
    expect(signed(0)).toBe('0')
    expect(signed(-0.00001)).toBe('-0.00001')
    expect(SIDE_WORDS).toBe('positive to the right of the way of travel')
  })
})
