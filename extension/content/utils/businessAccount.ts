interface BusinessProfileApi {
  isBusiness?: () =>
    | boolean
    | undefined
    | Promise<boolean | undefined>;
}

interface BusinessAccountWPP {
  profile?: BusinessProfileApi;
}

interface BusinessContact {
  isBusiness?: unknown;
}

/**
 * Resolve the current account type from the profile API.
 * The contact field is retained only as a compatibility fallback.
 */
export async function resolveCurrentAccountBusinessStatus(
  wpp: BusinessAccountWPP | null | undefined,
  contact: BusinessContact | null | undefined
): Promise<boolean> {
  if (typeof wpp?.profile?.isBusiness === 'function') {
    const profileStatus = await wpp.profile.isBusiness();
    if (typeof profileStatus === 'boolean') {
      return profileStatus;
    }
  }

  return contact?.isBusiness === true;
}
