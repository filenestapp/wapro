import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const desktopDirectory = path.resolve(scriptDirectory, '..');
const extensionVersionPath = path.resolve(
  desktopDirectory,
  '../extension/dist/version.json'
);
const packagePath = path.join(desktopDirectory, 'package.json');
const lockPath = path.join(desktopDirectory, 'package-lock.json');

const extensionVersion = JSON.parse(
  await readFile(extensionVersionPath, 'utf8')
);
const packageJson = JSON.parse(await readFile(packagePath, 'utf8'));
const packageLock = JSON.parse(await readFile(lockPath, 'utf8'));

if (!/^\d+\.\d+\.\d+$/.test(extensionVersion.version)) {
  throw new Error(
    `Extension version must use MAJOR.MINOR.PATCH: ${extensionVersion.version}`
  );
}

packageJson.version = extensionVersion.version;
packageLock.version = extensionVersion.version;
packageLock.packages[''].version = extensionVersion.version;

await Promise.all([
  writeFile(packagePath, `${JSON.stringify(packageJson, null, 2)}\n`, 'utf8'),
  writeFile(lockPath, `${JSON.stringify(packageLock, null, 2)}\n`, 'utf8'),
]);

console.info(
  `Synchronized desktop version ${extensionVersion.version} from the ${extensionVersion.environment} extension build.`
);
