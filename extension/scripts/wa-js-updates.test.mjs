import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../../scripts/wa-js-updates.py', import.meta.url));
const branch = 'automation/wa-js-update';
const target = 'b'.repeat(40);
const next = 'c'.repeat(40);

// This executable handles every API call. Git knows only a local bare remote.
const gh = `#!/usr/bin/env python3
import json, os, subprocess, sys
from pathlib import Path
args = sys.argv[1:]
if os.getenv('STOP') == 'after' and Path('remote.git/pushed').exists():
    sys.exit('Interrupted after push')
with open('calls', 'a') as log:
    print(*args, file=log)
def read(path, default):
    return json.loads(Path(path).read_text()) if Path(path).exists() else default
fields = dict(args[i+1].split('=', 1) for i, a in enumerate(args) if a == '-f')
if args[:2] == ['issue','list']:
    assert args[args.index('--author')+1] == 'app/github-actions'
    print(json.dumps(read('issues', [])))
elif args[:2] == ['workflow','run']:
    assert args[2:] == ['ci.yml','--ref','${branch}']
    if os.getenv('INTERRUPT'): sys.exit('Interrupted before CI dispatch')
    head = subprocess.check_output(['git', '--git-dir=remote.git', 'rev-parse', 'refs/heads/${branch}'], text=True).strip()
    Path('ci-head').write_text(head)
    with open('dispatch', 'a') as log: print('ci', file=log)
elif args[0] == 'api':
    url = args[1]
    if url.endswith('/commits/main'): print(os.environ['SHA'])
    elif '/compare/' in url and url.endswith('...main'):
        if os.getenv('RACE'):
            subprocess.check_call(['git', '--git-dir=remote.git', 'update-ref', 'refs/heads/${branch}', os.environ['RACE']])
        print(os.getenv('STATUS', 'ahead'))
    elif '/compare/' in url:
        base, target = url.split('/')[-1].split('...')
        print('ahead' if base < target else 'behind' if base > target else 'identical')
    elif '/actions/workflows/ci.yml/runs?' in url:
        assert 'event=workflow_dispatch' in url and 'branch=${branch}' in url
        print(json.dumps(dict(total_count=int(Path('ci-head').exists() and 'head_sha='+Path('ci-head').read_text() in url))))
    elif '/runs/1/artifacts?name=wa-js-1' in url:
        print('{"artifacts":[{"name":"wa-js-1","id":42,"size_in_bytes":1000}]}')
    elif url.endswith('/artifacts/42/zip'): sys.stdout.buffer.write(Path('files.zip').read_bytes())
    elif '/issues' in url:
        if not fields: print(json.dumps(read('issues', [])[0])); sys.exit()
        if os.getenv('STOP') == 'save' and Path('remote.git/pushed').exists():
            sys.exit('Issue save failed after push')
        if url.endswith('/issues'): item = dict(number=7, title=fields['title'], state='OPEN')
        else:
            assert url.endswith('/issues/7')
            item = read('issues', [])[0]
        item.update(body=fields['body'], state='OPEN')
        Path('issues').write_text(json.dumps([item]))
        print(json.dumps(item))
    elif '/pulls?' in url:
        print(json.dumps([p for p in read('prs', []) if 'state=all' in url or 'state='+p['state'] in url]))
    elif url.endswith('/pulls') or url.endswith('/pulls/9'):
        if os.getenv('REFUSE'): sys.exit('GitHub Actions is not permitted to create or approve pull requests (HTTP 403)')
        if url.endswith('/9'):
            assert 'PATCH' in args
            item = read('prs', [])[0]
            item.update(fields)
        else:
            item = dict(number=9, state='open', html_url='https://github.com/test/repo/pull/9', **fields)
        Path('prs').write_text(json.dumps([item]))
        print('https://github.com/test/repo/pull/9')
    else: sys.exit('Unexpected API call')
else: sys.exit('Unexpected gh command')
`;

const zip = `
import hashlib, json, os, sys, zipfile
from pathlib import Path
case = sys.argv[1]
paths = dict(bundle='content/wapro.js', notices='content/wppconnect-wa.js.LICENSE.txt',
             changes='vendor/wa-js/wapro-changes.diff', license='vendor/wa-js/LICENSE',
             packages='vendor/wa-js/THIRD-PARTY-LICENSES')
files = {p:b'old' for p in paths.values()}
if case != 'same': files[paths['bundle']] = b'throw Error("never execute the artifact")'
if case == 'large': files[paths['bundle']] = bytes(11*1024*1024)
record = dict(repository='https://github.com/wppconnect-team/wa-js.git', commit=os.environ['SHA'],
              version='4.8.6', sha256={k:hashlib.sha256(files[p]).hexdigest() for k,p in paths.items()})
if case == 'checksum': files[paths['changes']] = b'changed'
if case == 'commit': record['commit'] = 'd'*40
if case == 'version': record['version'] = '4.8.6$(touch bad)'
if case == 'repository': record['repository'] = 'other'
if case == 'field': record['extra'] = True
if case == 'extra': files['../extra'] = b'bad'
files['vendor/wa-js/source.json'] = json.dumps(record).encode()
if case == 'duplicate':
    files['vendor/wa-js/source.json'] = b'{"version":"bad",' + files['vendor/wa-js/source.json'][1:]
with zipfile.ZipFile('files.zip','w') as z:
    for path, data in files.items():
        info = zipfile.ZipInfo(path)
        info.external_attr = (0o120777 if case == 'link' and path == paths['license'] else 0o100644) << 16
        z.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED)
`;

