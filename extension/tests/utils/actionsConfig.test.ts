import { describe, it, expect } from 'vitest'

// ---------------------------------------------------------------------------
// Mock data matching the structure in actionsConfig.js
// ---------------------------------------------------------------------------
const DEFAULT_ACTIONS = [
  { name: 'send_message', action: 'send_message', checked: 1, icon: 'message' },
  { name: 'send_template', action: 'send_template', checked: 1, icon: 'template' },
  { name: 'add_tag', action: 'add_tag', checked: 0, icon: 'tag' },
  { name: 'add_note', action: 'add_note', checked: 0, icon: 'note' },
  { name: 'schedule_message', action: 'schedule_message', checked: 1, icon: 'clock' },
]

// ---------------------------------------------------------------------------
// Inline replicas of the pure functions from ActionsConfig
// ---------------------------------------------------------------------------
function getDefaultCheckedActions(actions: typeof DEFAULT_ACTIONS) {
  return actions
    .filter(action => action.checked === 1)
    .map(({ name, action = '' }) => ({
      name,
      action,
      checked: 1,
    }))
}

function getIconNameByName(
  actions: typeof DEFAULT_ACTIONS,
  name: string,
  iconName?: string,
) {
  const action = actions.find(a => a.name === name)
  const resolved = iconName || action?.icon || 'Settings'
  return resolved
}

// ---------------------------------------------------------------------------
// getDefaultCheckedActions
// ---------------------------------------------------------------------------
describe('ActionsConfig - getDefaultCheckedActions', () => {
  it('returns only actions where checked === 1', () => {
    const result = getDefaultCheckedActions(DEFAULT_ACTIONS)
    expect(result).toHaveLength(3)
    expect(result.every(a => a.checked === 1)).toBe(true)
  })

  it('includes correct names for checked actions', () => {
    const result = getDefaultCheckedActions(DEFAULT_ACTIONS)
    const names = result.map(a => a.name)
    expect(names).toEqual(['send_message', 'send_template', 'schedule_message'])
  })

  it('preserves action field for checked items', () => {
    const result = getDefaultCheckedActions(DEFAULT_ACTIONS)
    expect(result[0].action).toBe('send_message')
    expect(result[1].action).toBe('send_template')
    expect(result[2].action).toBe('schedule_message')
  })

  it('sets checked to 1 (numeric) in output', () => {
    const result = getDefaultCheckedActions(DEFAULT_ACTIONS)
    result.forEach(item => {
      expect(item.checked).toBe(1)
    })
  })

  it('does not include icon in the result', () => {
    const result = getDefaultCheckedActions(DEFAULT_ACTIONS)
    result.forEach(item => {
      expect((item as any).icon).toBeUndefined()
    })
  })

  it('does not include extra properties in the result', () => {
    const actionsWithExtras = [
      { name: 'a', action: 'a', checked: 1, icon: 'x', label: 'test', description: 'desc' },
    ]
    const result = getDefaultCheckedActions(actionsWithExtras)
    expect(result).toHaveLength(1)
    expect((result[0] as any).icon).toBeUndefined()
    expect((result[0] as any).label).toBeUndefined()
    expect((result[0] as any).description).toBeUndefined()
  })

  // -- Edge case: empty array --
  it('returns empty array when actions is empty', () => {
    const result = getDefaultCheckedActions([])
    expect(result).toEqual([])
  })

  // -- Edge case: all actions checked --
  it('returns all actions when every action is checked', () => {
    const allChecked = DEFAULT_ACTIONS.map(a => ({ ...a, checked: 1 }))
    const result = getDefaultCheckedActions(allChecked)
    expect(result).toHaveLength(allChecked.length)
  })

  // -- Edge case: no actions checked --
  it('returns empty array when no actions are checked', () => {
    const noneChecked = DEFAULT_ACTIONS.map(a => ({ ...a, checked: 0 }))
    const result = getDefaultCheckedActions(noneChecked)
    expect(result).toEqual([])
  })

  // -- Edge case: single action checked --
  it('returns single item when only one action is checked', () => {
    const single = [
      { name: 'only_one', action: 'only_one', checked: 1, icon: 'star' },
      { name: 'two', action: 'two', checked: 0, icon: 'moon' },
    ]
    const result = getDefaultCheckedActions(single)
    expect(result).toHaveLength(1)
    expect(result[0].name).toBe('only_one')
  })

  // -- Edge case: checked value is truthy but not exactly 1 --
  it('excludes actions where checked is truthy but not exactly 1', () => {
    const actions = [
      { name: 'a', action: 'a', checked: true as any, icon: 'x' },
      { name: 'b', action: 'b', checked: 1, icon: 'y' },
    ]
    const result = getDefaultCheckedActions(actions)
    expect(result).toHaveLength(1)
    expect(result[0].name).toBe('b')
  })

  // -- Edge case: missing action field defaults to empty string --
  it('defaults action field to empty string when missing', () => {
    const actions = [
      { name: 'no_action', checked: 1, icon: 'x' } as any,
    ]
    const result = getDefaultCheckedActions(actions)
    expect(result[0].action).toBe('')
  })

  // -- Edge case: action field is explicitly empty string --
  it('preserves explicit empty string action', () => {
    const actions = [
      { name: 'empty', action: '', checked: 1, icon: 'x' },
    ]
    const result = getDefaultCheckedActions(actions)
    expect(result[0].action).toBe('')
  })

  // -- Order preservation --
  it('preserves the original order of checked actions', () => {
    const result = getDefaultCheckedActions(DEFAULT_ACTIONS)
    expect(result[0].name).toBe('send_message')
    expect(result[1].name).toBe('send_template')
    expect(result[2].name).toBe('schedule_message')
  })

  // -- Does not mutate original array --
  it('does not mutate the original actions array', () => {
    const original = DEFAULT_ACTIONS.map(a => ({ ...a }))
    getDefaultCheckedActions(original)
    expect(original).toEqual(DEFAULT_ACTIONS)
  })
})

