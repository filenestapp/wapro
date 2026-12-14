import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const desktopDirectory = path.resolve(scriptDirectory, '..');
const applicationName = 'WA Pro Dev';
const bundleIdentifier = 'ai.wapro.desktop.dev';
const architecture = normalizeArchitecture(process.arch);
const applicationPath = path.join(
  desktopDirectory,
  'release',
  'dev',
  `mac-${architecture}`,
  `${applicationName}.app`
);
const executablePath = path.join(
  applicationPath,
  'Contents',
  'MacOS',
  applicationName
);

if (process.platform !== 'darwin') {
  throw new Error('The development app restart command is supported only on macOS.');
}

console.info(`Restarting ${applicationName} for macOS ${architecture}.`);
stopApplication();
runCommand(process.platform === 'win32' ? 'npm.cmd' : 'npm', [
  'run',
  'pack:dev',
]);

if (!existsSync(applicationPath)) {
  throw new Error(`The packaged development application is missing: ${applicationPath}`);
}

runCommand('open', ['-n', applicationPath]);
waitForApplicationToStart();
console.info(`Started ${applicationPath}.`);

function stopApplication() {
  spawnSync('osascript', [
    '-e',
    `tell application id "${bundleIdentifier}" to quit`,
  ], {
    stdio: 'ignore',
  });

  if (waitForProcessToExit(5_000)) {
    return;
  }

  spawnSync('pkill', ['-TERM', '-f', executablePath], {
    stdio: 'ignore',
  });
  if (!waitForProcessToExit(5_000)) {
    throw new Error(`Unable to stop the running ${applicationName} process.`);
  }
}

function waitForApplicationToStart() {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (isApplicationRunning()) {
      return;
    }
    wait(250);
  }
  throw new Error(`${applicationName} did not start within 10 seconds.`);
}

function waitForProcessToExit(timeoutMilliseconds) {
  const deadline = Date.now() + timeoutMilliseconds;
  while (Date.now() < deadline) {
    if (!isApplicationRunning()) {
      return true;
    }
    wait(250);
  }
  return !isApplicationRunning();
}

function isApplicationRunning() {
  const result = spawnSync('pgrep', ['-f', `^${escapeRegularExpression(executablePath)}$`], {
    stdio: 'ignore',
  });
  return result.status === 0;
}

function runCommand(command, argumentsList) {
  console.info(`\n> ${command} ${argumentsList.join(' ')}`);
  const result = spawnSync(command, argumentsList, {
    cwd: desktopDirectory,
    env: process.env,
    stdio: 'inherit',
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`${command} exited with status ${result.status}.`);
  }
}

function normalizeArchitecture(value) {
  if (value === 'x64' || value === 'arm64') {
    return value;
  }
  throw new Error(`Unsupported macOS architecture: ${value}.`);
}

function escapeRegularExpression(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function wait(milliseconds) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
}
