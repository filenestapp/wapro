import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { normalizePlatform, resolveBuildConfiguration } from './build-configuration.mjs';
import { validateUpdateReleaseEnvironment } from './validate-update-release.mjs';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const desktopDirectory = path.resolve(scriptDirectory, '..');

export function parseReleaseArguments(argv) {
  const options = {
    architecture: 'all',
    channel: 'production',
    environmentFile: null,
    incrementVersion: true,
    platform: 'current',
    publish: false,
    publishOnly: false,
    releaseDirectory: null,
    releaseNotes: null,
    releaseNotesFile: null,
    showHelp: false,
    skipSigning: false,
  };

  for (const argument of argv) {
    if (argument === '--publish') {
      options.publish = true;
      continue;
    }
    if (argument === '--publish-only') {
      options.publish = true;
      options.publishOnly = true;
      options.incrementVersion = false;
      continue;
    }
    if (argument === '--no-increment') {
      options.incrementVersion = false;
      continue;
    }
    if (argument === '--skip-signing') {
      options.skipSigning = true;
      options.incrementVersion = false;
      continue;
    }
    if (argument === '--help' || argument === '-h') {
      options.showHelp = true;
      continue;
    }

    const [name, value] = splitOption(argument);
    if (name === '--channel') {
      options.channel = value;
    } else if (name === '--platform') {
      options.platform = value;
    } else if (name === '--arch') {
      options.architecture = value;
    } else if (name === '--notes') {
      options.releaseNotes = value;
    } else if (name === '--notes-file') {
      options.releaseNotesFile = value;
    } else if (name === '--release-dir') {
      options.releaseDirectory = value;
    } else if (name === '--env-file') {
      options.environmentFile = value;
    } else {
      throw new Error(`Unsupported release option: ${argument}`);
    }
  }

  if (!['development', 'production'].includes(options.channel)) {
    throw new Error('--channel must be development or production.');
  }
  if (options.channel === 'development' && options.publish) {
    throw new Error('Development builds cannot be published to the automatic-update feed.');
  }
  if (options.releaseNotes && options.releaseNotesFile) {
    throw new Error('Use either --notes or --notes-file, not both.');
  }
  if (options.publishOnly && !options.releaseDirectory) {
    throw new Error('--publish-only requires --release-dir.');
  }
  if (options.releaseDirectory && !options.publishOnly) {
    throw new Error('--release-dir can only be used with --publish-only.');
  }
  if (
    options.skipSigning &&
    options.platform !== 'mac' &&
    options.platform !== 'current'
  ) {
    throw new Error('--skip-signing is supported only for macOS builds.');
  }
  if (options.skipSigning && options.publish) {
    throw new Error('--skip-signing cannot be combined with --publish.');
  }

  return options;
}

export function createReleasePlan(options, { hostPlatform = process.platform, hostArchitecture = process.arch } = {}) {
  const requestedPlatform = options.platform === 'current'
    ? hostPlatform
    : options.platform;
  const buildConfiguration = resolveBuildConfiguration({
    requestedPlatform,
    requestedArchitecture: options.architecture,
    hostPlatform,
    hostArchitecture,
  });

  return {
    ...options,
    architecture: options.architecture,
    platform: normalizePlatform(buildConfiguration.platform),
  };
}

async function main() {
  const options = parseReleaseArguments(process.argv.slice(2));
  if (options.showHelp) {
    printHelp();
    return;
  }

  const plan = createReleasePlan(options);
  const environment = await loadReleaseEnvironment(plan.environmentFile);
  if (plan.releaseNotesFile) {
    environment.WA_PRO_RELEASE_NOTES = (
      await readFile(path.resolve(plan.releaseNotesFile), 'utf8')
    ).trim();
  } else if (plan.releaseNotes !== null) {
    environment.WA_PRO_RELEASE_NOTES = plan.releaseNotes;
  }
  if (plan.releaseDirectory) {
    environment.WA_PRO_UPDATE_RELEASE_DIR = path.resolve(plan.releaseDirectory);
  }

  printPlan(plan);

  if (plan.channel === 'production' && !plan.publishOnly && !plan.skipSigning) {
    validateUpdateReleaseEnvironment({
      environment,
      requirePublishing: plan.publish,
      targetPlatform: plan.platform,
    });
  }

  if (!plan.publishOnly) {
    if (plan.channel === 'production') {
      const extensionVersionArguments = [
        '--prefix',
        '../extension',
        'run',
        'update:version',
        '--',
        'production',
      ];
      if (!plan.incrementVersion) {
        extensionVersionArguments.push('--no-increment');
      }
      runNpm(extensionVersionArguments, environment);
      runNpm(['run', 'prepare:prod'], environment);
      const outputKind = plan.skipSigning ? 'dist' : 'update';
      const buildArguments = [
        'scripts/build-app.mjs',
        'production',
        outputKind,
        plan.platform,
        plan.architecture,
      ];
      if (plan.skipSigning) {
        buildArguments.push('--skip-signing');
      }
      runNode(
        buildArguments,
        environment
      );
    } else {
      runNpm(['run', 'prepare:dev'], environment);
      runNode(
        ['scripts/build-app.mjs', 'development', 'dist', plan.platform, plan.architecture],
        environment
      );
    }
  }

  if (plan.publish) {
    runNode(
      ['scripts/publish-update.mjs', `--platform=${plan.platform}`],
      environment
    );
  }
}

