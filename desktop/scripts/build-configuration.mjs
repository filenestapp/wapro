const platformAliases = {
  darwin: 'mac',
  mac: 'mac',
  win32: 'windows',
  win: 'windows',
  windows: 'windows',
  linux: 'linux',
};

const platformArchitectures = {
  mac: ['x64', 'arm64', 'universal'],
  windows: ['x64', 'arm64', 'ia32'],
  linux: ['x64', 'arm64'],
};

const builderPlatformFlags = {
  mac: '--mac',
  windows: '--win',
  linux: '--linux',
};

export function resolveBuildConfiguration({
  requestedPlatform = 'current',
  requestedArchitecture = 'current',
  hostPlatform = process.platform,
  hostArchitecture = process.arch,
} = {}) {
  const platform = normalizePlatform(
    requestedPlatform === 'current' ? hostPlatform : requestedPlatform
  );
  const supportedArchitectures = platformArchitectures[platform];
  let architectures;

  if (requestedArchitecture === 'all') {
    architectures = [...supportedArchitectures];
  } else {
    const architecture =
      requestedArchitecture === 'current'
        ? normalizeHostArchitecture(hostArchitecture)
        : requestedArchitecture;
    if (!supportedArchitectures.includes(architecture)) {
      throw new Error(
        `Unsupported ${platform} architecture: ${architecture}. ` +
          `Expected one of ${supportedArchitectures.join(', ')}, or all.`
      );
    }
    architectures = [architecture];
  }

  return {
    platform,
    architectures,
    builderArguments: [
      builderPlatformFlags[platform],
      ...architectures.map((architecture) => `--${architecture}`),
    ],
  };
}

export function normalizePlatform(value) {
  const normalized = platformAliases[String(value).toLowerCase()];
  if (!normalized) {
    throw new Error(
      `Unsupported desktop platform: ${value}. Expected mac, windows, or linux.`
    );
  }
  return normalized;
}

function normalizeHostArchitecture(value) {
  if (value === 'x32') {
    return 'ia32';
  }
  return value;
}

export const supportedBuildMatrix = Object.freeze({
  mac: Object.freeze([...platformArchitectures.mac]),
  windows: Object.freeze([...platformArchitectures.windows]),
  linux: Object.freeze([...platformArchitectures.linux]),
});
