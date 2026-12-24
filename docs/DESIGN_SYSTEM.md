# WAPro Unified Cross-App Design System

> **Scope**: Canonical visual language, token contract, typography, radii, component interaction patterns, and commercial error UX across all five WAPro surfaces:
> - `website/` (Marketing & Pricing Funnel — **Persuade** mode)
> - `extension/` (Chrome Extension & Electron Side Panel — **Operate** mode)
> - `wapro-app/` (Mobile/Web Remote WhatsApp Companion — **Operate** mode)
> - `admin-portal/` (SaaS Tenant & Operator Console — **Operate** mode)
> - `desktop/` (Electron Desktop Shell — **Operate** shell)
>
> **Companion Contracts**: Every contributor MUST read [`docs/COMMERCIAL_CONTRACT.md`](./COMMERCIAL_CONTRACT.md) (API, auth, billing, error codes) and [`docs/EXTENSION_DESIGN_SPEC.md`](./EXTENSION_DESIGN_SPEC.md) (WhatsApp Web left-rail injection & panel rules) alongside this document.

---

## 1. Brand Color Tokens & Semantic Iron Rule

**Grape Purple (`#5B3BEA`) is the sole primary brand color of WAPro.**
Legacy WhatsApp green (`#25D366`, `#128C7E`, `#075E54`), Ant Design blue (`#2563EB`), and ad-hoc workspace orange (`#EA580C`) MUST NOT be used as primary brand colors, active tabs, primary CTA buttons, or brand accents.

### 1.1 Core Palette

| Role | Token | Light Value | Dark Value | Usage |
| --- | --- | --- | --- | --- |
| **Brand Primary** | `--wapro-primary` | `#5B3BEA` | `#7C63F7` | Primary buttons, active nav, focus rings, brand badges |
| **Brand Hover** | `--wapro-primary-hover` | `#4A2BC9` | `#8E78FA` | Button/link hover state |
| **Brand Active** | `--wapro-primary-active` | `#3C20B0` | `#6B52E8` | Pressed/active control state |
| **Brand Soft Tint** | `--wapro-primary-soft` | `#F3F0FF` | `rgba(124, 99, 247, 0.16)` | Selected row, pill badge fill, sidebar active tint |
| **Brand Text Accent** | `--wapro-primary-text` | `#5B3BEA` | `#B9A8FF` | Text links, highlighted values on dark backgrounds |
| **Canvas Background** | `--wapro-bg-canvas` | `#FAF9FF` | `#111827` | Page/viewport background |
| **Surface / Card** | `--wapro-bg-surface` | `#FFFFFF` | `#1F2937` | Cards, panels, modals, drawers, table containers |
| **Elevated / Subtle** | `--wapro-bg-subtle` | `#F5F3FC` | `#273244` | Table headers, secondary panels, code chips |
| **Border** | `--wapro-border` | `#E8E6F2` | `#374151` | Card dividers, input borders, table hairlines |
| **Ink Primary** | `--wapro-ink-primary` | `#16132B` | `#F9FAFB` | Headings, primary body copy, active values |
| **Ink Secondary** | `--wapro-ink-secondary` | `#46435C` | `#D1D5DB` | Subheadings, form labels, secondary descriptions |
| **Ink Muted** | `--wapro-ink-muted` | `#6B6882` | `#9CA3AF` | Captions, placeholders, timestamps, metadata |

### 1.2 Semantic Color Iron Rule

| Semantics | Light Foreground | Light Soft Fill | Dark Foreground | Strict Rule |
| --- | --- | --- | --- | --- |
| **Success** | `#16A34A` / `#10B981` | `#ECFDF5` | `#34D399` | **ONLY** for delivery/sent checkmarks, paid invoices, online WhatsApp session status, or native WhatsApp message context. Never use as a WAPro brand accent. |
| **Warning / Trial** | `#D97706` / `#B45309` | `#FEF3C7` | `#FBBF24` | 14-day Pro trial banner, nearing quota threshold (`>= 80%`), reconnecting alerts. |
| **Danger / Error** | `#DC2626` / `#B42318` | `#FEE2E2` | `#F87171` | Failed message delivery, destructive actions, 402/429 error alerts, expired sessions. |
| **Info** | `#5B3BEA` | `#F3F0FF` | `#B9A8FF` | Product tips, onboarding banners, non-critical informational callouts (uses Grape tint rather than default blue). |

### 1.3 Extension `--wa-green` Compatibility Note

