import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const conf = readFileSync(new URL('../website/docker/default.conf', import.meta.url), 'utf8');

describe('website language redirects (website/docker/default.conf)', () => {
  const [, pattern, target] = conf.match(/rewrite (\^\/en\S+) (\S+) permanent;/) ?? [];
  // nginx matches the decoded path, without the query, which it appends itself.
  const redirect = (path) => path.replace(new RegExp(pattern), target);

  it('moves /en pages to the path without the prefix', () => {
    assert.ok(pattern, 'no permanent rewrite for /en found');
    for (const [from, to] of [
      ['/en', '/'],
      ['/en/', '/'],
      ['/en/pricing', '/pricing'],
      ['/en/pricing/', '/pricing'],
      ['/en/a/b', '/a/b'],
    ]) assert.equal(redirect(from), to, from);
  });

  it('drops only the leading separators', () => {
    for (const lead of ['//', '///', '\\', '\\\\', '/\\', '\\/', '\\/\\']) {
      assert.equal(redirect(`/en/${lead}pricing`), '/pricing', JSON.stringify(lead));
    }
  });

  it('keeps the query when a language home page gets its trailing slash', () => {
    assert.match(conf, /return 301 \/\$1\/\$is_args\$args;/);
  });
});
