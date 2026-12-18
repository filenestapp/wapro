// Form normalizer: trims an email before validation and submission.
export const trimEmail = (value?: string) => (value ?? '').trim();
