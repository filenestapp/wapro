import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

test('release publisher uploads artifacts and finalizes the release', async () => {
  const releaseDirectory = await mkdtemp(
    path.join(os.tmpdir(), 'wa-pro-release-')
  );
  const packageJson = JSON.parse(
    await readFile(
      path.resolve(import.meta.dirname, '../package.json'),
      'utf8'
    )
  );
  const version = packageJson.version;
  const zipName = `WA Pro-${version}-mac-arm64.zip`;
  const dmgName = `WA Pro-${version}-mac-arm64.dmg`;
  const blockmapName = `${zipName}.blockmap`;
  const uploads = new Map();
  let publishedRelease = null;
  let publishedVersion = '0.0.1';
  const feedRequests = [];

  await Promise.all([
    writeFile(path.join(releaseDirectory, zipName), 'zip-content'),
    writeFile(path.join(releaseDirectory, dmgName), 'dmg-content'),
    writeFile(path.join(releaseDirectory, blockmapName), 'blockmap-content'),
    writeFile(
      path.join(releaseDirectory, 'latest-mac.yml'),
      [
        `version: ${version}`,
        'files:',
        `  - url: "${zipName}"`,
        '    sha512: ignored-by-publisher',
        '    size: 11',
        `  - url: "${dmgName}"`,
        '    sha512: ignored-by-publisher',
        '    size: 11',
        `path: "${zipName}"`,
        'sha512: ignored-by-publisher',
        'releaseDate: "2026-07-28T08:00:00.000Z"',
        '',
      ].join('\n')
    ),
  ]);

  const server = createServer(async (request, response) => {
    const requestURL = new URL(
      request.url,
      `http://${request.headers.host}`
    );
    if (request.method === 'PUT' && requestURL.pathname.startsWith('/upload/')) {
      const chunks = [];
      for await (const chunk of request) {
        chunks.push(chunk);
      }
      uploads.set(
        decodeURIComponent(requestURL.pathname.slice('/upload/'.length)),
        Buffer.concat(chunks)
      );
      response.writeHead(200);
      response.end();
      return;
    }

    if (request.method === 'GET') {
      feedRequests.push(requestURL.pathname);
      response.end(`version: ${publishedVersion}\n`);
      return;
    }

    const body = await readRequestJSON(request);
    if (
      request.method === 'POST' &&
      requestURL.pathname === '/admin/desktop-updates/releases'
    ) {
      assert.equal(request.headers['x-admin-api-key'], 'test-api-key');
      const address = server.address();
      const baseURL = `http://127.0.0.1:${address.port}`;
      responseJSON(response, {
        code: 0,
        data: {
          release: body,
          uploads: body.artifacts.map((artifact) => ({
            name: artifact.name,
            objectKey: `desktop-updates/stable/${artifact.name}`,
            url: `${baseURL}/upload/${encodeURIComponent(artifact.name)}`,
            headers: {
              'Content-Type': artifact.contentType,
              'Content-Md5': artifact.md5,
            },
            expiresAt: '2026-07-28T09:00:00Z',
          })),
        },
      });
      return;
    }

    if (
      request.method === 'POST' &&
      requestURL.pathname ===
        `/admin/desktop-updates/releases/${version}/publish`
    ) {
      publishedRelease = body;
      responseJSON(response, {
        code: 0,
        data: body,
      });
      return;
    }

    response.writeHead(404);
    response.end();
  });

  try {
    await new Promise((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    const environment = {
      WA_PRO_UPDATE_URL: `http://127.0.0.1:${address.port}/stable/`,
      WA_PRO_UPDATE_API_URL:
        `http://127.0.0.1:${address.port}/admin/desktop-updates`,
      WA_PRO_UPDATE_API_KEY: 'test-api-key',
      WA_PRO_UPDATE_RELEASE_DIR: releaseDirectory,
      WA_PRO_UPDATE_PLATFORM: 'mac',
    };
    const result = await runPublisher(environment);

    assert.equal(result.code, 0, result.stderr);
    assert.ok(result.stdout.includes(`Published WA Pro ${version}`));
    assert.equal(publishedRelease.platform, 'mac');
    assert.deepEqual(
      [...uploads.keys()].sort(),
      [blockmapName, dmgName, zipName].sort()
    );
    assert.equal(uploads.get(zipName).toString(), 'zip-content');
    assert.equal(publishedRelease.primaryArtifact, zipName);
    assert.equal(publishedRelease.artifacts.length, 3);
    assert.equal(
      publishedRelease.artifacts.find(
        (artifact) => artifact.name === blockmapName
      ).includeInMetadata,
      false
    );

    assert.deepEqual(feedRequests, ['/stable/latest-mac.yml']);

    uploads.clear();
    publishedVersion = version;
    const repeated = await runPublisher(environment);
    assert.notEqual(repeated.code, 0);
    assert.match(repeated.stderr, /is not newer than the published/);
    assert.equal(uploads.size, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(releaseDirectory, { recursive: true, force: true });
  }
});

async function readRequestJSON(request) {
  const chunks = [];
  for await (const chunk of request) {
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function responseJSON(response, payload) {
  response.writeHead(200, {
    'Content-Type': 'application/json',
  });
  response.end(JSON.stringify(payload));
}

async function runPublisher(environment) {
  const child = spawn(
    process.execPath,
    ['scripts/publish-update.mjs'],
    {
      cwd: path.resolve(import.meta.dirname, '..'),
      env: {
        ...process.env,
        ...environment,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => {
    stdout += chunk;
  });
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  const code = await new Promise((resolve) => {
    child.once('close', resolve);
  });
  return { code, stdout, stderr };
}
