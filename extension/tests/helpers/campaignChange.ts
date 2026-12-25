import type { DbCampaign } from '../../src/types/whatsapp'
import type { CampaignChange } from '../../src/services/dataProviders/types'

/** `campaignService.change` for tests that keep a campaign in a variable. */
export const changeWith = (
  read: (id: string) => DbCampaign | null,
  write: (id: string, patch: Partial<DbCampaign>) => Promise<DbCampaign | null>,
) => async (id: string, change: CampaignChange) => {
  const campaign = structuredClone(read(id))
  const patch = campaign && change(campaign)
  return patch ? write(id, patch) : structuredClone(read(id))
}
