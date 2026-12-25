import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { assertNewerThanPublished, isNewerVersion } from '../scripts/published-version.mjs';

test('compares release versions by number', () => {
  assert.equal(isNewerVersion('1.0.120', '1.0.119'), true);
  assert.equal(isNewerVersion('1.1.0', '1.0.119'), true);
  assert.equal(isNewerVersion('1.0.100', '1.0.99'), true);
  assert.equal(isNewerVersion('1.0.119', '1.0.119'), false);
  assert.equal(isNewerVersion('1.0.119', '1.1.0'), false);
  assert.throws(() => isNewerVersion('1.0.120', 'undefined'), /MAJOR\.MINOR\.PATCH/);
});

test('a release has to be newer than the one published for its platform', async (t) => {
  const feeds = { '/stable/latest-mac.yml': 'version: 1.0.119\n', '/stable/latest.yml': 'version: 1.0.120\n' };
  const server = createServer((request, response) => {
    if (request.url.startsWith('/page/')) response.end('<!doctype html><p>version: [</p>');
    else if (request.url === '/broken/latest.yml') response.writeHead(500).end();
    else if (feeds[request.url]) response.end(feeds[request.url]);
    else response.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const check = (targetPlatform, updateUrl = `${base}/stable/`) =>
    assertNewerThanPublished({ updateUrl, targetPlatform, version: '1.0.120' });
  try {
    await check('mac');
    await check('mac', `${base}/stable`);
    const warnings = [];
    t.mock.method(console, 'warn', (message) => warnings.push(message));
    await check('linux');
    assert.equal(warnings.length, 1);
    assert.ok(warnings[0].includes(`${base}/stable/latest-linux.yml returned 404`));
    await assert.rejects(check('mac', `${base}/page/`), (error) =>
      error.message.startsWith(`${base}/page/latest-mac.yml returned no update metadata`));
    await assert.rejects(check('windows'), /not newer than the published 1\.0\.120/);
    await assert.rejects(check('windows', `${base}/broken/`), /Unable to read the published version/);
    await assert.rejects(check('mac', ''), /WA_PRO_UPDATE_URL is required/);
  } finally {
    server.close();
  }
});
