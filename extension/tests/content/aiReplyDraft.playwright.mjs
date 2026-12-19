// Run from extension/ with Chrome and NODE_PATH pointing at Playwright,
// lexical@0.35.0 and @lexical/plain-text@0.35.0. No account or server required.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { delimiter } from 'node:path';
import { build } from 'esbuild';

const { chromium } = createRequire(import.meta.url)('playwright');
const { outputFiles } = await build({
  nodePaths: process.env.NODE_PATH?.split(delimiter),
  bundle: true, write: false,
  stdin: { resolveDir: process.cwd(), contents: `
    import { createEditor, $getRoot, $createParagraphNode, $createTextNode } from 'lexical';
    import { registerPlainText } from '@lexical/plain-text';
    import { ChatMessageObserverUI } from './content/services/chatMessage/ChatMessageObserverUI';
    import { IconManager } from './content/services/chatMessage/managers/IconManager';
    import { PermissionService } from './content/services/PermissionService';
    import { SmartReplyButtonsUI } from './content/services/ui/SmartReplyButtonsUI';
    import { ApiProxyService } from './content/services/ApiProxyService';
    import { WAProService } from './content/services/WAProService';
    import { toast } from './content/utils/toastUtils';
    import { t } from './content/services/i18nService';

    const chat = 'alpha@c.us';
    const state = window.result = { writes: 0, requests: 0, sends: 0, done: '' };
    const editor = createEditor({ onError(error) { throw error; } });
    registerPlainText(editor);
    editor.setRootElement(document.querySelector('footer [role=textbox]'));
    window.readDraft = () => editor.getEditorState().read(() =>
      $getRoot().getChildren().map(p => p.getTextContent()).join('\\n')
    );
    // The host adapter performs a real editor update, never a DOM text assignment.
    window.WPP = { chat: {
      getActiveChat: () => ({ id: { _serialized: chat } }),
      getMessageById: () => null,
      getMessages: () => [],
      setInputText(text, id) {
        state.writes++;
        if (id !== chat) throw Error('Unexpected chat');
        editor.update(() => {
          const root = $getRoot().clear();
          for (const line of text.split('\\n')) {
            const p = $createParagraphNode();
            if (line) p.append($createTextNode(line));
            root.append(p);
          }
        }, { discrete: true });
      },
      sendTextMessage() { state.sends++; throw Error('Sending prohibited'); },
    }};
    ApiProxyService.getInstance().sendToIframe = async ({ type, payload }) => {
      state.requests++;
      if (type !== 'AI_ASSISTANT_ANALYZE' || payload.mode !== 'draft' ||
          !payload.forceReply || payload.chatId !== chat) throw Error('Unexpected request');
      return { payload: { success: true, data: { type: 'reply', replyContent: window.reply } } };
    };
    toast.success = value => { state.done = value === t('aiAssistantDraftFilled') ? 'filled' : 'unexpected'; };
    toast.warning = toast.error = value => { state.done = value === t('aiDraftOccupied') ? 'occupied' : value; };
    IconManager.getInstance().loadSVGIcon = async () => '<svg></svg>';
    const wa = WAProService.getInstance();
    SmartReplyButtonsUI.getInstance().chatId = chat;
    const ui = ChatMessageObserverUI.getInstance();
    window.start = async () => {
      await PermissionService.getInstance().load();
      ui.init();
      ui.setCurrentChatId(chat, wa);
      ui.initializeChatMessageObserver();
    };
  ` },
});
const browser = await chromium.launch({ channel: 'chrome', args: ['--host-resolver-rules=MAP * ~NOTFOUND'] });
try {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: `
    <!doctype html><meta charset="utf-8">
    <style>.copyable-area {padding: 100px} [data-testid="msg-container"] {width: 240px; padding: 16px}</style>
    <main id="main"><div class="copyable-area"><div tabindex="0">
      <div data-message-id="false_alpha@c.us_short"><div data-testid="msg-container">
        <span data-testid="selectable-text">Question</span>
      </div></div>
    </div></div><footer><div contenteditable="true" role="textbox"></div></footer></main>
    <script>window.chrome = { storage: { local: { get: async () => ({ userPermissions: { messageFunctions: true } }) } } };</script>
  ` }));
  for (const text of ['Ready', 'One\nTwo', 'One\n\nThree', 'Hello 🙂\n👩‍💻']) {
    await page.goto('https://draft.invalid/');
    await page.addScriptTag({ content: outputFiles[0].text });
    assert.deepEqual(errors, []);
    await page.evaluate(reply => { window.reply = reply; return window.start(); }, text);
    const button = page.locator('[data-action="ai-autoreply"]');
    const input = page.getByRole('textbox');
    async function request() {
      await page.evaluate(() => { window.result.done = ''; });
      await page.locator('[data-testid="selectable-text"]').hover({ timeout: 3000 });
      await button.click({ timeout: 5000 });
      await page.waitForFunction(() => window.result.done, null, { timeout: 5000 });
      return page.evaluate(() => window.result);
    }
    assert.deepEqual(await request(), { writes: 1, requests: 1, sends: 0, done: 'filled' });
    assert.equal(await page.evaluate(() => window.readDraft()), text);
    await input.click();
    await page.keyboard.insertText('!');
    const edited = await page.evaluate(() => window.readDraft());
    assert.equal(edited.replace('!', ''), text);
    assert.ok(edited.includes('!'));
    assert.deepEqual(await request(), { writes: 1, requests: 1, sends: 0, done: 'occupied' });
    assert.equal(await page.evaluate(() => window.readDraft()), edited);
    assert.deepEqual(errors, []);
  }
  console.log('Chrome + Lexical: four editable AI drafts, four protected edits, zero sends');
} finally {
  await browser.close();
}
