export type DesktopPlatform = 'mac' | 'windows';
export type DesktopArchitecture = 'arm64' | 'x64' | 'ia32' | 'universal' | 'unknown';

export type DesktopDevice = {
  platform: DesktopPlatform | 'unsupported';
  architecture: DesktopArchitecture;
};

export type DesktopUpdateArtifact = {
  name: string;
  size: number;
  sha512: string;
  md5: string;
  contentType: string;
  includeInMetadata: boolean;
  downloadPath?: string;
};

export type DesktopUpdateRelease = {
  channel: string;
  version: string;
  platform: DesktopPlatform;
  releaseDate: string;
  publishedAt?: string;
  primaryArtifact: string;
  releaseNotes?: string;
  artifacts: DesktopUpdateArtifact[];
};

export type DesktopUpdateReleaseList = {
  channel: string;
  platform: DesktopPlatform;
  releases: DesktopUpdateRelease[];
};

export const desktopUpdateApiBase = (
  process.env.NEXT_PUBLIC_DESKTOP_UPDATE_API_URL ||
  process.env.NEXT_PUBLIC_API_URL ||
  'https://api.wapro.ai/api'
).replace(/\/+$/, '');

type DeviceSignals = {
  platform?: string;
  userAgent?: string;
  architecture?: string;
  bitness?: string;
};

export function detectDesktopDevice({
  platform = '',
  userAgent = '',
  architecture = '',
  bitness = '',
}: DeviceSignals): DesktopDevice {
  const normalizedPlatform = platform.toLowerCase();
  const normalizedUserAgent = userAgent.toLowerCase();
  const normalizedArchitecture = architecture.toLowerCase();

  if (
    normalizedPlatform.includes('mac') ||
    normalizedUserAgent.includes('macintosh') ||
    normalizedUserAgent.includes('mac os')
  ) {
    return {
      platform: 'mac',
      architecture: architectureFromSignals(
        normalizedArchitecture,
        bitness,
        normalizedUserAgent,
        true,
      ),
    };
  }

  if (
    normalizedPlatform.includes('win') ||
    normalizedUserAgent.includes('windows')
  ) {
    return {
      platform: 'windows',
      architecture: architectureFromSignals(
        normalizedArchitecture,
        bitness,
        normalizedUserAgent,
        false,
      ),
    };
  }

  return {platform: 'unsupported', architecture: 'unknown'};
}

function architectureFromSignals(
  architecture: string,
  bitness: string,
  userAgent: string,
  isMac: boolean,
): DesktopArchitecture {
  if (architecture.includes('arm') || userAgent.includes('arm64')) {
    return 'arm64';
  }
  if (
    architecture.includes('x86') ||
    architecture.includes('x64') ||
    architecture.includes('amd64')
  ) {
    return bitness === '32' ? 'ia32' : 'x64';
  }
  if (!isMac && /(win64|wow64|x64|amd64)/i.test(userAgent)) {
    return 'x64';
  }
  if (!isMac && /(win32|x86)/i.test(userAgent)) {
    return 'ia32';
  }

  // macOS user agents commonly report Intel even on Apple Silicon.
  return isMac ? 'universal' : 'unknown';
}

export function installableArtifacts(
  release: DesktopUpdateRelease,
): DesktopUpdateArtifact[] {
  return release.artifacts.filter((artifact) => {
    const name = artifact.name.toLowerCase();
    return (
      Boolean(artifact.downloadPath) &&
      !name.endsWith('.blockmap') &&
      (name.endsWith('.dmg') ||
        name.endsWith('.zip') ||
        name.endsWith('.exe') ||
        name.endsWith('.msi'))
    );
  });
}

export function selectRecommendedArtifact(
  release: DesktopUpdateRelease | undefined,
  architecture: DesktopArchitecture,
): DesktopUpdateArtifact | undefined {
  if (!release) {
    return undefined;
  }

  const artifacts = installableArtifacts(release);
  const preferredExtension = release.platform === 'mac' ? '.dmg' : '.exe';
  const installers = artifacts.filter((artifact) =>
    artifact.name.toLowerCase().endsWith(preferredExtension),
  );
  const candidates = installers.length > 0 ? installers : artifacts;

  const matching = candidates.find((artifact) =>
    artifactMatchesArchitecture(artifact.name, architecture),
  );
  if (matching) {
    return matching;
  }

  if (release.platform === 'mac') {
    return (
      candidates.find((artifact) =>
        artifact.name.toLowerCase().includes('universal'),
      ) || candidates[0]
    );
  }

  return (
    candidates.find((artifact) => {
      const name = artifact.name.toLowerCase();
      return (
        /-win\.(exe|msi)$/.test(name) ||
        name.includes('universal') ||
        name.includes('combined')
      );
    }) || candidates[0]
  );
}

export function artifactArchitecture(name: string): DesktopArchitecture {
  const normalized = name.toLowerCase();
  if (normalized.includes('arm64') || normalized.includes('aarch64')) {
    return 'arm64';
  }
  if (normalized.includes('ia32') || normalized.includes('x86')) {
    return 'ia32';
  }
  if (normalized.includes('x64') || normalized.includes('amd64')) {
    return 'x64';
  }
  if (
    normalized.includes('universal') ||
    /-win\.(exe|msi)$/.test(normalized)
  ) {
    return 'universal';
  }
  return 'unknown';
}

function artifactMatchesArchitecture(
  name: string,
  architecture: DesktopArchitecture,
): boolean {
  if (architecture === 'unknown') {
    return false;
  }
  return artifactArchitecture(name) === architecture;
}

export function artifactDownloadUrl(
  channel: string,
  artifact: DesktopUpdateArtifact,
): string {
  return `${desktopUpdateApiBase}/desktop-updates/${channel}/${artifact.downloadPath}`;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '—';
  }
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value >= 10 || unitIndex === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[unitIndex]}`;
}
