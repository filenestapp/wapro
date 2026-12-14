import { describe, expect, it } from 'vitest'
import { translations } from '../../src/i18n/translations'
import { SYNC_MODULES } from '../../src/services/syncTimeManager'

describe('sync module translations', () => {
  it('has English and Chinese labels for every sync module', () => {
    for (const module of SYNC_MODULES) {
      const translationKey = `syncModule${module.key.charAt(0).toUpperCase()}${module.key.slice(1)}`

      expect(translations.en[translationKey], `${translationKey} missing in en`).toBeTruthy()
      expect(translations.zh[translationKey], `${translationKey} missing in zh`).toBeTruthy()
    }
  })
})
