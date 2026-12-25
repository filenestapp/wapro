# WA Pro Extension UI Design & Engineering Specification

> **Source**: Consolidated from Claude Code's Stage 1–3 UI redesign (PR #3–#5) in `filenestapp/wapro`.  
> **Rule**: Every Agent touching `extension/` (including Wave 1 commercial/auth/paywall components and Wave 2 Stage 3 UI finish) MUST follow these visual, structural, and verification standards.

---

## 1. Visual Identity & Color Division

- **Brand Color Rule**: **Grape Purple (`#5B3BEA`)** marks everything WA Pro adds; **green** is reserved exclusively for native WhatsApp Web.
- **Tailwind Theme Tokens** (`extension/src/index.css`):
  - Light `--wa-green`: `91 59 234` (`#5B3BEA`) — Tailwind `wa-green` classes remain named `wa-green` in code, but render Grape Purple.
  - Dark `--wa-green`: `124 99 247`
  - Page background: `#FAF9FF`
  - Primary text: `#16132B`
  - Light purple surface: `#F3F0FF`
  - Dark mode accent text: `#B9A8FF`
  - Danger / destructive / warning text: `#B42318`
- **Dark Mode**: `darkMode: 'class'` in Tailwind.

---

## 2. UX & Layout Principles

1. **Plain-Language Copy**: Speak in clear user terms. Fold technical settings (API credentials, HTTP methods, priority, raw headers) inside collapsible **"Advanced"** sections.
2. **Do Not Touch Native WhatsApp Header Buttons**:
   - The WA Pro entry point lives in WhatsApp Web's **left navigation rail** (`MainUI.ts`), with a fallback floating icon at bottom-left when the rail isn't found.
   - Do not inject extra buttons into WhatsApp's native top chat header controls.
   - The customer details of the open chat live in the **chat companion** (`content/services/chatCompanion/`), a column at the right of the page. From a 1280 px window on, WhatsApp's `#app` gets narrower, and the chat list, the chat and the companion share the width beside the left bar as 2:5:3. If the chat list of a WhatsApp version does not follow, it keeps its own width. In smaller windows, or when the chat would keep less than 420 px, the companion is collapsed and opens over the chat. Never insert it into WhatsApp's own columns.
   - The strip under the chat header is the short version: it shows the tags, the next reminder, the contract and the plugin badges only while the companion is collapsed. The open companion shows them itself, the plugins as cards. Both read the answers of the plugins from `chatPlugins.ts`, so they are asked once for each chat.
   - The panel owns the data. The companion reads and saves it with the `COMPANION_*` messages and clears the previous customer as soon as `ACTIVE_CHAT_CHANGED` arrives. It needs the `contacts` page of the role, and `contacts:update` to edit. The panel keeps what is typed until it is saved. A text that was not saved is shown, and the person decides.
   - Its follow-up reminders are the to-dos with this contact and need the rights of the to-do page. A reminder shows only inside WA Pro. The time of a to-do that runs by itself is changed on the to-do page, never here.
   - The suggested reply (`replyDesk.ts`) is written and sent only by a click. Before sending it checks that the chat is still open and that nothing new was written in it. It sends to the ID of the chat it was written for. If WhatsApp does not confirm the message, it is never sent again from the companion.
3. **Architecture Split**:
   - `extension/content/` — TypeScript content scripts injected into `https://web.whatsapp.com` (`MainUI.ts`, `ChatStripUI.ts`, `SlashReplyUI.ts`, `waProUI.ts`).
   - `extension/src/` — React + Vite + Tailwind + `lucide-react` panel (`navGroups.js` for grouped navigation).
   - Panel ↔ Content communication goes through `whatsappService.sendToContent` / `whatsappService.request`.
4. **Shared UI Primitives**:
   - **Right-side Drawer Editor**: `<aside>` that floats with backdrop below `xl` (`xl:static`), closes on `Esc`.
   - **Segmented Controls**: `role="radiogroup"` pill switches.
   - **Toggle Switches**: `src/components/ui/Switch.jsx`.
   - **Permission Checks**: `useExtensionPermissions().hasOperation(...)` (fail-closed Free defaults in Wave 1).
5. **Flat i18n Convention**:
   - One flat-key module per page under `extension/src/i18n/locales/{zh,en,es,pt}/` (e.g., `today.js`, `contactsPage.js`, `libraryPage.js`, `automationPage.js`, `reportsPage.js`, `settingsPage.js`, `flowsPage.js`).
   - New locale files must be imported and spread inside each language's `index.js`.

---

## 3. Known Workflows Runtime Pitfalls (Stage 3 Audit)

1. **Infer flow type from content, not `actionType`**: `src/services/workflowService.ts` determines flow type in order: `workflowGraph` present → diagram flow; template or text present → send message; otherwise → integration action (`actionId`). Saved flows may omit `actionType`.
2. **Unfiltered send-message flows**: If a send-message flow has no contact filter criteria configured, it targets all of the user's own contacts (saved, chatted with, added by hand, or with a note, tag or date; never blocked ones) — keep the red warning notice in the editor and the number of people who get it now. Members of groups without any contact are not included. Lists leave them out too, but say how many and show them with one click.
3. **Integration actions run on the server**: Flows and plugins hold only an `actionId`, never an address, key or token. `src/services/integrationService.ts` runs actions over HTTP only, because a request repeated after a WebSocket timeout could write twice. See `COMMERCIAL_CONTRACT.md` §4.4.
4. **"Run next" behavior**: Only pre-selects the next flow inside the result modal; it does not auto-execute without user confirmation. An integration action in that flow gets the original message, not the text edited in the modal.

---

## 4. Real Desktop CDP Verification Rules

When testing the extension inside Electron Desktop (`./node_modules/.bin/electron . --channel=development --remote-debugging-port=9333` after `npm run build:desktop:dev`):
1. **Always ask user permission** before quitting their running `WA Pro Dev.app`, and restore it + delete temporary screenshots afterward.
2. **Read-only inspection**: Never send real WhatsApp messages, never save/overwrite user records, and never flip persistent user switches during verification.
3. **Avoid opening customer chats**; toggle dark mode only via DOM `dark` class rather than persisting settings.
4. Note: builds write only to `extension/dist`. A changed tracked file after a build is a defect.