In `extension/src/index.css`, Tailwind utility tokens named `wa-green` remain backed by `--wa-green: 91 59 234` (`#5B3BEA`) in light mode and `124 99 247` (`#7C63F7`) in dark mode so existing components stay clean. Any raw Tailwind `bg-blue-*`, `text-blue-*`, `border-blue-*`, or decorative `bg-green-*` classes in `extension/` sub-components MUST be migrated to `wa-green` / Grape tokens.

### 1.4 WA Pro brand mark

Use [the website BrandMark](../website/components/BrandMark.tsx) as the reference for the logo. Keep the existing WA Pro wordmark, capitalization and spacing wherever the lockup includes text. Functional chat and status icons remain separate.

- The square SVG uses a `0 0 40 40` viewBox. The grape bubble spans x=2–38, starts at y=4 and has a lower-left tail. Both ticks use 3.2-unit strokes with round caps and joins. Preserve the original paths, grape `#5B3BEA`, white `#FFFFFF` and mint `#BFF0D0` across themes.
- Keep the canvas transparent. Allow at least four viewBox units of clear space around the mark in UI layouts. Use a single mark with no extra colored tile, outline or shadow. Keep the original aspect ratio and inner margins even at 16 px.
- Mirror the paths in the companion app's BrandMark and the portal and extension SVGs. Regenerate the 16, 32, 48 and 128 px extension PNGs from the SVG with `node extension/assets/create-icons.js` and librsvg's `rsvg-convert`.
- Render desktop sizes individually from the same vector. Use a 1024 px PNG, ICO frames at 16, 32, 48, 64, 128 and 256 px, and ICNS at 16, 32, 128, 256 and 512 points in both 1× and 2×. AppX uses transparent 44, 50 and 150 px squares. Center the 150 px square on the 310 × 150 wide canvas with 80 px on each side.

---

## 2. Typography & Numeric Discipline

| Surface | Display / Heading Font | Body UI Font | Mono Font |
| --- | --- | --- | --- |
| **`website/` (Persuade)** | `'Bricolage Grotesque', 'Onest', sans-serif` | `'Onest', 'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif` | `'Fira Code', ui-monospace, monospace` |
| **`extension/`, `wapro-app/`, `admin-portal/` (Operate)** | Same as Body UI Font (`font-semibold` / `font-bold`) | `'Onest', 'Inter', 'PingFang SC', 'Microsoft YaHei', -apple-system, BlinkMacSystemFont, sans-serif` | `'Fira Code', 'JetBrains Mono', ui-monospace, monospace` |

- **Font Loading Discipline**: Never declare unbundled font names inline (e.g., removed `Poppins` / `Open Sans` overrides in `wapro-app/`). Never load more than two font families per app (e.g., `admin-portal/` reduced from 5 Google Fonts to `Onest` / `Inter` + `Fira Code`).
- **Tabular Numbers**: All KPI metrics, billing amounts, credit balances, storage quotas, timestamps, and countdown timers MUST apply `font-variant-numeric: tabular-nums`.
- **Mono Usage**: Tenant IDs, Stripe IDs, masked session tokens, API keys, webhook endpoints, and copyable slugs render in monospace.

---

## 3. Density Modes, Radii & Layout Rules

WAPro uses **one visual identity** across **two ergonomic density modes**:

| Attribute | **Persuade Mode** (`website/`) | **Operate Mode** (`extension/`, `wapro-app/`, `admin-portal/`) |
| --- | --- | --- |
| **Primary Goal** | Clarity, trust, pricing conversion | Dense scanning, fast workflows, low cognitive load |
| **Button / Input Radius** | `12px` to `9999px` (pill CTA) | `8px` (`0.5rem`) |
| **Card / Panel Radius** | `24px` (`1.5rem` – `1.75rem`) | `12px` – `16px` (`0.75rem` – `1rem`) |
| **Modal / Drawer Radius** | `24px` | `16px` – `20px` |
| **Ant Design `borderRadius`** | N/A | `8` (`borderRadiusLG: 12`, never `18`) |
| **Text Selection (`::selection`)** | `#E5DEFF` background, `#16132B` text | `#E5DEFF` background, `#16132B` text |

### 3.1 Responsive Breakpoint Expectations
- **`wapro-app/`**: Must never stretch a single-column mobile layout across `100vw` on desktop. Desktop viewports (`lg:` / `>= 1024px`) render a centered max-width container (`max-w-6xl mx-auto`) with a **Split-Pane Master-Detail** workspace (left chat list ~`340px`, right active conversation); mobile viewports (`< 1024px`) keep single-column navigation.
- **`admin-portal/`**: Responsive KPI grid matches active card count (4-column grid when showing 4 workspace KPI cards; no empty trailing column). Tables use horizontal scroll (`scroll={{ x: 'max-content' }}`), sticky headers, and pinned right `Actions` column on wide datasets.

---

