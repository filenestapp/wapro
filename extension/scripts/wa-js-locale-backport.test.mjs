import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const bundle = readFileSync(new URL('../content/wapro.js', import.meta.url), 'utf8');

test('the bundled module scanner excludes locale and React UI modules', () => {
  const skipped = [
    'WAWebMoment-sw',
    'WAWebMoment-en-gb',
    'WAWebMoment-zh-cn',
    'WAWebMediaEditorForChatLoadable.react',
    'WAWebAttachMediaFlow.react',
    'useWAWebMediaPreview.react',
    'UnrelatedModule',
  ];
  const expected = [
    'WAWeb-moment',
    'WAWebChatCollection',
    'WAWebReact',
    'useWAWebMedia',
  ];
  const modulesMap = Object.fromEntries([...skipped, ...expected].map((id) => [id, {}]));
  const browser = {
    require: (id) => (id === '__debug' ? { modulesMap } : undefined),
    __d() {},
    setTimeout() {},
    clearTimeout() {},
    setInterval() {},
    clearInterval() {},
    location: {
      href: 'https://web.whatsapp.com/',
      hostname: 'web.whatsapp.com',
      protocol: 'https:',
    },
    document: { title: 'WhatsApp' },
    navigator: { userAgent: '', languages: ['en'] },
  };
  browser.self = browser.window = browser;

  runInNewContext(bundle, browser);

  assert.deepEqual(Object.keys(browser.WPP.loader.moduleRequire.m), expected);
});
