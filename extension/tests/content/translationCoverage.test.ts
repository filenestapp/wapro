import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { translations as panelTexts } from '../../src/i18n/translations';
import { translations as contentTexts } from '../../content/i18n/translations';
import { CONTENT_ENTRY, filesOf, hardcodedText, INJECT_ENTRY, PANEL_ENTRY, ROOT, usedKeys } from '../helpers/uiTextScan';

/**
 * Fails when a person could meet a text that is not translated:
 * a language misses a key, the code uses a key that nobody defined, or a text is written into the code.
 *
 * Add new texts to every file in src/i18n/locales (panel) or content/i18n/translations (WhatsApp page).
 */
type Texts = Record<string, Record<string, unknown>>;
const panel = panelTexts as Texts;
const content = contentTexts as Texts;

const isContent = (file: string) => path.relative(ROOT, file).startsWith('content');
const allFiles = [...new Set([PANEL_ENTRY, CONTENT_ENTRY, INJECT_ENTRY].flatMap(filesOf))];
const show = (found: Array<{ file: string; line: number; text: string }>) =>
  found.map(({ file, line, text }) => `${file}:${line} ${text}`);

/** {name}, {{name}} and {0}. {plural} only exists in English: it adds the "s". */
const placeholders = (value: unknown) =>
  [...new Set([...String(value).matchAll(/\{+(\w+)\}+/g)].map(([, name]) => name))].filter(name => name !== 'plural').sort();

describe.each([['panel', panel], ['WhatsApp page', content]])('translations of the %s', (_name, texts) => {
  const languages = Object.keys(texts).filter(language => language !== 'en');

  it.each(languages)('%s has the same keys as English', (language) => {
    const missing = Object.keys(texts.en).filter(key => !texts[language][key]);
    const unknown = Object.keys(texts[language]).filter(key => !(key in texts.en));
    expect({ missing, unknown }).toEqual({ missing: [], unknown: [] });
  });

  it.each(languages)('%s keeps the placeholders', (language) => {
    const changed = Object.keys(texts.en)
      .filter(key => placeholders(texts[language][key]).join() !== placeholders(texts.en[key]).join());
    expect(changed).toEqual([]);
  });

  it('has no Chinese left in English, Spanish or Portuguese', () => {
    const left = ['en', 'es', 'pt'].flatMap(language => Object.entries(texts[language])
      .filter(([, value]) => /[\u4e00-\u9fff]/.test(String(value)))
      .map(([key]) => `${language}.${key}`));
    expect(left).toEqual([]);
  });
});


it('uses only keys that exist', () => {
  const unknown = allFiles.flatMap((file) => {
    const texts = isContent(file) ? content.en : panel.en;
    const isPrefix = (text: string) => /[._]$/.test(text) && Object.keys(texts).some(key => key.startsWith(text));
    return usedKeys(file).filter(({ text }) => !(text in texts) && !isPrefix(text));
  });
  expect(show(unknown)).toEqual([]);
});

/** Files whose texts nobody reads on the screen, or that are translated where they are shown. */
const NOT_SHOWN = new Set([
  'src/config/actionsConfig.js', // shown as actionName_<name> and actionHint_<name>
  'src/config/iconConfig.js', // shown as icon_<name>
  'src/utils/contactSortFilter.ts', // shown as daysCount
  'src/services/messageStatsService.ts', // the page shows its own text
  'src/services/websocketEvents.ts', // for developers of integrations
  'src/utils/crashLogger.ts',
]);