## 4. Component & Interaction Contract

1. **Unified Iconography**: Use `lucide-react` consistently across React/Next surfaces (with Ant Design icons acceptable only inside AntD structural slots in `admin-portal/`). Eliminate mixed `react-icons`, ad-hoc SVGs, and raw Unicode emoji icons (e.g., `📌`, `🔒` used as UI chrome).
2. **Drawers vs. Modals**:
   - **Right Slide-Over Drawer (`<aside>` / AntD `<Drawer>`)**: Default pattern for inspecting or editing multi-field entities (Contacts, Auto-Replies, Workflows, Forwarding Rules, Tenant/Session/Webhook Details). Close on `Esc`.
   - **Centered Modal**: Reserved strictly for focused short flows: Authentication/OTP, Plan Upgrade (`UpgradeModal`), Image Lightbox preview (must support `Esc` close), and destructive confirmations.
3. **Loading, Empty & Error States**:
   - Never flash blank screens or mislabel network errors as `"No data"`.
   - Show structural **Skeleton** placeholders during initial fetch.
   - Use actionable **`EmptyState`** components (clear title, short explanation, primary CTA button or Reset Filters link).
   - Failed network requests or message sends MUST surface an explicit **Error / Retry** state (never keep failed messages stuck in `pending` with a green tick).
4. **Translation & Message Bubbles (`wapro-app/`)**:
   - Never repeat a multi-language `<select>` dropdown inside every individual message bubble. Place target language selection once in the conversation header/toolbar and render a lightweight one-click translate action on each bubble.
5. **Security & Privacy in UI**:
   - Never display raw full `sessionToken`, JWTs, or secret keys inside `<Tooltip>` or unmasked table cells (`admin-portal/SessionManagement.tsx` must mask tokens).

---

## 5. Commercial & Paywall UX Contract (`402` / `429`)

Aligned with [`docs/COMMERCIAL_CONTRACT.md`](./COMMERCIAL_CONTRACT.md):

1. **Never Swallow `402` / `429` Silently**: When any backend endpoint returns `402 UPGRADE_REQUIRED`, `402 SEAT_LIMIT_REACHED`, or `429 AI_QUOTA_EXCEEDED` (including inline translation in `wapro-app/` or locked navigation tabs in `extension/`):
   - Surface a clear, non-blocking inline banner or open `UpgradeModal` explaining the exact limit hit (plan lock vs. AI credits vs. storage vs. seats).
   - Provide a direct action to upgrade or manage billing (Deep-link to `/billing` or Stripe Checkout).
2. **Plan Copy Consistency (Locked to [`docs/COMMERCIAL_CONTRACT.md`](./COMMERCIAL_CONTRACT.md) §2)**:
   - **Free**: `$0`, `1` seat, `50` AI credits/month, `100 MB` cloud storage, local-first productivity (`cloud_sync=false`, `cloud_media=false`, `bulk_campaigns=false`, `plugins_webhooks=false`, `team_portal=false`).
   - **Pro**: `$19/mo` or `$182/yr` (`~20% off`), includes `14`-day trial on new workspaces, `1` seat, `2,000` AI credits/month, `2,048 MB` (`2 GB`) cloud storage; unlocks `cloud_sync`, `cloud_media`, `bulk_campaigns`, `ai` (`team_portal=false`, `plugins_webhooks=false`).
   - **Business**: `$49/mo` or `$470/yr` (`~20% off`), `3` seats (each extra seat `$20/mo` or `$192/yr`), `10,000` AI credits/month, `10,240 MB` (`10 GB`) cloud storage, and `2,000` AI credits/month and `2,048 MB` (`2 GB`) more for each extra seat; unlocks all features including `plugins_webhooks` and `team_portal`.

---

## 6. Accessibility (WCAG AA) Baseline

- **Viewport Zoom**: NEVER set `maximum-scale=1` or `user-scalable=no` in `<meta name="viewport">`.
- **Contrast & Dark Mode**: Every component using AntD `darkAlgorithm` or Tailwind `dark:` MUST verify panel, modal, badge, and hover backgrounds against dark tokens (`#111827` / `#1F2937` / `#273244`). Hardcoded `#FFFFFF` / `#F0F0F0` / `#FFF2F0` without dark overrides is forbidden.
- **Keyboard & Focus**: Visible `#5B3BEA` / `#7C63F7` focus ring on interactive elements; `Esc` closes active drawers, popovers, and media lightboxes.
- **Internationalization**: Dynamically bind `<html lang={locale}>`, maintain key parity across `en`, `zh`, `es`, `pt` (no Chinese placeholders in English views or vice versa), and mount language switchers cleanly without clipping on `375px` mobile viewports.
