import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveBuildConfiguration } from './build-configuration.mjs';
import { cleanReleaseOutput } from './release-output-cleanup.mjs';
import { loadStoreBuildConfiguration } from './validate-store-build.mjs';
import { validateUpdateReleaseEnvironment } from './validate-update-release.mjs';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const desktopDirectory = path.resolve(scriptDirectory, '..');
const [
  channel = 'production',
  outputKind = 'dir',
  requestedPlatform = 'current',
  requestedArchitecture = 'current',
] = process.argv.slice(2);
const skipSigning = process.argv.includes('--skip-signing');
const unifiedArtifact = process.argv.includes('--unified');

if (!['development', 'production'].includes(channel)) {
  throw new Error(`Unsupported desktop channel: ${channel}`);
}

if (!['dir', 'dist', 'store', 'update'].includes(outputKind)) {
  throw new Error(`Unsupported output kind: ${outputKind}`);
}

if (channel === 'development' && outputKind === 'update') {
  throw new Error('Development builds do not publish automatic updates.');
}

const buildConfiguration = resolveBuildConfiguration({
  requestedPlatform,
  requestedArchitecture,
});

if (skipSigning && buildConfiguration.platform !== 'mac') {
  throw new Error('--skip-signing is supported only for macOS builds.');
}

if (skipSigning && outputKind === 'update') {
  throw new Error('--skip-signing requires a non-update macOS output.');
}

const isStoreBuild = outputKind === 'store';
if (
  isStoreBuild &&
  (channel !== 'production' || buildConfiguration.platform !== 'windows')
) {
  throw new Error(
    'Microsoft Store packages are supported only for production Windows builds.'
  );
}

const isDevelopment = channel === 'development';
const productName = isDevelopment ? 'WA Pro Dev' : 'WA Pro';
const appId = isDevelopment ? 'ai.wapro.desktop.dev' : 'ai.wapro.desktop';
const outputDirectory = isStoreBuild
  ? 'release/store'
  : isDevelopment
    ? 'release/dev'
    : 'release/prod';
if (
  unifiedArtifact &&
  !(
    (buildConfiguration.platform === 'mac' &&
      buildConfiguration.architectures.length === 1 &&
      buildConfiguration.architectures[0] === 'universal') ||
    (buildConfiguration.platform === 'windows' &&
      buildConfiguration.architectures.length === 1 &&
      buildConfiguration.architectures[0] === 'x64')
  )
) {
  throw new Error(
    '--unified requires mac universal or Windows x64 as the only target architecture.'
  );
}

const artifactName = isStoreBuild
  ? '${productName}-${version}-win-store-${arch}.${ext}'
  : unifiedArtifact
    ? '${productName}-${version}-${os}.${ext}'
  : '${productName}-${version}-${os}-${arch}.${ext}';
const absoluteOutputDirectory = path.join(
  desktopDirectory,
  outputDirectory
);
const builderPath = path.join(
  desktopDirectory,
  'node_modules/.bin/electron-builder'
);
const builderArguments = [
  `--config.appId=${appId}`,
  `--config.productName=${productName}`,
  `--config.directories.output=${outputDirectory}`,
  `--config.extraMetadata.waProChannel=${channel}`,
  `--config.extraMetadata.waProDistribution=${
    isStoreBuild ? 'microsoft-store' : 'direct'
  }`,
  `--config.artifactName=${artifactName}`,
  ...buildConfiguration.builderArguments,
];

if (outputKind === 'dir') {
  builderArguments.push('--dir');
}

if (outputKind === 'update') {
  const validatedUpdaterUrl = validateUpdateReleaseEnvironment({
    requirePublishing: false,
    targetPlatform: buildConfiguration.platform,
  });

  builderArguments.push(
    '--publish=never',
    '--config.publish.provider=generic',
    `--config.publish.url=${validatedUpdaterUrl}`
  );
}

if (isStoreBuild) {
  const storeConfiguration = loadStoreBuildConfiguration();
  builderArguments.push(
    '--config.directories.buildResources=resources',
    '--config.win.target=appx',
    `--config.appx.identityName=${storeConfiguration.identityName}`,
    `--config.appx.publisher=${storeConfiguration.publisher}`,
    `--config.appx.publisherDisplayName=${storeConfiguration.publisherDisplayName}`,
    `--config.appx.applicationId=${storeConfiguration.applicationId}`,
    `--config.appx.displayName=${storeConfiguration.displayName}`,
    '--config.appx.languages=en-US',
    '--config.appx.backgroundColor=transparent',
    '--config.appx.showNameOnTiles=true',
    '--config.appx.electronUpdaterAware=false'
  );
}

const childEnvironment = { ...process.env };
if (isDevelopment) {
  // Keep the ID out of command arguments and the builder's logged configuration.
  builderArguments.push('--config.beforePack=./scripts/dev-google-config.cjs');
  delete childEnvironment.GOOGLE_OAUTH_DESKTOP_CLIENT_SECRET;
}
if (outputKind !== 'update' || skipSigning) {
  childEnvironment.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
}
if (skipSigning) {
  builderArguments.push('--config.mac.notarize=false');
}

const removedBeforeBuild = cleanReleaseOutput({
  outputDirectory: absoluteOutputDirectory,
  platform: buildConfiguration.platform,
  productName,
});
if (removedBeforeBuild.length > 0) {
  console.info(
    `Removed ${removedBeforeBuild.length} stale ` +
      `${buildConfiguration.platform} build output(s).`
  );
}

const result = spawnSync(builderPath, builderArguments, {
  cwd: desktopDirectory,
  env: childEnvironment,
  stdio: 'inherit',
});

if (result.error) {
  throw result.error;
}

if (result.status !== 0) {
  throw new Error(`electron-builder exited with status ${result.status}.`);
}

if (outputKind !== 'dir') {
  const removedAfterBuild = cleanReleaseOutput({
    outputDirectory: absoluteOutputDirectory,
    platform: buildConfiguration.platform,
    productName,
    removeArtifacts: false,
  });
  if (removedAfterBuild.length > 0) {
    console.info(
      `Removed ${removedAfterBuild.length} unpacked ` +
        `${buildConfiguration.platform} build director` +
        `${removedAfterBuild.length === 1 ? 'y' : 'ies'}.`
    );
  }
}

console.info(
  `Built the ${channel} ${buildConfiguration.platform} ` +
    `${buildConfiguration.architectures.join(', ')} desktop ${outputKind} ` +
    `${skipSigning ? 'without signing or notarization ' : ''}` +
    `${unifiedArtifact ? 'as a unified artifact ' : ''}` +
    `output in ${outputDirectory}.`
);
