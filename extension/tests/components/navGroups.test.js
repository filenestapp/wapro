import { describe, expect, it } from 'vitest'
import { ALL_NAV_GROUPS, NAV_GROUPS, findGroupForPage, pickGroupPage } from '../../src/components/navGroups'

const ALL_PAGES = [
  'dashboard', 'contacts', 'bulk-message', 'stats-history', 'message-stats',
  'message-templates', 'message-forwarding', 'settings', 'knowledge-base',
  'todolist', 'workflow', 'credentials', 'ai-analysis', 'media-library',
  'call-logs', 'plugins', 'auto-reply', 'groups',
]

describe('panel navigation groups', () => {
  it('has six places on every plan', () => {
    expect(NAV_GROUPS.map((g) => g.id)).toEqual(['today', 'contacts', 'bulk', 'library', 'automation', 'reports'])
  })

  it('reaches every existing page exactly once', () => {
    const pages = ALL_NAV_GROUPS.flatMap((g) => g.pages.map((p) => p.id))
    expect([...pages].sort()).toEqual([...ALL_PAGES].sort())
  })

  it('finds the group of a page', () => {
    expect(findGroupForPage('call-logs')?.id).toBe('contacts')
    expect(findGroupForPage('credentials')?.id).toBe('workspace')
    expect(findGroupForPage('plugins')?.id).toBe('workspace')
    expect(findGroupForPage('settings')?.pages).toHaveLength(1)
    expect(findGroupForPage('nope')).toBeNull()
  })

  it('reopens the last tab, skipping pages without permission', () => {
    const library = findGroupForPage('media-library')
    expect(pickGroupPage(library, {}, 'media-library')).toBe('media-library')
    expect(pickGroupPage(library, {}, undefined)).toBe('knowledge-base')
    expect(pickGroupPage(library, { 'knowledge-base': false }, undefined)).toBe('message-templates')
    expect(pickGroupPage(library, { 'media-library': false }, 'media-library')).toBe('knowledge-base')
    expect(
      pickGroupPage(library, { 'knowledge-base': false, 'message-templates': false, 'media-library': false }, undefined),
    ).toBeNull()
  })

  it('gives the automation rules the permission of the reply library', () => {
    const automation = findGroupForPage('auto-reply')
    expect(automation?.id).toBe('automation')
    expect(pickGroupPage(automation, {}, undefined)).toBe('auto-reply')
    expect(pickGroupPage(automation, { 'knowledge-base': false }, undefined)).toBe('workflow')
  })
})
