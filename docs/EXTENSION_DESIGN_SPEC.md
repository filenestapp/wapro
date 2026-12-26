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
   - The **Groups page** (`src/pages/Groups/`) only reads groups, it never changes one in WhatsApp. The chat of a group stays on the device unless the user switches that group on there. Every upload of a message, its file (also one that is quoted or in an album) or a last-message text asks `src/utils/groupSync.ts` first with the time of the message: only what came in since the switch is uploaded, also with a full sync. The member export holds only people who are already in the user's contacts. It uses the `contacts` page of the role.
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
6. **One Set of Tags**:
   - The UI knows only our tags. Labels and lists of WhatsApp are never shown, filtered or assigned as something separate.
   - Each tag has a switch "Also in WhatsApp". While it is on, `src/services/tagLinks/` keeps the tag and one WhatsApp label (Business accounts) or list (other accounts) the same: the people and the name. Colors are not kept the same. The switch is stored per WhatsApp number and is synced, with a new mark each time it is turned on; who was compared last, and how the contacts were then, stays on the device and counts only for that mark.
   - Our tags are the base. A label without a tag becomes a tag. A tag and a label with the same name are joined on their own only if one of them is empty or both have the same people. Otherwise the tag manager shows how many people are on each side, and nothing changes until the person decides. Switching off, or deleting the label in WhatsApp, never takes the tag from anybody.
   - When the sides disagree and the newer change is unclear, leave both unchanged and ask. After a break longer than 10 minutes, a session cannot infer the newer side from its last comparison. A WhatsApp addition still gives the tag when the contact could not have lost it since that comparison. An explicit edit here applies immediately.
   - After restart, resume an unsent local edit only with a record saved in the same transaction as the contact. Refresh the cloud, check the unchanged contact and version, active link and mark, and confirm that the same chats still show the recorded WhatsApp membership with no intervening deletion. The record has no age limit. A resumed removal needs two readings 30 seconds apart. Ask if a write was sent but its result is uncertain or the edit came from another device.
   - A missing chat alone starts no new question. Preserve the previous membership and any existing question until the chat is readable. An answer applies to WA Pro immediately. Only the WhatsApp change waits for the chat to return. Do not ask again or clear the answer when both sides agree on the opposite result. Keep it until the chosen result is confirmed, the person edits the tag again or the link ends.
   - Automatic removal needs two readable observations at least 30 seconds apart. An unreadable membership list restarts the interval. On the final reading, this session must have seen the label on the person's chat and no chat of theirs may still carry it. An empty label also requires a removal event for every chat that carried it. Ask about deleted linked chats, possible moves to new unmatched chats and mass removals. A removal inferred from another device also needs two readings 30 seconds apart before changing WhatsApp.
   - Track the last agreed name, unconfirmed outgoing names and unfinished local renames by tag ID. Finish an initiated local rename for all contacts even if the link is switched off. A failure affects only that tag. Resume a local request to delete the WhatsApp label only if the ID, name and membership still match. Never repeat a deletion on behalf of another device.
   - Before a comparison changes anything it reads the tags, settings and contacts of the cloud again. Without them it changes nothing, and an answer to a question is refused with a message. The contacts are read first and the tags and settings last, so that a tag that was switched off meanwhile is noticed.
   - A chat belongs to the contact with exactly the same ID, or with the only other ID that WhatsApp itself links with it (`linkedIds` in `content/utils/contactIdentity.ts`). Anything else is left alone. When it becomes known only later that a chat with the label belongs to a contact, the person is asked before that contact gets the tag, unless nobody has edited the contact yet: otherwise somebody may have taken it off meanwhile. Groups do not count. The tag manager says how many chats and contacts were left out because of that.
   - Only people who have signed in can keep tags in WhatsApp. The tag manager says so beside the switches. The comparison also starts without a connection and waits until the sign-in is decided and the cloud can be read.
   - Work that a person started stops when the session, the number or the permission `contacts:update` is not the same any more.
   - Code that changes the tags of several contacts, or a tag itself, runs inside `tagLinks.whileTagsChange`. Contacts change their tags only through `editTags` / `replaceTag`.

---

## 3. Known Workflows Runtime Pitfalls (Stage 3 Audit)

1. **Infer flow type from content, not `actionType`**: `src/services/workflowService.ts` determines flow type in order: `workflowGraph` present → diagram flow; template or text present → send message; otherwise → integration action (`actionId`). Saved flows may omit `actionType`.
2. **Unfiltered send-message flows**: If a send-message flow has no contact filter criteria configured, it targets all of the user's own contacts (saved, chatted with, added by hand, or with a note, tag or date; never blocked ones) — keep the red warning notice in the editor and the number of people who get it now. Members of groups without any contact are not included. Lists leave them out too, but say how many and show them with one click.
3. **Integration actions run on the server**: Flows and plugins hold only an `actionId`, never an address, key or token. `src/services/integrationService.ts` runs actions over HTTP only, because a request repeated after a WebSocket timeout could write twice. See `COMMERCIAL_CONTRACT.md` §4.4.
4. **"Run next" behavior**: Only pre-selects the next flow inside the result modal; it does not auto-execute without user confirmation. An integration action in that flow gets the original message, not the text edited in the modal.
5. **Flows that filter by WhatsApp labels**: such a filter (`selectedLabels`) matches nobody, never everybody. The editor asks to choose tags instead, and taking the last tag out again does not make it reach everybody: that needs its own click, also after the type of the flow was switched back and forth.

---

## 4. Real Desktop CDP Verification Rules

When testing the extension inside Electron Desktop (`./node_modules/.bin/electron . --channel=development --remote-debugging-port=9333` after `npm run build:desktop:dev`):
1. **Always ask user permission** before quitting their running `WA Pro Dev.app`, and restore it + delete temporary screenshots afterward.
2. **Read-only inspection**: Never send real WhatsApp messages, never save/overwrite user records, and never flip persistent user switches during verification.
3. **Avoid opening customer chats**; toggle dark mode only via DOM `dark` class rather than persisting settings.
4. Note: builds write only to `extension/dist`. A changed tracked file after a build is a defect.
