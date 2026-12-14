import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const defaultContentDirectory = resolve(scriptDirectory, '../content');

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
      licensePath: null,
    };
  }

  throw new Error(
    `No WA-JS bundle is available. Expected the checked-in fallback at ${fallbackBundlePath}.`
  );
}

export function syncFallbackWaJsBundle(
  source,
  { contentDirectory = defaultContentDirectory } = {}
) {
  if (source.kind !== 'local') {
    return false;
  }

  copyFileSync(source.bundlePath, resolve(contentDirectory, 'wapro.js'));
  if (source.licensePath && existsSync(source.licensePath)) {
    copyFileSync(
      source.licensePath,
      resolve(contentDirectory, 'wppconnect-wa.js.LICENSE.txt')
    );
  }

  return true;
}
