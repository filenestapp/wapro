import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const desktopDirectory = path.resolve(scriptDirectory, '..');
const sharedArguments = process.argv.slice(2);

rejectConflictingArguments(sharedArguments);
runRelease(['--platform=mac', '--publish', ...sharedArguments]);
runRelease(['--platform=windows', '--no-increment', '--publish', ...sharedArguments]);

function runRelease(argumentsList) {
  console.info(`\n> ${process.execPath} scripts/release.mjs ${argumentsList.join(' ')}`);
  const result = spawnSync(process.execPath, ['scripts/release.mjs', ...argumentsList], {
    cwd: desktopDirectory,
    env: process.env,
    stdio: 'inherit',
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`Release command exited with status ${result.status}.`);
  }
}

function rejectConflictingArguments(argumentsList) {
  const conflicts = argumentsList.filter((argument) => {
    return argument === '--publish' ||
      argument === '--publish-only' ||
      argument === '--no-increment' ||
      argument === '--skip-signing' ||
      argument.startsWith('--platform=') ||
      argument.startsWith('--channel=');
  });
  if (conflicts.length > 0) {
    throw new Error(
      `release:all controls platform, channel, publishing, and version increment. ` +
        `Remove: ${conflicts.join(', ')}.`
    );
  }
}
