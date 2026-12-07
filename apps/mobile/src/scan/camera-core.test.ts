import { describe, expect, it } from 'vitest'
import { addShots, CAMERA_HINT, CAMERA_MORE, CAMERA_WAYS, LABEL_HINT, slotsLeft, type Shot } from './camera-core'

const s = (n: number): Shot => ({ uri: `${n}.jpg`, source: 'camera' })

describe('one camera', () => {
  it('a scan never holds more than four photos', () => {
    expect(addShots([s(1), s(2), s(3)], [s(4), s(5)])).toEqual([s(1), s(2), s(3), s(4)])
    expect(slotsLeft([s(1)])).toBe(3)
    expect(slotsLeft([s(1), s(2), s(3), s(4)])).toBe(0)
  })
  it('the camera row offers the other ways to log, exercise, weight, sleep and water behind More', () => {
    expect(CAMERA_WAYS.map((w) => w.key)).toEqual(['search', 'fast', 'describe', 'quick'])
    expect(CAMERA_WAYS.map((w) => w.href)).toEqual(['/food-search', '/fast-meals', '/describe', '/quick-add'])
    expect(CAMERA_MORE.map((w) => w.key)).toEqual(['exercise', 'weight', 'sleep', 'water'])
    // Sleep opens its screen; water has none: the camera adds a glass in place.
    expect(CAMERA_MORE.map((w) => w.href)).toEqual(['/log-exercise', '/log-weight', '/sleep', null])
    // The pills colour their icon by area.
    expect([...CAMERA_WAYS, ...CAMERA_MORE].map((w) => w.area)).toEqual(['food', 'food', 'food', 'food', 'training', 'body', 'sleep', 'water'])
  })
  it('hints have no em-dash', () => expect(CAMERA_HINT + LABEL_HINT).not.toContain('—'))
})
