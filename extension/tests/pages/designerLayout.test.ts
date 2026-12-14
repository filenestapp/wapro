import { describe, it, expect } from 'vitest'

const getDesignerGridClassName = (paletteCollapsed: boolean) => (
  paletteCollapsed
    ? 'hidden md:grid md:grid-cols-[72px_minmax(0,1fr)] gap-4'
    : 'hidden md:grid md:grid-cols-[240px_minmax(0,1fr)] gap-4'
)

const shouldShowNodePropertyPopover = ({ selectedNode, isDesktop }: { selectedNode: any; isDesktop: boolean }) => (
  Boolean(selectedNode && isDesktop)
)

describe('getDesignerGridClassName', () => {
  it('uses 240px when palette is expanded', () => {
    expect(getDesignerGridClassName(false)).toContain('240px_minmax(0,1fr)')
  })

  it('uses 72px when palette is collapsed', () => {
    expect(getDesignerGridClassName(true)).toContain('72px_minmax(0,1fr)')
  })

  it('always includes grid class', () => {
    expect(getDesignerGridClassName(false)).toContain('md:grid')
    expect(getDesignerGridClassName(true)).toContain('md:grid')
  })

  it('always includes gap-4', () => {
    expect(getDesignerGridClassName(false)).toContain('gap-4')
    expect(getDesignerGridClassName(true)).toContain('gap-4')
  })
})

describe('shouldShowNodePropertyPopover', () => {
  it('shows when node selected on desktop', () => {
    expect(shouldShowNodePropertyPopover({ selectedNode: { id: 'node-1' }, isDesktop: true })).toBe(true)
  })

  it('hides when no node selected on desktop', () => {
    expect(shouldShowNodePropertyPopover({ selectedNode: null, isDesktop: true })).toBe(false)
  })

  it('hides when node selected on mobile', () => {
    expect(shouldShowNodePropertyPopover({ selectedNode: { id: 'node-1' }, isDesktop: false })).toBe(false)
  })

  it('hides when no node on mobile', () => {
    expect(shouldShowNodePropertyPopover({ selectedNode: null, isDesktop: false })).toBe(false)
  })

  it('hides for undefined node', () => {
    expect(shouldShowNodePropertyPopover({ selectedNode: undefined, isDesktop: true } as any)).toBe(false)
  })
})
