import { afterEach, expect, it, vi } from 'vitest'
import { nextStep, noteDeletion, wasDeletedAfter } from '../../src/services/sync/todoSyncState'

afterEach(() => vi.restoreAllMocks())

it('forgets a deletion an hour after it ended, but never one that is still running', () => {
  let now = 1_000
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  const asked = nextStep()
  noteDeletion('old')()
  noteDeletion('running')
  now += 59 * 60_000
  noteDeletion('recent')()
  expect(['old', 'running', 'recent'].map(id => wasDeletedAfter(id, asked))).toEqual([true, true, true])
  now += 2 * 60_000
  noteDeletion('next')()
  expect(['old', 'running', 'recent', 'next'].map(id => wasDeletedAfter(id, asked))).toEqual([false, true, true, true])
})
