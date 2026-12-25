import { setOpenNumber } from '../../../src/services/auth/sessionStore'
import React from 'react'
import '@testing-library/jest-dom/vitest'
import { afterEach, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { TranslationProvider } from '../../../src/hooks/useTranslation'
import { useCsvOperations } from '../../../src/pages/BulkMessage/hooks/useCsvOperations'
import CsvModals from '../../../src/pages/BulkMessage/components/CsvModals'
import AuthModal from '../../../src/components/billing/AuthModal'
import { admitBulkDispatch } from '../../../src/services/guestBulkGate'
import { authService } from '../../../src/services/authService'
import whatsappService from '../../../src/services/whatsapp'
import { campaignService } from '../../../src/services/campaignService'

afterEach(() => { vi.restoreAllMocks(); localStorage.clear() })

it.each(['Escape', 'seat refusal'])('returns to the same CSV preview after %s closes sign-in', async reason => {
  const deliver = vi.fn()
  const create = vi.spyOn(campaignService, 'addCampaign').mockRejectedValue(new Error('Unexpected dispatch'))
  vi.spyOn(authService, 'isAuthenticated').mockReturnValue(false)
  vi.spyOn(authService, 'getState').mockReturnValue({ lastPermissions: { operations: { 'bulk-message:send': true } } })

  function Picker() {
    const csv = useCsvOperations([], [], new Set(), vi.fn(), vi.fn(), 'personal',
      vi.fn(), vi.fn(), vi.fn(), key => key, deliver, null, { messageContent: '{message}' })
    return <>
      <input type="file" aria-label="Import" onChange={csv.handleCsvUpload} />
      <CsvModals {...csv} onCancel={csv.cancelCsvSend}
        onConfirm={() => csv.confirmCsvSend(recipientCount => admitBulkDispatch({ tier: 'guest', recipientCount }))} />
      <AuthModal />
    </>
  }

  render(<TranslationProvider><Picker /></TranslationProvider>)
  const file = new File(['phone,message\n' + Array.from({ length: 11 }, (_, i) => `120255501${10 + i},test-${i}`).join('\n')], 'example.csv')
  fireEvent.change(await screen.findByLabelText('Import'), { target: { files: [file] } })
  fireEvent.click(await screen.findByRole('button', { name: 'Send Message' }))
  expect(await screen.findByText(/at most 10 recipients/)).toBeInTheDocument()
  expect(screen.queryByText('Confirm CSV Send')).not.toBeInTheDocument()
  if (reason === 'seat refusal') {
    act(() => setOpenNumber('seat@c.us'))
    vi.spyOn(authService, 'login').mockResolvedValue({})
    vi.spyOn(whatsappService, 'getCurrentUser').mockResolvedValue({ id: 'seat@c.us' })
    const bind = vi.spyOn(authService, 'bindWhatsApp').mockRejectedValue({ status: 402, code: 'SEAT_LIMIT_REACHED' })
    fireEvent.click(screen.getByText('Sign In'))
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'qa@example.invalid' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'synthetic-password' } })
    fireEvent.click(screen.getByRole('button', { name: 'Sign In & Connect WhatsApp' }))
    await waitFor(() => expect(bind).toHaveBeenCalledOnce())
  } else {
    fireEvent.keyDown(window, { key: 'Escape' })
  }
  expect(await screen.findByText('Confirm CSV Send')).toBeInTheDocument()
  expect(screen.getByText('12025550110')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  await waitFor(() => expect(screen.queryByText('Confirm CSV Send')).not.toBeInTheDocument())
  expect(create).not.toHaveBeenCalled()
  expect(deliver).not.toHaveBeenCalled()
})
