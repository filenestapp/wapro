import { describe, expect, it } from 'vitest'
import {
  activeCampaigns,
  describeDue,
  describeWait,
  enabledReplies,
  isReplyActiveNow,
  pickTodayTodos,
} from '../../src/pages/Today/todayModel'

const at = (s) => new Date(s)

describe('Today page model', () => {
  it('describes how long a customer has waited and flags late replies', () => {
    const now = at('2026-12-15T10:00:00').getTime()
    const sec = (iso) => at(iso).getTime() / 1000
    expect(describeWait(sec('2026-12-15T09:59:40'), now)).toEqual({ key: 'todayWaitJustNow', value: 0, late: false })
    expect(describeWait(sec('2026-12-15T09:58:00'), now)).toEqual({ key: 'todayWaitMinutes', value: 2, late: false })
    expect(describeWait(sec('2026-12-15T09:25:00'), now)).toEqual({ key: 'todayWaitMinutes', value: 35, late: true })
    expect(describeWait(sec('2026-12-15T07:00:00'), now)).toEqual({ key: 'todayWaitHours', value: 3, late: true })
    expect(describeWait(sec('2026-12-13T09:00:00'), now)).toEqual({ key: 'todayWaitDays', value: 2, late: true })
  })

  it('keeps open to-dos due by the end of today, overdue first', () => {
    const now = at('2026-12-15T12:00:00')
    const todos = [
      { id: 'later', title: 'today 18:00', completed: false, dueDate: '2026-12-15T18:00:00' },
      { id: 'tomorrow', title: 'tomorrow', completed: false, dueDate: '2026-12-16T09:00:00' },
      { id: 'done', title: 'done', completed: true, dueDate: '2026-12-15T08:00:00' },
      { id: 'nodue', title: 'no date', completed: false },
      { id: 'old', title: 'yesterday', completed: false, dueDate: '2026-12-14T09:00:00' },
      { id: 'soon', title: 'today 15:00', completed: false, dueDate: '2026-12-15T15:00:00' },
    ]
    expect(pickTodayTodos(todos, now).map((r) => r.todo.id)).toEqual(['old', 'soon', 'later'])
  })

  it('describes due times', () => {
    const now = at('2026-12-15T12:00:00')
    expect(describeDue(at('2026-12-15T15:00:00'), now)).toEqual({ key: 'todayDueAt', time: '15:00', late: false })
    expect(describeDue(at('2026-12-15T09:30:00'), now)).toEqual({ key: 'todayOverdueAt', time: '09:30', late: true })
    expect(describeDue(at('2026-12-14T09:00:00'), now)).toEqual({ key: 'todayOverdueDays', value: 1, late: true })
  })

  it('shows running and paused bulk sends with progress', () => {
    const rows = activeCampaigns([
      { id: 'a', status: 'running', contactIds: ['1', '2', '3', '4'], contactResults: [
        { contactId: '1', status: 'success' }, { contactId: '2', status: 'failed' }, { contactId: '3', status: 'pending' },
      ] },
      { id: 'b', status: 'paused', contactIds: ['1', '2'], successCount: 1 },
      { id: 'c', status: 'completed', contactIds: ['1'] },
    ])
    expect(rows.map((r) => [r.campaign.id, r.done, r.total, r.percent])).toEqual([['a', 2, 4, 50], ['b', 1, 2, 50]])
  })

  it('knows when a time-based reply is in effect, including overnight ranges', () => {
    const night = { enabled: true, startTime: '21:00', endTime: '09:00', daysOfWeek: [1] } // Monday nights
    expect(isReplyActiveNow(night, at('2026-12-14T22:00:00'))).toBe(true) // Monday 22:00
    expect(isReplyActiveNow(night, at('2026-12-15T08:00:00'))).toBe(true) // Tuesday 08:00, Monday's night
    expect(isReplyActiveNow(night, at('2026-12-15T22:00:00'))).toBe(false) // Tuesday night
    const lunch = { enabled: true, startTime: '12:00', endTime: '13:00', daysOfWeek: [] }
    expect(isReplyActiveNow(lunch, at('2026-12-15T12:30:00'))).toBe(true)
    expect(isReplyActiveNow({ ...lunch, enabled: false }, at('2026-12-15T12:30:00'))).toBe(false)
    expect(enabledReplies([{ ...lunch, id: 'x', startTime: '06:00', endTime: '07:00' }, { ...lunch, id: 'y' }], at('2026-12-15T12:30:00'))
      .map((r) => [r.reply.id, r.activeNow])).toEqual([['y', true], ['x', false]])
  })
})
