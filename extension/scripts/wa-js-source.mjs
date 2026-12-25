import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const defaultContentDirectory = resolve(scriptDirectory, '../content');
const waJsVendorDirectory = resolve(scriptDirectory, '../vendor/wa-js');

export function resolveLocalWaJsProject({
  buildScript,
  environment = process.env,
} = {}) {
  const configuredDirectory = environment.WA_JS_SOURCE_DIR?.trim();
  if (!configuredDirectory) {
    return null;
  }

  const projectDirectory = resolve(configuredDirectory);
  const packageJsonPath = resolve(projectDirectory, 'package.json');
  if (!existsSync(packageJsonPath)) {
    return null;
  }

  const packageMetadata = JSON.parse(readFileSync(packageJsonPath, 'utf8'));
  if (
    packageMetadata.name !== '@wppconnect/wa-js' ||
    (buildScript && !packageMetadata.scripts?.[buildScript])
  ) {
    return null;
  }

  return {
    distDirectory: resolve(projectDirectory, 'dist'),
    packageMetadata,
    projectDirectory,
  };
}

export function resolveWaJsSource({
  contentDirectory = defaultContentDirectory,
  environment = process.env,
} = {}) {
  const localProject = resolveLocalWaJsProject({ environment });
  if (localProject) {
    const localBundlePath = resolve(
      localProject.distDirectory,
      'wppconnect-wa.js'
    );
    if (existsSync(localBundlePath)) {
      return {
        bundlePath: localBundlePath,
        kind: 'local',
        licensePath: resolve(
          localProject.distDirectory,
          'wppconnect-wa.js.LICENSE.txt'
        ),
      };
    }
  }

  const fallbackBundlePath = resolve(contentDirectory, 'wapro.js');
  if (existsSync(fallbackBundlePath)) {
    return {
      bundlePath: fallbackBundlePath,
      kind: 'fallback',
      licensePath: resolve(contentDirectory, 'wppconnect-wa.js.LICENSE.txt'),
    };
  }

  throw new Error(
    `No WA-JS bundle is available. Expected the checked-in fallback at ${fallbackBundlePath}.`
  );
}

/** Copies the bundle and the license texts it has to ship with into a build output directory. */
export function copyWaJsBundle(source, targetDirectory) {
  mkdirSync(targetDirectory, { recursive: true });
  copyFileSync(source.bundlePath, resolve(targetDirectory, 'wapro.js'));
  copyFileSync(source.licensePath, resolve(targetDirectory, 'wppconnect-wa.js.LICENSE.txt'));
  for (const name of ['LICENSE', 'NOTICE', 'THIRD-PARTY-LICENSES']) {
    copyFileSync(resolve(waJsVendorDirectory, name), resolve(targetDirectory, `wa-js.${name}`));
  }
}
