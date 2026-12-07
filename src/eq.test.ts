import { describe, expect, it } from 'vitest'
import { activeGains, cleanEq, DEFAULT_EQ, eqFromPreset, eqWithBand, eqWithPreamp, EQ_BANDS, EQ_LIMIT, presetPreamp } from './eq'

describe('equaliser', () => {
  it('starts off and flat', () => {
    expect(DEFAULT_EQ.on).toBe(false)
    expect(activeGains(DEFAULT_EQ).bands.every((b) => b === 0)).toBe(true)
  })
  it('turns on with a preset and leaves headroom for its boosts', () => {
    const eq = eqFromPreset('bass')
    expect(eq.on).toBe(true)
    expect(eq.bands[0]).toBe(6)
    expect(eq.preamp).toBe(presetPreamp(eq.bands))
    expect(eq.preamp).toBeLessThan(0)
  })
  it('becomes Custom when a band is moved, and stays within the limits', () => {
    const eq = eqWithBand(eqFromPreset('rock'), 3, 40)
    expect(eq.preset).toBe('custom')
    expect(eq.bands[3]).toBe(EQ_LIMIT)
    expect(eqWithPreamp(eq, -99).preamp).toBe(-EQ_LIMIT)
  })
  it('is flat while switched off', () => {
    const eq = { ...eqFromPreset('dance'), on: false }
    expect(activeGains(eq)).toEqual({ bands: EQ_BANDS.map(() => 0), preamp: 0 })
  })
  it('cleans up anything saved wrongly', () => {
    expect(cleanEq(null)).toEqual(DEFAULT_EQ)
    const eq = cleanEq({ on: true, preset: 'nope', bands: [3, 'x', 99], preamp: Infinity })
    expect(eq).toEqual({ on: true, preset: 'custom', bands: [3, 0, 12, 0, 0, 0, 0, 0, 0, 0], preamp: 0 })
  })
})
