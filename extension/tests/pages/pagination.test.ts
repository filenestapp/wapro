import { describe, it, expect } from 'vitest'

const calcTotalPages = (itemsLength: number, itemsPerPage: number) => Math.ceil(itemsLength / itemsPerPage)

const calcStartItem = (currentPage: number, itemsPerPage: number, itemsLength: number) =>
  itemsLength === 0 ? 0 : (currentPage - 1) * itemsPerPage + 1

const calcEndItem = (currentPage: number, itemsPerPage: number, itemsLength: number) =>
  Math.min(currentPage * itemsPerPage, itemsLength)

const calcPaginatedItems = <T>(items: T[], currentPage: number, itemsPerPage: number) => {
  const startIndex = (currentPage - 1) * itemsPerPage
  const endIndex = startIndex + itemsPerPage
  return items.slice(startIndex, endIndex)
}

const calcTotalPagesMedia = (itemsLength: number, pageSize: number) => Math.max(1, Math.ceil(itemsLength / pageSize))

describe('pagination - calcTotalPages', () => {
  it('returns 0 for empty items', () => {
    expect(calcTotalPages(0, 10)).toBe(0)
  })

  it('returns 1 for items less than pageSize', () => {
    expect(calcTotalPages(5, 10)).toBe(1)
  })

  it('returns 1 for items equal to pageSize', () => {
    expect(calcTotalPages(10, 10)).toBe(1)
  })

  it('returns 2 for items more than pageSize', () => {
    expect(calcTotalPages(11, 10)).toBe(2)
  })

  it('returns correct pages for large items', () => {
    expect(calcTotalPages(100, 10)).toBe(10)
  })

  it('rounds up for partial pages', () => {
    expect(calcTotalPages(21, 10)).toBe(3)
  })
})

describe('pagination - calcStartItem', () => {
  it('returns 0 for empty items', () => {
    expect(calcStartItem(1, 10, 0)).toBe(0)
  })

  it('returns 1 for page 1', () => {
    expect(calcStartItem(1, 10, 25)).toBe(1)
  })

  it('returns correct offset for page 2', () => {
    expect(calcStartItem(2, 10, 25)).toBe(11)
  })

  it('returns correct offset for page 3', () => {
    expect(calcStartItem(3, 10, 25)).toBe(21)
  })

  it('works with custom page size', () => {
    expect(calcStartItem(3, 5, 20)).toBe(11)
  })
})

describe('pagination - calcEndItem', () => {
  it('returns 0 for empty items', () => {
    expect(calcEndItem(1, 10, 0)).toBe(0)
  })

  it('returns items length when less than page size', () => {
    expect(calcEndItem(1, 10, 5)).toBe(5)
  })

  it('returns page size for full page', () => {
    expect(calcEndItem(1, 10, 25)).toBe(10)
  })

  it('returns remaining items for last page', () => {
    expect(calcEndItem(3, 10, 25)).toBe(25)
  })

  it('returns correct end for middle page', () => {
    expect(calcEndItem(2, 10, 25)).toBe(20)
  })
})

describe('pagination - calcPaginatedItems', () => {
  const items = Array.from({ length: 25 }, (_, i) => i + 1)

  it('returns first page items', () => {
    expect(calcPaginatedItems(items, 1, 10)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
  })

  it('returns middle page items', () => {
    expect(calcPaginatedItems(items, 2, 10)).toEqual([11, 12, 13, 14, 15, 16, 17, 18, 19, 20])
  })

  it('returns last page with remaining items', () => {
    expect(calcPaginatedItems(items, 3, 10)).toEqual([21, 22, 23, 24, 25])
  })

  it('returns empty array for page beyond total', () => {
    expect(calcPaginatedItems(items, 4, 10)).toEqual([])
  })

  it('returns all items if page size equals length', () => {
    expect(calcPaginatedItems(items, 1, 25)).toEqual(items)
  })

  it('returns empty array for empty items', () => {
    expect(calcPaginatedItems([], 1, 10)).toEqual([])
  })
})

describe('pagination - calcTotalPagesMedia', () => {
  it('returns 1 for empty items (minimum 1 page)', () => {
    expect(calcTotalPagesMedia(0, 12)).toBe(1)
  })

  it('returns 1 for partial page', () => {
    expect(calcTotalPagesMedia(5, 12)).toBe(1)
  })

  it('returns 2 for 13 items with 12 per page', () => {
    expect(calcTotalPagesMedia(13, 12)).toBe(2)
  })
})