function setup(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'wa-js-test-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = {
    PATH: cwd + ':' + process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: '1',
    GITHUB_REPOSITORY: 'test/repo', GITHUB_RUN_ID: '1', BUILD_ATTEMPT: '1',
    GITHUB_OUTPUT: join(cwd, 'output'), SHA: target,
  };
  const run = (cmd, ...args) => execFileSync(cmd, args, { cwd, env, encoding: 'utf8', stdio: 'pipe' }).trim();
  const git = (...args) => run('git', ...args);
  const read = path => readFileSync(join(cwd, path), 'utf8');
  const write = (path, data) => writeFileSync(join(cwd, path), data, { mode: 0o755 });
  write('gh', gh);
  git('init', '--bare', 'remote.git');
  git('init', '-b', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.org');
  git('remote', 'add', 'origin', join(cwd, 'remote.git'));
  const pack = kind => run('python3', '-I', '-c', zip, kind);
  env.SHA = 'a'.repeat(40);
  pack('same');
  run('python3', '-I', '-m', 'zipfile', '-e', 'files.zip', 'extension');
  git('add', 'extension');
  git('commit', '-m', 'base');
  env.GITHUB_SHA = git('rev-parse', 'HEAD');
  git('push', 'origin', 'main');
  env.SHA = target;
  const check = () => {
    write('output', '');
    run('python3', '-I', script, 'check');
    return read('output');
  };
  const publish = (kind = 'new') => {
    pack(kind);
    // Each writer starts from a clean checkout of main.
    git('read-tree', 'HEAD');
    run('python3', '-I', script, 'publish');
  };
  const head = () => git('ls-remote', 'origin', 'refs/heads/' + branch).split(/\s/)[0];
  return { git, env, read, write, check, publish, head, issue: () => JSON.parse(read('issues'))[0].body };
}