/** Names, units, formats, sample values and values of the data model: the same in every language. */
const SAME_EVERYWHERE = [
  /^WA Pro( …)?$/,
  /^(… )?[KMG]B$/,
  /^(JSON|CSV|Client ID|Bearer|X-Api-Key)$/,
  /^(frontend|backend|todo)$/,
  /^\S+@\S+$/, // sample address or WhatsApp group id
  /^https:\/\/\S+$/,
  /^\/orders$/,
  /^\{ "phone"/,
  /^SN\[A-Z\]\\d\+$/,
  /^#[0-9A-F]{6}$/,
  /^text-(sm|base|lg|xl)( font-semibold)?$/, // CSS classes
];

/** Texts that are left in English on purpose. */
const ON_PURPOSE: Record<string, RegExp> = {
  // The column names that a CSV file must have.
  'src/pages/Contacts/components/CsvUploadModal.jsx': /^(Name|Phone|Email|Tags|Server|WhatsApp ID)(,|$)/,
  // Fills an entry of the cloud that has no title; it is saved and synced.
  'src/services/appStartupManager.ts': /^Untitled knowledge$/,
  // Goes to the content script, which shows its own text.
  'src/services/whatsapp.ts': /^API request failed$/,
  // Stored in English and translated by failureText.
  'src/services/campaignRun.ts': /^Unknown error$/,
  'src/services/sendCampaignMessage.ts': /^(Contact not found|Skipped (contact marked as spam|blocked contact))$/,
  // For the AI.
  'src/services/aiChatService.ts': /^No messages found$/,
  'content/services/message/MessageService.ts': /^(You just received a|The call|Please respond|Consider the context:|If this is a business|Be concise) /,
  // Replaced by a translated text when the panel starts.
  'src/services/apiClient.ts': /^The WhatsApp number is not connected yet$/,
  // The request then goes over HTTP.
  'src/services/websocketService.ts': /^The (request is too large for the WebSocket|WebSocket message could not be sent)$/,
  // Not used by any page.
  'content/services/chatMessage/composers/EmailComposer.ts': /^No attachments$/,
};

it('has no text written into the code', () => {
  const written = allFiles.flatMap(file => hardcodedText(file)).filter(({ file, text }) =>
    !NOT_SHOWN.has(file)
    && !SAME_EVERYWHERE.some(pattern => pattern.test(text))
    && !ON_PURPOSE[file]?.test(text)
    // A key that is translated later, such as { title: 'accountCenterPortal' }.
    && !(text in panel.en));
  expect(show(written)).toEqual([]);
});

it('gives each icon and each built-in function a translated name', async () => {
  const { AVAILABLE_ICONS } = await import('../../src/config/iconConfig');
  const { DEFAULT_ACTIONS } = await import('../../src/config/actionsConfig');
  const keys = [
    ...AVAILABLE_ICONS.map(({ name }: { name: string }) => `icon_${name}`),
    ...DEFAULT_ACTIONS.flatMap(({ name }: { name: string }) => [`actionName_${name}`, `actionHint_${name}`]),
  ];
  expect(keys.filter(key => !(key in panel.en))).toEqual([]);
});

describe('popup of the toolbar button', () => {
  const html = fs.readFileSync(path.join(ROOT, 'popup.html'), 'utf8');
  const code = fs.readFileSync(path.join(ROOT, 'popup.js'), 'utf8');
  const texts = vm.runInNewContext(`(${code.slice(code.indexOf('{\n  en:'), code.indexOf('\n};') + 2)})`) as Texts;

  it('has the same texts in all languages of the panel', () => {
    expect(Object.keys(texts).sort()).toEqual(Object.keys(panel).sort());
    for (const language of Object.keys(texts)) expect(Object.keys(texts[language])).toEqual(Object.keys(texts.en));
  });

  it('fills every text of the page', () => {
    const used = [...html.matchAll(/data-text="(\w+)"/g)].map(([, key]) => key);
    expect(used.length).toBeGreaterThan(0);
    expect(used.filter(key => !(key in texts.en))).toEqual([]);
  });
});

describe('the scan itself', () => {
  const scan = (source: string) => hardcodedText('sample.jsx', source).map(({ text }) => text);

  it.each([
    ['text in a page', '<p>Hello there</p>', ['Hello there']],
    ['a tooltip', '<button title="Save it" />', ['Save it']],
    ['a notice', "toast.error('No access')", ['No access']],
    ['a dialog', "showAlert({ title: t('error'), message: `Failed: ${x}` })", ['Failed: …']],
    ['an element made by hand', "button.textContent = 'Copy'", ['Copy']],
    ['Chinese', '<p>保存</p>', ['保存']],
    ['a returned sentence', "const why = () => { return 'Nothing was sent'; }", ['Nothing was sent']],
    ['a text added to an element', "box.append(icon, 'Copy')", ['Copy']],
    ['a text node', "box.appendChild(document.createTextNode('Copy'))", ['Copy']],
    ['a notice on the WhatsApp page', "showNonBlockingNotice(runtime, 'No connection')", ['No connection']],
  ])('finds %s', (_name, source, expected) => {
    expect(scan(source)).toEqual(expected);
  });

  it('accepts translated texts and keys', () => {
    expect(scan("<p title={t('save')}>{t('hello')} · {count}</p>; toast.show('error', t('failed'))")).toEqual([]);
    expect(scan("form.append('name', 'value'); const kind = () => 'pending'")).toEqual([]);
  });

  it('finds the keys of both branches', () => {
    expect(usedKeys('sample.jsx', "t(ok ? 'yes' : 'no')").map(({ text }) => text)).toEqual(['yes', 'no']);
  });
});
