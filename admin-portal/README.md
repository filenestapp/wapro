# WA Plus Admin Portal

React + Ant Design dashboard for managing tenants, users, and content in the WA Plus SaaS platform. Internationalised with `react-intl` and Ant Design locales.

## Commands

```bash
npm install
npm run dev
npm run build
```

Set `VITE_API_BASE_URL` in `.env` to point to the Gin backend. Requests automatically inject `X-Tenant-ID` from local storage (defaults to `demo`).

## Structure

- `src/App.tsx` – layout shell, navigation, language switcher.
- `src/pages/Dashboard.tsx` – sample metrics view.
- `src/contexts/LocaleContext.tsx` – global locale state.
- `src/i18n` – translation loader with English/Chinese packs.
- `src/services/api.ts` – axios instance prepared for authenticated tenant calls.

