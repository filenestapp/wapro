import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform === 'darwin') {
  const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
  const channel = process.argv[2] === 'development'
    ? 'development'
    : 'production';
  const productName = channel === 'development' ? 'WA Pro Dev' : 'WA Pro';
  const outputDirectory = channel === 'development' ? 'dev' : 'prod';
  const releaseDirectory = path.resolve(
    scriptDirectory,
    `../release/${outputDirectory}`
  );
  const appPaths = readdirSync(releaseDirectory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith('mac'))
    .map((entry) => path.join(releaseDirectory, entry.name, `${productName}.app`))
    .filter((candidatePath) => existsSync(candidatePath));

  if (appPaths.length === 0) {
    throw new Error(
      'No unpacked macOS applications were found for local signing.'
    );
  }

  for (const appPath of appPaths) {
    execFileSync(
      'codesign',
      ['--deep', '--force', '--sign', '-', appPath],
      { stdio: 'inherit' }
    );
    execFileSync(
      'codesign',
      ['--verify', '--deep', '--strict', '--verbose=2', appPath],
      { stdio: 'inherit' }
    );

    console.info(`Applied and verified a local ad-hoc signature at ${appPath}`);
  }
}
