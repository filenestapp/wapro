import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NOTE_PAUSE_MS, NoteKeeper, type NoteState } from '../../content/services/chatCompanion/noteKeeper'

const settle = () => vi.advanceTimersByTimeAsync(0)

describe('saving notes by itself', () => {
  let answers: Array<{ id: string; text: string; stored?: string[]; ok: () => void; fail: () => void }>
  let states: Array<[string, NoteState]>
  let typed: Array<[string, string]>
  let keeper: NoteKeeper

  beforeEach(() => {
    vi.useFakeTimers()
    answers = []
    states = []
    typed = []
    keeper = new NoteKeeper(
      (id, text, stored) => new Promise((resolve, reject) => answers.push({ id, text, stored, ok: resolve, fail: () => reject(new Error('no')) })),
      (id, state) => states.push([id, state]),
      (id, text) => typed.push([id, text]),
    )
  })
  afterEach(() => vi.useRealTimers())

  it('saves once after a pause, not with every key', async () => {
    keeper.type('a', 'h', 'before')
    await vi.advanceTimersByTimeAsync(NOTE_PAUSE_MS - 1)
    keeper.type('a', 'hi', 'before')
    await vi.advanceTimersByTimeAsync(NOTE_PAUSE_MS - 1)
    expect(answers).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(answers.map(({ id, text }) => [id, text])).toEqual([['a', 'hi']])
    answers[0].ok()
    await settle()
    expect(keeper.unsaved('a')).toBeUndefined()
    expect(states.at(-1)).toEqual(['a', 'saved'])
  })

  it('keeps what is typed while an older text is being saved', async () => {
    keeper.type('a', 'one', 'before')
    void keeper.flush('a')
    keeper.type('a', 'one two', 'before')
    answers[0].ok()
    await settle()
    expect(keeper.unsaved('a')).toBe('one two')
    expect(states.at(-1)).toEqual(['a', 'typing'])
    await vi.advanceTimersByTimeAsync(NOTE_PAUSE_MS)
    expect(answers[1]).toMatchObject({ id: 'a', text: 'one two' })
  })

  it('keeps a text that was not saved and saves it with the next try', async () => {
    keeper.type('a', 'keep me', 'before')
    void keeper.flush('a')
    answers[0].fail()
    await settle()
    expect(keeper.state('a')).toBe('failed')
    expect(keeper.unsaved('a')).toBe('keep me')
    void keeper.flush('a')
    expect(answers[1]).toMatchObject({ id: 'a', text: 'keep me' })
  })

  it('sends nothing any more after it has forgotten everything', async () => {
    keeper.type('a', 'x', 'before')
    keeper.type('b', 'y', 'before')
    void keeper.flush('b')
    keeper.forgetAll()
    answers[0].fail()
    await vi.advanceTimersByTimeAsync(NOTE_PAUSE_MS * 2)
    expect(answers).toHaveLength(1)
    expect(keeper.unsaved('a')).toBeUndefined()
    expect(keeper.unsaved('b')).toBeUndefined()
  })

  it('says with a second try what can be stored', async () => {
    keeper.type('a', 'one', 'before')
    void keeper.flush('a')
    keeper.type('a', 'one two', 'ignored')
    expect(typed).toEqual([['a', 'one'], ['a', 'one two']])
    void keeper.flush('a')
    answers[1].fail()
    await settle()
    void keeper.flush('a')
    expect(answers.map(({ stored }) => stored)).toEqual([undefined, undefined, ['before', 'one', 'one two']])
  })

  it('forgets a failed text once the panel has it, and only then', async () => {
    keeper.type('a', 'one ', 'before')
    keeper.confirm('a', 'one')
    expect(keeper.unsaved('a')).toBe('one ')
    void keeper.flush('a')
    answers[0].fail()
    await settle()
    keeper.confirm('a', 'other')
    expect(keeper.unsaved('a')).toBe('one ')
    keeper.confirm('a', 'one')
    expect(keeper.hasUnsaved()).toBe(false)
    expect(states.at(-1)).toEqual(['a', 'saved'])
  })

  it('goes on asking after a failed save until one has worked', async () => {
    keeper.type('a', 'one', 'before')
    void keeper.flush('a')
    answers[0].fail()
    await settle()
    keeper.type('a', 'one two', 'x')
    void keeper.flush('a')
    expect(answers[1].stored).toEqual(['before', 'one'])
    // Typed while a save fails.
    keeper.type('a', 'three', 'x')
    keeper.type('a', 'three!', 'x')
    answers[1].fail()
    await settle()
    void keeper.flush('a')
    expect(answers[2].stored).toEqual(['before', 'one', 'one two'])
    keeper.type('a', 'four', 'x')
    answers[2].ok()
    await settle()
    void keeper.flush('a')
    expect(answers[3].stored).toBeUndefined()
  })
})
