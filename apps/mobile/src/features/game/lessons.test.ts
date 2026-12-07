import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LESSONS, lessonCard, lessonPath } from './lessons'

const NOTES = join(__dirname, '../../../../../research_notes')
const notes = ['Athlete nutrition app features', 'Native mobile UX audit research']
  .flatMap((dir) => readdirSync(join(NOTES, dir)).map((f) => readFileSync(join(NOTES, dir, f), 'utf8')))
  .join('\n')

describe('lessons', () => {
  it('has about 20, each with 3 to 5 cards, an action and a unique id', () => {
    expect(LESSONS.length).toBeGreaterThanOrEqual(18)
    expect(new Set(LESSONS.map((l) => l.id)).size).toBe(LESSONS.length)
    for (const l of LESSONS) {
      expect(l.cards.length, l.id).toBeGreaterThanOrEqual(3)
      expect(l.cards.length, l.id).toBeLessThanOrEqual(5)
      expect(l.action.length, l.id).toBeGreaterThan(10)
      for (const c of l.cards) expect(c.length, `${l.id}: card too long for one screen`).toBeLessThanOrEqual(220)
    }
  })

  it('cites only URLs that are in the research notes', () => {
    for (const l of LESSONS) {
      for (const s of [l.source, ...(l.extraSource ? [l.extraSource] : [])]) expect(notes.includes(s.url), `${l.id}: ${s.url}`).toBe(true)
    }
  })

  it('credits the 20 to 40 g dose to the ISSN stand', () => {
    const l = LESSONS.find((x) => x.id === 'protein-per-meal')!
    expect(l.cards.join(' ')).toMatch(/ISSN position stand gives 20 to 40 g/)
    expect(l.extraSource?.url).toBe('https://pubmed.ncbi.nlm.nih.gov/28642676/')
  })

  it('never scolds', () => {
    const text = LESSONS.flatMap((l) => [l.title, l.action, ...l.cards]).join(' ')
    expect(text).not.toMatch(/you (failed|missed|forgot)|cheat|guilt|bad food|lazy|shame/i)
  })
})

describe('lessonPath', () => {
  const ids = LESSONS.map((l) => l.id)

  it('opens the first lesson before anything is logged', () => {
    const p = lessonPath(new Set(), 0)
    expect(p.next?.id).toBe(ids[0])
    expect(p.steps.filter((s) => s.state === 'next')).toHaveLength(1)
    expect(p.steps.slice(1).every((s) => s.state === 'locked' || s.lesson.alwaysOpen)).toBe(true)
  })

  it('opens one lesson per active day, so there is exactly one next step', () => {
    const p = lessonPath(new Set([ids[0]!, ids[1]!]), 5)
    expect(p.doneCount).toBe(2)
    expect(p.next?.id).toBe(ids[2])
    expect(p.steps.map((s) => s.state).slice(0, 4)).toEqual(['done', 'done', 'next', 'locked'])
  })

  it('waits for the next active day once today’s lesson is done', () => {
    const p = lessonPath(new Set([ids[0]!, ids[1]!]), 2)
    expect(p.next).toBeNull()
    expect(p.steps[2]!.state).toBe('locked')
  })

  it('keeps the under-fuelling lesson open from day one, whatever else is locked', () => {
    for (const [done, activeDays] of [[[], 0], [[ids[0]!], 1], [ids.slice(0, 5), 3]] as const) {
      const step = lessonPath(new Set(done), activeDays).steps.find((s) => s.lesson.id === 'under-fuelling')!
      expect(step.state).toBe('open')
    }
    // Still exactly one next step, and it is not the safety lesson.
    const p = lessonPath(new Set(), 0)
    expect(p.next?.id).toBe(ids[0])
    expect(p.steps.filter((s) => s.state === 'locked')).toHaveLength(ids.length - 2)
  })

  it('has no next step when everything is done', () => {
    expect(lessonPath(new Set(ids), 100).next).toBeNull()
  })

  it('keeps house safety advice out of the cited cards', () => {
    const creatine = LESSONS.find((l) => l.id === 'creatine')!
    expect(creatine.cards.join(' ')).not.toMatch(/kidney|under 18|pregnant/)
    expect(creatine.note).toMatch(/kidney condition, are under 18 or pregnant/)
  })
})

describe('lessonCard', () => {
  const lesson = LESSONS[0]!

  it('opens every readable lesson and says where it stands', () => {
    expect(lessonCard({ lesson, state: 'done' })).toEqual({ caption: 'Finished', label: `${lesson.title}. Finished. Opens the lesson.`, opens: true })
    expect(lessonCard({ lesson, state: 'next' }).caption).toMatch(/^Up Next · \d+ min$/)
    expect(lessonCard({ lesson, state: 'next' }).opens).toBe(true)
    expect(lessonCard({ lesson, state: 'open' }).caption).toMatch(/^Open Any Time · \d+ min$/)
  })

  it('keeps a locked lesson shut, without blame', () => {
    const card = lessonCard({ lesson, state: 'locked' })
    expect(card).toEqual({ caption: 'Locked', label: `${lesson.title}. Locked. Unlocks as you keep logging.`, opens: false })
  })
})