test('the daily jobs only run on main, one run at a time, with explicit permissions and no caches', () => {
  const yaml = readFileSync(new URL('../../.github/workflows/wa-js-updates.yml', import.meta.url), 'utf8');
  assert.match(yaml, /^concurrency: wa-js-updates$/m);
  assert.doesNotMatch(yaml, /cancel-in-progress\s*:/);
  const [, build, publish] = yaml.split(/^  (?:build|publish):\n/m);
  for (const job of [build, publish]) {
    assert.match(job, /^    if: (?:>-\n      \$\{\{ !cancelled\(\) && )?github\.ref == 'refs\/heads\/main'(?: &&|$)/m);
    assert.match(job, /^    cache-mode: none$/m);
  }
  const permissions = job => job.match(/^    permissions:\n((?:      .+\n)+)/m)[1].trim().split(/\n +/);
  assert.deepEqual(permissions(build), ['contents: read']);
  assert.deepEqual(permissions(publish), ['contents: write', 'issues: write', 'pull-requests: write', 'actions: write']);
  assert.match(build, /persist-credentials: false/);
  assert.match(build, /package-manager-cache: false/);
  assert.doesNotMatch(yaml, /actions\/cache@|\bsecrets\./);
  assert.doesNotMatch(publish, /npm (ci|install)|setup-node/);
  assert.deepEqual([...yaml.matchAll(/uses: (\S+)/g)].map(m => m[1]), [
    'actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803',
    'actions/setup-node@249970729cb0ef3589644e2896645e5dc5ba9c38',
    'actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02',
    'actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803',
  ]);
});

test('skip the recorded SHA and a rebuild changing only the record', t => {
  const f = setup(t);
  f.env.SHA = 'a'.repeat(40);
  assert.equal(f.check(), '');
  f.env.SHA = target;
  f.publish('same');
  assert.equal(f.head(), '');
  assert.doesNotMatch(f.read('calls'), / -f |workflow run/);
});

test('one commit on main, one Issue and PR, no repeated proposal, then refresh on a new SHA', t => {
  const f = setup(t);
  assert.equal(f.check(), `sha=${target}\nproposed=\nbuild=true\n`);
  f.publish();
  const first = f.head();
  assert.equal(f.git('rev-parse', first + '^'), f.env.GITHUB_SHA);
  assert.equal(f.check(), `sha=${target}\nproposed=${first}\n`);
  f.env.PROPOSED = first;
  f.publish();
  assert.equal(f.read('dispatch'), 'ci\n');
  f.env.PROPOSED = '';
  f.env.SHA = next;
  f.publish();
  assert.notEqual(f.head(), first);
  assert.equal(f.git('rev-parse', f.head() + '^'), f.env.GITHUB_SHA);
  assert.equal(f.read('dispatch'), 'ci\nci\n');
  const [pr] = JSON.parse(f.read('prs'));
  assert.match(pr.title, /\(Closes #7\)/);
  assert.ok(pr.body.includes('compare/' + 'a'.repeat(40) + '...' + next));
  assert.match(pr.body, /--verify/);
  assert.match(pr.body, /real WhatsApp Web/);
  assert.match(f.issue(), /pull\/9/);
});

test('resume a prepared branch once and leave a closed PR alone after publication', t => {
  const f = setup(t);
  f.env.INTERRUPT = '1';
  assert.throws(() => f.publish(), /Interrupted before CI dispatch/);
  const head = f.head();
  assert.match(f.issue(), /Prepared WA-JS/);
  assert.equal(f.check(), `sha=${target}\nproposed=${head}\n`);

  delete f.env.INTERRUPT;
  f.env.GITHUB_RUN_ID = '2';
  f.env.PROPOSED = head;
  f.publish();
  assert.equal(f.head(), head);
  assert.equal(f.read('dispatch'), 'ci\n');
  assert.match(JSON.parse(f.read('prs'))[0].body, /actions\/runs\/1\)/);
  assert.match(f.issue(), /ready for review/);

  f.write('prs', '[]');
  f.publish();
  assert.equal(f.read('prs'), '[]');
  assert.equal(f.read('dispatch'), 'ci\n');
});

test('leave a human commit alone even when it retains the proposed source record', t => {
  const f = setup(t);
  f.publish();
  const human = f.git('commit-tree', f.head() + '^{tree}', '-p', f.head(), '-m', 'personal change');
  f.git('push', 'origin', human + ':refs/heads/' + branch);
  assert.match(f.check(), /proposed=[a-f0-9]{40}/);
  f.env.PROPOSED = human;
  f.publish();
  assert.equal(f.head(), human);
  assert.match(f.issue(), /left untouched/);
  assert.equal(f.read('dispatch'), 'ci\n');
});

test('a change between reading the branch and pushing wins the lease', t => {
  const f = setup(t);
  f.publish();
  const human = f.git('commit-tree', 'HEAD^{tree}', '-p', f.head(), '-m', 'personal change');
  f.git('push', 'origin', human + ':refs/heads/other');
  f.env.RACE = human;
  f.env.SHA = next;
  f.publish();
  assert.equal(f.head(), human);
  assert.match(f.issue(), /changed while preparing/);
  assert.equal(f.read('dispatch'), 'ci\n');
});

test('PR creation refused leaves a manual link and still starts CI', t => {
  const f = setup(t);
  f.env.REFUSE = '1';
  f.publish();
  assert.match(f.issue(), /compare\/main\.\.\.automation\/wa-js-update\?.*title=.*%28Closes\+%237%29/);
  assert.equal(f.read('dispatch'), 'ci\n');
});

test('reject hostile ZIPs, bad records and commits outside main before any write', t => {
  const f = setup(t);
  for (const kind of ['extra', 'link', 'large', 'checksum', 'commit', 'version', 'repository', 'field', 'duplicate', 'diverged']) {
    if (kind === 'diverged') f.env.STATUS = 'diverged';
    assert.throws(() => f.publish(kind), /ValueError/, kind);
  }
  assert.equal(f.head(), '');
  assert.doesNotMatch(f.read('calls'), / -f |workflow run/);
});

test('conflict, build and test failures refresh the same bot Issue with only a step and run link', t => {
  const f = setup(t);
  for (const [failure, reason] of [['conflict', 'cherry-pick conflict'], ['build', 'WA-JS build'], ['tests', 'npm test']]) {
    f.env.FAILURE = failure;
    f.publish();
    assert.ok(f.issue().includes(reason));
    assert.match(f.issue(), /actions\/runs\/1/);
  }
  assert.equal(f.head(), '');
  assert.equal(f.read('calls').match(/issues\/7 -X PATCH/g).length, 2);
});

for (const point of ['before', 'after', 'save']) {
  test(point === 'save' ? 'recover a failed Issue save without repeating CI' : 'recover from an interruption ' + point + ' the push', t => {
    const f = setup(t);
    f.publish();
    const old = f.head();
    f.env.SHA = next;
    f.env.STOP = point;
    f.write('remote.git/hooks/pre-receive', '#!/bin/sh\nread old new ref\necho "$new" > intended\n[ "$STOP" != before ]\n');
    f.write('remote.git/hooks/post-receive', '#!/bin/sh\ntouch pushed\n');
    assert.throws(() => f.publish(), /pre-receive hook declined|Interrupted after push|Issue save failed after push/);
    const intended = f.read('remote.git/intended').trim();
    assert.ok(f.issue().includes(old) && f.issue().includes(intended));
    assert.equal(f.head(), point === 'before' ? old : intended);
    delete f.env.STOP;
    f.env.PROPOSED = f.check().match(/proposed=(.*)/)[1];
    f.publish();
    assert.notEqual(f.head(), old);
    if (point !== 'before') assert.equal(f.head(), intended);
    assert.equal(f.read('dispatch'), 'ci\nci\n');
    assert.ok(f.issue().includes(f.head()));
    assert.match(f.issue(), /ready for review/);
    assert.ok(f.read('prs').includes(next));
  });
}

for (const deleted of [true, false]) {
  test('respect a closed PR with the branch ' + (deleted ? 'deleted' : 'kept'), t => {
    const f = setup(t);
    f.publish();
    const [pr] = JSON.parse(f.read('prs'));
    f.write('prs', JSON.stringify([{ ...pr, state: 'closed', merged_at: null, head: { sha: f.head() } }]));
    if (deleted) f.git('push', 'origin', ':refs/heads/' + branch);
    f.env.PROPOSED = f.check().match(/proposed=(.*)/)[1];
    f.publish();
    assert.equal(f.read('dispatch'), 'ci\n');
    assert.equal(JSON.parse(f.read('prs'))[0].state, 'closed');
    if (deleted) assert.equal(f.head(), '');
    f.env.PROPOSED = '';
    f.env.SHA = next;
    f.publish();
    assert.equal(JSON.parse(f.read('prs'))[0].state, 'open');
    assert.ok(f.read('prs').includes(next));
  });
}

test('a failed build does not count as a proposal', t => {
  const f = setup(t);
  f.env.FAILURE = 'build';
  f.publish();
  delete f.env.FAILURE;
  f.publish();
  assert.ok(f.read('prs').includes(target));
});

test('preserve human edits to both bodies, the PR title and the closing line', t => {
  const f = setup(t);
  f.publish();
  for (const path of ['prs', 'issues']) {
    const [item] = JSON.parse(f.read(path));
    item.body = 'Notes above\n' + item.body.replace('Closes #7', 'Related to #7') + '\nNotes below';
    if (path === 'prs') item.title = 'Reviewer title';
    f.write(path, JSON.stringify([item]));
  }
  f.env.SHA = next;
  f.publish();
  for (const path of ['prs', 'issues']) {
    const [item] = JSON.parse(f.read(path));
    assert.ok(item.body.startsWith('Notes above\n') && item.body.endsWith('\nNotes below'));
    assert.ok(item.body.includes(next));
    assert.match(item.body, /Approve workflows to run/);
    if (path === 'prs') {
      assert.equal(item.title, 'Reviewer title');
      assert.match(item.body, /Related to #7/);
      assert.doesNotMatch(item.body, /Closes #7/);
    }
  }
});

test('leave a PR without the managed section untouched', t => {
  const f = setup(t);
  f.publish();
  const [pr] = JSON.parse(f.read('prs'));
  const edited = JSON.stringify([{ ...pr, title: 'Manual title', body: 'Manual description' }]);
  f.write('prs', edited);
  f.env.SHA = next;
  f.publish();
  assert.equal(f.read('prs'), edited);
  assert.doesNotMatch(f.read('calls'), /pulls\/9 -X PATCH/);
});

test('an older rerun cannot roll the proposal back', t => {
  const f = setup(t);
  f.env.SHA = next;
  f.publish();
  const latest = [f.head(), f.issue(), f.read('prs'), f.read('dispatch')];
  f.env.SHA = target;
  f.publish();
  assert.deepEqual([f.head(), f.issue(), f.read('prs'), f.read('dispatch')], latest);
  assert.ok(f.read('calls').includes('/compare/' + next + '...' + target));
});

test('verify the exact commit against WA-JS main before publication', t => {
  const f = setup(t);
  f.env.STATUS = 'behind';
  assert.throws(() => f.publish(), /not on WA-JS main/);
  assert.ok(f.read('calls').includes('repos/wppconnect-team/wa-js/compare/' + target + '...main'));
  assert.equal(f.head(), '');
  f.env.STATUS = 'identical';
  f.publish();
  assert.ok(f.head());
});
