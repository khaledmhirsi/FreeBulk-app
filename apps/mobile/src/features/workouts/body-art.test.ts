import { describe, expect, it } from 'vitest'
import { BODY_ART, BODY_ART_NOTICE } from './body-art'
import { REGIONS } from './muscles'
import { LICENCES } from '../profile/licences'

const views = [BODY_ART.front, BODY_ART.back]

describe('BODY_ART', () => {
  it('covers all 14 regions, with upperBack and lats apart on the back', () => {
    const ids = views.flatMap((v) => v.regions.map((r) => r.region))
    for (const r of REGIONS) expect(ids, r).toContain(r)
    const back = BODY_ART.back.regions.map((r) => r.region)
    expect(back).toContain('upperBack')
    expect(back).toContain('lats')
  })

  it('uses only M, Q, Z and numbers in every path', () => {
    for (const v of views) {
      const all = [v.underlay, ...v.skin.flatMap(([, d]) => d), ...v.regions.flatMap((r) => r.d)]
      for (const d of all) expect(d).toMatch(/^[MQZ0-9. -]+$/)
    }
  })

  it('carries no decorative line on a region', () => {
    for (const v of views) for (const r of v.regions) expect(Object.keys(r).sort()).toEqual(['d', 'region'])
  })
})

describe('licences', () => {
  it('holds the MIT notice in full and lists it', () => {
    expect(BODY_ART_NOTICE).toContain('Copyright (c) 2022 ELABBASSI Hicham')
    expect(BODY_ART_NOTICE).toContain('Permission is hereby granted, free of charge')
    expect(LICENCES.some((l) => l.text === BODY_ART_NOTICE)).toBe(true)
  })
})