// ---------------------------------------------------------------------------
// getIconNameByName
// ---------------------------------------------------------------------------
describe('ActionsConfig - getIconNameByName', () => {
  // -- Basic lookups --
  it('returns icon from matching action by name', () => {
    expect(getIconNameByName(DEFAULT_ACTIONS, 'send_message')).toBe('message')
  })

  it('returns icon for send_template', () => {
    expect(getIconNameByName(DEFAULT_ACTIONS, 'send_template')).toBe('template')
  })

  it('returns icon for add_tag', () => {
    expect(getIconNameByName(DEFAULT_ACTIONS, 'add_tag')).toBe('tag')
  })

  it('returns icon for add_note', () => {
    expect(getIconNameByName(DEFAULT_ACTIONS, 'add_note')).toBe('note')
  })

  it('returns icon for schedule_message', () => {
    expect(getIconNameByName(DEFAULT_ACTIONS, 'schedule_message')).toBe('clock')
  })

  // -- Fallback to iconName parameter --
  it('returns provided iconName when action is not found', () => {
    expect(getIconNameByName(DEFAULT_ACTIONS, 'nonexistent', 'fallback_icon')).toBe('fallback_icon')
  })

  it('prefers iconName parameter over action icon when both exist', () => {
    expect(getIconNameByName(DEFAULT_ACTIONS, 'send_message', 'override')).toBe('override')
  })

  // -- Fallback to Settings when nothing matches --
  it('returns Settings when name not found and no iconName provided', () => {
    expect(getIconNameByName(DEFAULT_ACTIONS, 'nonexistent')).toBe('Settings')
  })

  it('returns Settings when name is empty string', () => {
    expect(getIconNameByName(DEFAULT_ACTIONS, '')).toBe('Settings')
  })

  // -- iconName parameter is empty or falsy --
  it('falls back to action icon when iconName is empty string', () => {
    expect(getIconNameByName(DEFAULT_ACTIONS, 'send_message', '')).toBe('message')
  })

  it('returns action icon when iconName is undefined', () => {
    expect(getIconNameByName(DEFAULT_ACTIONS, 'send_message', undefined)).toBe('message')
  })

  it('returns Settings when name not found and iconName is empty string', () => {
    expect(getIconNameByName(DEFAULT_ACTIONS, 'nonexistent', '')).toBe('Settings')
  })

  // -- Case sensitivity --
  it('does not match names with different casing', () => {
    expect(getIconNameByName(DEFAULT_ACTIONS, 'Send_Message')).toBe('Settings')
  })

  it('does not match partial names', () => {
    expect(getIconNameByName(DEFAULT_ACTIONS, 'send')).toBe('Settings')
  })

  // -- Works with checked and unchecked actions --
  it('returns icon for unchecked action (checked: 0)', () => {
    expect(getIconNameByName(DEFAULT_ACTIONS, 'add_tag')).toBe('tag')
  })

  it('returns icon for checked action (checked: 1)', () => {
    expect(getIconNameByName(DEFAULT_ACTIONS, 'schedule_message')).toBe('clock')
  })

  // -- Edge case: empty actions array --
  it('returns Settings when actions array is empty', () => {
    expect(getIconNameByName([], 'any_name')).toBe('Settings')
  })

  it('returns provided iconName when actions array is empty', () => {
    expect(getIconNameByName([], 'any_name', 'my_icon')).toBe('my_icon')
  })

  // -- Edge case: actions with duplicate names (first match wins) --
  it('returns icon from first matching action when duplicates exist', () => {
    const duplicates = [
      { name: 'dup', action: 'dup', checked: 1, icon: 'first' },
      { name: 'dup', action: 'dup', checked: 0, icon: 'second' },
    ]
    expect(getIconNameByName(duplicates, 'dup')).toBe('first')
  })

  // -- Edge case: action with missing icon field --
  it('returns Settings when matching action has no icon property', () => {
    const actions = [
      { name: 'no_icon', action: 'no_icon', checked: 1 } as any,
    ]
    expect(getIconNameByName(actions, 'no_icon')).toBe('Settings')
  })

  it('returns provided iconName when matching action has no icon', () => {
    const actions = [
      { name: 'no_icon', action: 'no_icon', checked: 1 } as any,
    ]
    expect(getIconNameByName(actions, 'no_icon', 'provided')).toBe('provided')
  })
})
