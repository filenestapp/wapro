import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ERROR_TOAST_MIN_DURATION_MS,
  showToast,
  toast
} from '../../content/utils/toastUtils'

function getToast(): HTMLElement | null {
  return document.querySelector('.wa-plus-toast')
}

describe('toastUtils', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    document.body.innerHTML = ''
  })

  afterEach(() => {
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  it('keeps error toasts visible for at least 10 seconds', () => {
    toast.error('Something went wrong')

    expect(getToast()).not.toBeNull()

    vi.advanceTimersByTime(ERROR_TOAST_MIN_DURATION_MS - 1)
    expect(getToast()).not.toBeNull()

    vi.advanceTimersByTime(1 + 300)
    expect(getToast()).toBeNull()
  })

  it('allows the user to close an error toast immediately', () => {
    toast.error('Something went wrong')

    const closeButton = document.querySelector('.wa-plus-toast-close') as HTMLElement
    expect(closeButton).not.toBeNull()

    closeButton.click()
    expect(getToast()).toBeNull()
  })

  it('does not add a close button to success toasts and keeps the default duration', () => {
    toast.success('Saved successfully')

    expect(document.querySelector('.wa-plus-toast-close')).toBeNull()

    vi.advanceTimersByTime(3000 - 1)
    expect(getToast()).not.toBeNull()

    vi.advanceTimersByTime(1 + 300)
    expect(getToast()).toBeNull()
  })

  it('respects a longer explicit error duration', () => {
    showToast('Slow error', { type: 'error', duration: 15_000 })

    vi.advanceTimersByTime(10_000)
    expect(getToast()).not.toBeNull()

    vi.advanceTimersByTime(5_000 + 300)
    expect(getToast()).toBeNull()
  })

  it('stays while the pointer is on it, and leaves some time after that', () => {
    toast.error('A long list')
    getToast()!.dispatchEvent(new Event('mouseenter'))
    vi.advanceTimersByTime(60_000)
    expect(getToast()).not.toBeNull()
    getToast()!.dispatchEvent(new Event('mouseleave'))
    vi.advanceTimersByTime(ERROR_TOAST_MIN_DURATION_MS - 1)
    expect(getToast()).not.toBeNull()
    vi.advanceTimersByTime(1 + 300)
    expect(getToast()).toBeNull()
  })
})
