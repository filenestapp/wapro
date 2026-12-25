import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const bundle = readFileSync(
  new URL('../../extension/content/wapro.js', import.meta.url),
  'utf8'
);
const link = { url: 'https://example.com/article' };

// Exercise the vendored Webpack module with stubbed WhatsApp exports and no network.
const factoryTable = bundle.match(/var __webpack_modules__=(\{.+?\})(?:;const |,)__webpack_module_cache__/s)?.[1];
assert.ok(factoryTable, 'expected the WA-JS Webpack factory table');
const factories = runInNewContext(`(${factoryTable})`, { TextDecoder });
const previewFactory = Object.values(factories).find((factory) =>
  factory.toString().includes('.prepareLinkPreview=async function')
);
assert.ok(previewFactory, 'expected the WA-JS link preview factory');
const factorySource = previewFactory.toString();
const requireName = factorySource.match(/^\w+\(\w+,\w+,(\w+)\)/)[1];
const imports = [...factorySource.matchAll(new RegExp(`\\b${requireName}\\((\\d+)\\)`, 'g'))];

function loadLinkPreview({
  fetchNative = async () => null,
  fetchRemote = async () => null,
  thumbnail = async () => ({}),
} = {}) {
  const nativeGenerator = (state) => ({ data: state });
  const functions = {
    genMinimalLinkPreview: nativeGenerator,
    getABPropConfigValue: () => 10,
    findFirstWebLink: () => link,
    fetchLinkPreview: fetchNative,
  };
  const ready = [];
  const dependencies = [
    { onFullReady: (callback) => ready.push(callback) },
    {
      fetchRemoteLinkPreviewData: fetchRemote,
      generateThumbnailLinkPreviewData: thumbnail,
    },
    {
      wrapModuleFunction(target, wrapper) {
        const key = Object.keys(functions).find((name) => functions[name] === target);
        assert.ok(key, 'expected a known WhatsApp function');
        functions[key] = (...args) => wrapper(target, ...args);
      },
    },
    functions,
  ];
  assert.equal(imports.length, dependencies.length);
  const byId = new Map(imports.map(([, id], index) => [Number(id), dependencies[index]]));
  const exports = {};
  previewFactory({ exports }, exports, (id) => byId.get(id));
  ready.forEach((callback) => callback());
  return { ...exports, functions, nativeGenerator };
}

test('the native draft composer keeps its synchronous preview and makes no remote request', () => {
  let remoteRequests = 0;
  const { functions, nativeGenerator } = loadLinkPreview({
    fetchRemote: async () => { remoteRequests++; },
  });
  const state = { isLoading: true };

  assert.equal(functions.genMinimalLinkPreview, nativeGenerator);
  assert.equal(functions.genMinimalLinkPreview(state).data, state);
  assert.equal(remoteRequests, 0);
});

test('explicit WPP previews prefer the native result', async () => {
  let remoteRequests = 0;
  const { prepareLinkPreview } = loadLinkPreview({
    fetchNative: async () => ({ data: { title: 'Native title' } }),
    fetchRemote: async () => { remoteRequests++; },
  });

  const message = await prepareLinkPreview({ type: 'chat', body: link.url }, { linkPreview: true });
  assert.equal(message.title, 'Native title');
  assert.equal(message.subtype, 'url');
  assert.equal(remoteRequests, 0);
});

test('explicit WPP previews still fall back to remote data when no native preview is available', async () => {
  const { prepareLinkPreview } = loadLinkPreview({
    fetchRemote: async (url) => {
      assert.equal(url, link.url);
      return { title: 'Remote title', imageUrl: 'https://example.com/thumbnail.jpg' };
    },
    thumbnail: async () => ({ thumbnail: 'thumbnail-data' }),
  });

  const message = await prepareLinkPreview({ type: 'chat', body: link.url }, { linkPreview: true });
  assert.equal(message.title, 'Remote title');
  assert.equal(message.thumbnail, 'thumbnail-data');
  assert.equal(message.subtype, 'url');
});

test('a message is sent unchanged when WhatsApp has no preview, and no other server is asked', async () => {
  const remoteFactory = Object.values(factories).find((factory) =>
    /\.fetchRemoteLinkPreviewData=async function|fetchRemoteLinkPreviewData=\w+/.test(factory.toString()) &&
    factory !== previewFactory
  );
  assert.ok(remoteFactory, 'expected the WA-JS remote preview factory');
  let remoteRequests = 0;
  const imported = {
    config: { linkPreviewApiServers: null }, // Even without a configured list there is no default server.
    fetchDataFromPNG: async () => { remoteRequests++; throw new Error('unexpected request'); },
    downloadImage: async () => { remoteRequests++; throw new Error('unexpected request'); },
  };
  const stub = new Proxy(imported, {
    get: (target, name) => (name in target ? target[name] : name === '__esModule' ? true : () => () => {}),
  });
  const remote = {};
  remoteFactory({ exports: remote }, remote, () => stub);
  assert.equal(await remote.fetchRemoteLinkPreviewData(link.url), null);

  const { prepareLinkPreview } = loadLinkPreview({ fetchRemote: remote.fetchRemoteLinkPreviewData });
  const original = { type: 'chat', body: `See ${link.url}` };
  assert.deepEqual(await prepareLinkPreview({ ...original }, { linkPreview: true }), original);
  assert.equal(remoteRequests, 0);
});
