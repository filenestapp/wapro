import React from 'react'
import '@testing-library/jest-dom/vitest'
import { afterEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { TranslationProvider } from '../../../src/hooks/useTranslation'
import { useCsvOperations } from '../../../src/pages/BulkMessage/hooks/useCsvOperations'
import CsvModals from '../../../src/pages/BulkMessage/components/CsvModals'
import AuthModal from '../../../src/components/billing/AuthModal'
import { admitGuestDispatch } from '../../../src/services/guestBulkGate'
import { authService } from '../../../src/services/authService'
import { campaignService } from '../../../src/services/campaignService'

afterEach(() => { vi.restoreAllMocks(); localStorage.clear() })

it('returns to the same CSV preview after Escape closes the real sign-in dialog', async () => {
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
        onConfirm={() => csv.confirmCsvSend(recipientCount => admitGuestDispatch({ isAuthenticated: false, recipientCount }))} />
      <AuthModal />
    </>
  }

  render(<TranslationProvider><Picker /></TranslationProvider>)
  const file = new File(['phone,message\n' + Array.from({ length: 11 }, (_, i) => `120255501${10 + i},test-${i}`).join('\n')], 'example.csv')
  fireEvent.change(await screen.findByLabelText('Import'), { target: { files: [file] } })
  fireEvent.click(await screen.findByRole('button', { name: 'Send Message' }))
  expect(await screen.findByText(/at most 10 recipients/)).toBeInTheDocument()
  expect(screen.queryByText('Confirm CSV Send')).not.toBeInTheDocument()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(await screen.findByText('Confirm CSV Send')).toBeInTheDocument()
  expect(screen.getByText('12025550110')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  await waitFor(() => expect(screen.queryByText('Confirm CSV Send')).not.toBeInTheDocument())
  expect(create).not.toHaveBeenCalled()
  expect(deliver).not.toHaveBeenCalled()
})