export async function loadReleaseEnvironment(environmentFile, {
  baseEnvironment = process.env,
  defaultEnvironmentFile = path.join(desktopDirectory, '.env.release'),
} = {}) {
  const resolvedEnvironmentFile = path.resolve(
    desktopDirectory,
    environmentFile || defaultEnvironmentFile
  );
  const fileEnvironment = existsSync(resolvedEnvironmentFile)
    ? parseEnvironmentFile(await readFile(resolvedEnvironmentFile, 'utf8'))
    : {};

  if (existsSync(resolvedEnvironmentFile)) {
    console.info(`Loaded local release environment from ${resolvedEnvironmentFile}.`);
  }

  return {
    ...fileEnvironment,
    ...baseEnvironment,
  };
}

export function parseEnvironmentFile(source) {
  const environment = {};
  for (const [index, rawLine] of source.split(/\r?\n/).entries()) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (!match) {
      throw new Error(`Invalid release environment entry on line ${index + 1}.`);
    }
    const [, name, rawValue] = match;
    environment[name] = parseEnvironmentValue(rawValue.trim(), index + 1);
  }
  return environment;
}

function parseEnvironmentValue(rawValue, lineNumber) {
  if (!rawValue) {
    return '';
  }
  const quote = rawValue[0];
  if (quote === '"' || quote === "'") {
    if (rawValue.length < 2 || rawValue.at(-1) !== quote) {
      throw new Error(`Unterminated quoted release environment value on line ${lineNumber}.`);
    }
    return rawValue.slice(1, -1);
  }
  return rawValue.replace(/\s+#.*$/, '').trim();
}

function splitOption(argument) {
  const separatorIndex = argument.indexOf('=');
  if (separatorIndex <= 0) {
    throw new Error(`Expected an option in the form --name=value: ${argument}`);
  }
  const name = argument.slice(0, separatorIndex);
  const value = argument.slice(separatorIndex + 1).trim();
  if (!value) {
    throw new Error(`Option ${name} requires a value.`);
  }
  return [name, value];
}

function runNpm(argumentsList, environment) {
  runCommand(process.platform === 'win32' ? 'npm.cmd' : 'npm', argumentsList, environment);
}

function runNode(argumentsList, environment) {
  runCommand(process.execPath, argumentsList, environment);
}

function runCommand(command, argumentsList, environment) {
  console.info(`\n> ${command} ${argumentsList.join(' ')}`);
  const result = spawnSync(command, argumentsList, {
    cwd: desktopDirectory,
    env: environment,
    stdio: 'inherit',
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`${command} exited with status ${result.status}.`);
  }
}

function printPlan(plan) {
  const action = plan.publishOnly
    ? 'publish existing artifacts'
    : plan.publish
      ? 'build and publish'
      : 'build only';
  console.info(
    `WA Pro release plan: ${action}; channel=${plan.channel}; ` +
      `platform=${plan.platform}; arch=${plan.architecture}; ` +
      `incrementVersion=${plan.incrementVersion}; skipSigning=${plan.skipSigning}.`
  );
}

function printHelp() {
  console.info(`
Usage:
  npm run release -- [options]

Options:
  --channel=production|development  Build channel (default: production)
  --platform=mac|windows|linux      Target platform (default: current host)
  --arch=x64|arm64|ia32|universal|all
                                      Target architecture set (default: all)
  --publish                          Upload update artifacts to R2 and publish metadata
  --publish-only --release-dir=PATH  Publish an existing production release directory
  --no-increment                     Keep the current version for a coordinated second platform build
  --skip-signing                     macOS build only: skip signing and notarization; cannot publish
  --notes="Text"                     Release notes for the update feed
  --notes-file=PATH                  Read release notes from a UTF-8 text file
  --env-file=PATH                    Read local release credentials from a custom env file

Examples:
  npm run release -- --platform=mac --publish --notes="Bug fixes"
  npm run release -- --platform=windows --no-increment --publish
  npm run release -- --platform=mac --skip-signing
  npm run release -- --env-file=../private/wa-pro-release.env --platform=mac --publish
  npm run release -- --channel=development --platform=mac
`);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await main();
}
