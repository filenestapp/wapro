import assert from 'node:assert/strict';
import { URL_CONVENTIONS } from './lib/contract.mjs';

const DEFAULT_WEBSITE_URL = 'http://localhost:3000';
const DEFAULT_ADMIN_PORTAL_URL = 'http://localhost:5173';
const DISALLOWED_BRAND_REGEX = /\bWA\s*Plus\b|WA\+/i;

function printHelp() {
  console.log(`WAPro Website & Admin Portal Playwright Smoke Suite

Usage:
  node smoke.playwright.mjs [options]

Options:
  --dry-run   Validate URL targets and smoke check configuration without launching a browser
  --help, -h  Show this help message

Environment Variables:
  WEBSITE_URL       Base URL for website/ (default when running: ${DEFAULT_WEBSITE_URL})
  ADMIN_PORTAL_URL  Base URL for admin-portal/ (default when running: ${DEFAULT_ADMIN_PORTAL_URL})
  HEADLESS          Set to "false" to view browser window (default: true)

Checks Covered:
  1. Website (${URL_CONVENTIONS.pricingPath}): Monthly/Yearly billing toggle & Pro/Business /register?plan=... CTAs
  2. Admin Portal (${URL_CONVENTIONS.registerPath}?plan=pro&interval=month): Sign-up form with the plan preselected
  3. Admin Portal (${URL_CONVENTIONS.loginPath}): Login form & link to /register
  4. Admin Portal (${URL_CONVENTIONS.billingPath}): Billing route render / unauthenticated redirect without page errors
`);
}

function resolveTargets() {
  const websiteUrl = (process.env.WEBSITE_URL || DEFAULT_WEBSITE_URL).replace(/\/+$/, '');
  const adminPortalUrl = (process.env.ADMIN_PORTAL_URL || DEFAULT_ADMIN_PORTAL_URL).replace(/\/+$/, '');
  return { websiteUrl, adminPortalUrl };
}

async function assertNoDisallowedBranding(page, label) {
  const bodyText = await page.locator('body').innerText();
  assert.equal(
    DISALLOWED_BRAND_REGEX.test(bodyText),
    false,
    `${label}: found disallowed legacy branding in visible page text`
  );
}

async function checkWebsitePricingFunnel(page, websiteUrl) {
  const pricingUrl = `${websiteUrl}${URL_CONVENTIONS.pricingPath}`;
  console.log(`[smoke] Checking website pricing funnel: ${pricingUrl}`);
  await page.goto(pricingUrl, { waitUntil: 'networkidle' });
  await assertNoDisallowedBranding(page, 'website /en/pricing');

  // Verify Monthly default prices and /register?plan=...&interval=month CTAs
  await page.getByText('$19', { exact: true }).waitFor();
  await page.getByText('$49', { exact: true }).waitFor();

  const proCta = page.locator('a[href*="/register?plan=pro"]').first();
  const bizCta = page.locator('a[href*="/register?plan=business"]').first();
  await proCta.waitFor();
  await bizCta.waitFor();

  const proMonthlyHref = await proCta.getAttribute('href');
  const bizMonthlyHref = await bizCta.getAttribute('href');
  assert.ok(proMonthlyHref?.includes('plan=pro&interval=month'), `Expected monthly Pro CTA, got ${proMonthlyHref}`);
  assert.ok(bizMonthlyHref?.includes('plan=business&interval=month'), `Expected monthly Business CTA, got ${bizMonthlyHref}`);

  // Toggle to Yearly and verify prices + CTA query parameter update
  const yearlyBtn = page.getByRole('button', { name: /Yearly/i });
  await yearlyBtn.click();
  assert.equal(await yearlyBtn.getAttribute('aria-pressed'), 'true');
  await page.getByText('$182', { exact: true }).waitFor();
  await page.getByText('$470', { exact: true }).waitFor();

  const proYearlyHref = await proCta.getAttribute('href');
  const bizYearlyHref = await bizCta.getAttribute('href');
  assert.ok(proYearlyHref?.includes('plan=pro&interval=year'), `Expected yearly Pro CTA, got ${proYearlyHref}`);
  assert.ok(bizYearlyHref?.includes('plan=business&interval=year'), `Expected yearly Business CTA, got ${bizYearlyHref}`);

  console.log('[smoke] PASS website /en/pricing Monthly/Yearly toggle and CTA links');
}

async function checkAdminPortalRoutes(page, adminPortalUrl) {
  // 1. /register?plan=pro&interval=month
  const registerUrl = `${adminPortalUrl}${URL_CONVENTIONS.registerPath}?plan=pro&interval=month`;
  console.log(`[smoke] Checking admin-portal register: ${registerUrl}`);
  await page.goto(registerUrl, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'Create your WA Pro account' }).waitFor();
  await page.getByRole('radio', { name: /^Pro/ }).and(page.locator(':checked')).waitFor();
  await assertNoDisallowedBranding(page, 'admin-portal /register');

  // 2. /login
  const loginUrl = `${adminPortalUrl}${URL_CONVENTIONS.loginPath}`;
  console.log(`[smoke] Checking admin-portal login: ${loginUrl}`);
  await page.goto(loginUrl, { waitUntil: 'networkidle' });
  await page.locator('input#login_username, input[id*="username"]').first().waitFor();
  await page.locator('input#login_password, input[type="password"]').first().waitFor();
  await page.locator('a[href="/register"]').waitFor();
  await assertNoDisallowedBranding(page, 'admin-portal /login');

  // 3. /billing (unauthenticated redirects to /login; authenticated renders billing view)
  const billingUrl = `${adminPortalUrl}${URL_CONVENTIONS.billingPath}`;
  console.log(`[smoke] Checking admin-portal billing: ${billingUrl}`);
  await page.goto(billingUrl, { waitUntil: 'networkidle' });
  const currentUrl = page.url();
  assert.ok(
    currentUrl.includes('/billing') || currentUrl.includes('/login'),
    `Expected /billing to render or redirect to /login, landed on ${currentUrl}`
  );
  await assertNoDisallowedBranding(page, 'admin-portal /billing');

  console.log('[smoke] PASS admin-portal /register, /login, /billing routes');
}

async function runSmoke() {
  const { websiteUrl, adminPortalUrl } = resolveTargets();

  let chromium;
  try {
    const pw = await import('playwright');
    chromium = pw.chromium;
  } catch (err) {
    console.error('[smoke] Playwright is not installed. Run `npm install --no-save playwright && npx playwright install chromium` first.');
    console.error(err?.message || err);
    process.exit(1);
  }

  const browser = await chromium.launch({ headless: process.env.HEADLESS !== 'false' });
  const page = await browser.newPage();
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  try {
    await checkWebsitePricingFunnel(page, websiteUrl);
    await checkAdminPortalRoutes(page, adminPortalUrl);
    assert.equal(pageErrors.length, 0, `Uncaught page errors observed: ${pageErrors.join('; ')}`);
  } finally {
    await browser.close();
  }
}

const args = new Set(process.argv.slice(2));
if (args.has('--help') || args.has('-h')) {
  printHelp();
  process.exit(0);
}

if (args.has('--dry-run')) {
  const { websiteUrl, adminPortalUrl } = resolveTargets();
  console.log(`[dry-run] Smoke targets resolved: WEBSITE_URL=${websiteUrl}, ADMIN_PORTAL_URL=${adminPortalUrl}`);
  console.log('[dry-run] Routes: /en/pricing, /register?plan=pro&interval=month, /login, /billing');
  process.exit(0);
}

runSmoke().catch((err) => {
  console.error('[smoke] FAIL:', err?.stack || err);
  process.exit(1);
});
