'use client';

import {
  AlertCircle,
  Apple,
  ArrowDownToLine,
  Check,
  ChevronDown,
  Download,
  FolderOpen,
  Laptop,
  LoaderCircle,
  Monitor,
  MousePointerClick,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import Image from 'next/image';
import {useLocale, useTranslations} from 'next-intl';
import {useSearchParams} from 'next/navigation';
import {useCallback, useEffect, useMemo, useState} from 'react';
import {
  artifactArchitecture,
  artifactDownloadUrl,
  desktopUpdateApiBase,
  detectDesktopDevice,
  DesktopArchitecture,
  DesktopDevice,
  DesktopPlatform,
  DesktopUpdateArtifact,
  DesktopUpdateRelease,
  DesktopUpdateReleaseList,
  formatFileSize,
  installableArtifacts,
  selectRecommendedArtifact,
} from '@/lib/desktop-downloads';

type NavigatorUAData = {
  platform?: string;
  getHighEntropyValues?: (
    hints: string[],
  ) => Promise<{architecture?: string; bitness?: string; platform?: string}>;
};

const platformOptions: Array<{
  value: DesktopPlatform;
  icon: typeof Apple;
}> = [
  {value: 'mac', icon: Apple},
  {value: 'windows', icon: Monitor},
];

export default function DownloadPageClient() {
  const t = useTranslations('download');
  const locale = useLocale();
  const searchParams = useSearchParams();
  const requestedPlatform = searchParams.get('platform');
  const [device, setDevice] = useState<DesktopDevice>({
    platform: 'unsupported',
    architecture: 'unknown',
  });
  const [selectedPlatform, setSelectedPlatform] =
    useState<DesktopPlatform>('mac');
  const [releaseLists, setReleaseLists] = useState<
    Partial<Record<DesktopPlatform, DesktopUpdateReleaseList>>
  >({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    let active = true;
    const navigatorWithUAData = navigator as Navigator & {
      userAgentData?: NavigatorUAData;
    };
    const uaData = navigatorWithUAData.userAgentData;
    const initialDevice = detectDesktopDevice({
      platform: uaData?.platform || navigator.platform,
      userAgent: navigator.userAgent,
    });
    setDevice(initialDevice);
    if (requestedPlatform === 'mac' || requestedPlatform === 'windows') {
      setSelectedPlatform(requestedPlatform);
    } else if (initialDevice.platform !== 'unsupported') {
      setSelectedPlatform(initialDevice.platform);
    }

    if (uaData?.getHighEntropyValues) {
      void uaData
        .getHighEntropyValues(['architecture', 'bitness', 'platform'])
        .then((values) => {
          if (!active) {
            return;
          }
          const refinedDevice = detectDesktopDevice({
            platform: values.platform || uaData.platform || navigator.platform,
            userAgent: navigator.userAgent,
            architecture: values.architecture,
            bitness: values.bitness,
          });
          setDevice(refinedDevice);
          if (
            requestedPlatform !== 'mac' &&
            requestedPlatform !== 'windows' &&
            refinedDevice.platform !== 'unsupported'
          ) {
            setSelectedPlatform(refinedDevice.platform);
          }
        })
        .catch(() => {
          // The synchronous device result remains a safe fallback.
        });
    }
    return () => {
      active = false;
    };
  }, [requestedPlatform]);

  const loadReleases = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    try {
      const results = await Promise.allSettled(
        platformOptions.map(({value}) => loadPlatformReleases(value)),
      );
      const availableLists = results.flatMap((result) =>
        result.status === 'fulfilled' ? [result.value] : [],
      );
      if (availableLists.length === 0) {
        throw new Error('No desktop release feed is available.');
      }
      setReleaseLists(Object.fromEntries(availableLists));
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReleases();
  }, [loadReleases]);

  useEffect(() => {
    if (
      loading ||
      (requestedPlatform !== 'mac' && requestedPlatform !== 'windows') ||
      window.location.hash !== '#recommended-download'
    ) {
      return;
    }

    window.requestAnimationFrame(() => {
      document.getElementById('recommended-download')?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    });
  }, [loading, requestedPlatform, selectedPlatform]);

  const releases = releaseLists[selectedPlatform]?.releases || [];
  const latestRelease = releases[0];
  const effectiveArchitecture: DesktopArchitecture =
    device.platform === selectedPlatform
      ? device.architecture
      : selectedPlatform === 'mac'
        ? 'universal'
        : 'unknown';
  const recommendedArtifact = useMemo(
    () => selectRecommendedArtifact(latestRelease, effectiveArchitecture),
    [effectiveArchitecture, latestRelease],
  );

  const deviceDescription =
    device.platform === 'unsupported'
      ? t('deviceUnsupported')
      : t('deviceDetected', {
          platform: t(`platform.${device.platform}`),
          architecture: t(`architecture.${device.architecture}`),
        });

  return (
    <div className="min-h-screen bg-[#f7f8f5] text-slate-950">
      <section className="relative overflow-hidden border-b border-slate-200 bg-[#fbfcf8] px-4 py-16 sm:px-6 lg:px-8 lg:py-24">
        <div className="absolute inset-x-0 top-0 h-72 bg-[radial-gradient(circle_at_50%_0%,rgba(16,185,129,0.12),transparent_68%)]" />
        <div className="relative mx-auto max-w-6xl text-center">
          <div className="wa-animate-in mx-auto inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-sm font-semibold text-emerald-800">
            <Sparkles className="h-4 w-4" />
            {t('eyebrow')}
          </div>
          <h1 className="wa-animate-in wa-animate-delay-1 mx-auto mt-6 max-w-4xl text-balance text-5xl font-semibold leading-[1.04] sm:text-6xl">
            {t('title')}
          </h1>
          <p className="wa-animate-in wa-animate-delay-2 mx-auto mt-6 max-w-2xl text-lg leading-8 text-slate-600">
            {t('subtitle')}
          </p>

          <div className="wa-animate-in wa-animate-delay-3 mx-auto mt-8 flex w-fit items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm text-slate-700 shadow-sm">
            <Laptop className="h-4 w-4 text-emerald-700" />
            {deviceDescription}
          </div>
        </div>
      </section>

      <section className="px-4 py-10 sm:px-6 lg:px-8 lg:py-14">
        <div className="mx-auto max-w-6xl">
          <div className="grid items-stretch gap-8 lg:grid-cols-[0.64fr_0.36fr]">
            <div id="recommended-download" className="scroll-mt-24">
              <div
                className="inline-flex rounded-lg border border-slate-200 bg-white p-1"
                role="tablist"
                aria-label={t('choosePlatform')}
              >
                {platformOptions.map(({value, icon: Icon}) => {
                  const selected = value === selectedPlatform;
                  return (
                    <button
                      key={value}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() => setSelectedPlatform(value)}
                      className={`inline-flex h-11 items-center gap-2 rounded-md px-5 text-sm font-semibold transition ${
                        selected
                          ? 'bg-slate-950 text-white shadow-sm'
                          : 'text-slate-600 hover:bg-slate-50 hover:text-slate-950'
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                      {t(`platform.${value}`)}
                    </button>
                  );
                })}
              </div>

              <div className="mt-5 overflow-hidden rounded-[8px] border border-slate-200 bg-white shadow-[0_18px_50px_rgba(15,23,42,0.06)]">
                {loading ? (
                  <StatusPanel
                    icon={LoaderCircle}
                    iconClassName="animate-spin"
                    title={t('loading')}
                    description={t('loadingDescription')}
                  />
                ) : loadError ? (
                  <StatusPanel
                    icon={AlertCircle}
                    title={t('loadError')}
                    description={t('loadErrorDescription')}
                    action={
                      <button
                        type="button"
                        onClick={() => void loadReleases()}
                        className="mt-5 inline-flex h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-900 transition hover:bg-slate-50"
                      >
                        <RefreshCw className="h-4 w-4" />
                        {t('retry')}
                      </button>
                    }
                  />
                ) : latestRelease && recommendedArtifact ? (
                  <RecommendedDownload
                    platform={selectedPlatform}
                    release={latestRelease}
                    artifact={recommendedArtifact}
                  />
                ) : (
                  <StatusPanel
                    icon={AlertCircle}
                    title={t('noReleases')}
                    description={t('noReleasesDescription')}
                  />
                )}
              </div>
            </div>

            <aside className="h-full rounded-[8px] border border-slate-200 bg-[#eefaf4] p-6 sm:p-8">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-600 text-white">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <h2 className="mt-5 text-xl font-semibold">{t('includedTitle')}</h2>
              <ul className="mt-5 space-y-4">
                {(['includedExtension', 'includedUpdates', 'includedProfiles'] as const).map(
                  (key) => (
                    <li key={key} className="flex gap-3 text-sm leading-6 text-slate-700">
                      <Check className="mt-1 h-4 w-4 shrink-0 text-emerald-700" />
                      {t(key)}
                    </li>
                  ),
                )}
              </ul>
            </aside>
          </div>

          {selectedPlatform === 'windows' && <WindowsInstallGuide />}

          <div className="mt-16">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <p className="text-sm font-semibold uppercase tracking-wide text-emerald-700">
                  {t('archiveEyebrow')}
                </p>
                <h2 className="mt-2 text-3xl font-semibold">{t('archiveTitle')}</h2>
                <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">
                  {t('archiveDescription')}
                </p>
              </div>
              <span className="text-sm text-slate-500">
                {t('releaseCount', {count: releases.length})}
              </span>
            </div>

            <div className="mt-6 space-y-3">
              {!loading &&
                !loadError &&
                releases.map((release, index) => (
                  <ReleaseRow
                    key={`${release.platform}-${release.version}`}
                    release={release}
                    locale={locale}
                    latest={index === 0}
                    recommendedArtifact={
                      index === 0 ? recommendedArtifact : undefined
                    }
                  />
                ))}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

async function loadPlatformReleases(
  platform: DesktopPlatform,
): Promise<readonly [DesktopPlatform, DesktopUpdateReleaseList]> {
  const listResponse = await fetch(
    `${desktopUpdateApiBase}/desktop-updates/stable/releases?platform=${platform}&limit=3`,
  );
  if (listResponse.ok) {
    return [
      platform,
      (await listResponse.json()) as DesktopUpdateReleaseList,
    ] as const;
  }

  // Keep the latest release downloadable during a rolling server deployment.
  const latestResponse = await fetch(
    `${desktopUpdateApiBase}/desktop-updates/stable/latest?platform=${platform}`,
  );
  if (!latestResponse.ok) {
    throw new Error(
      `Release requests failed with ${listResponse.status} and ${latestResponse.status}.`,
    );
  }
  const latestRelease = (await latestResponse.json()) as DesktopUpdateRelease;
  return [
    platform,
    {
      channel: latestRelease.channel,
      platform,
      releases: [latestRelease],
    },
  ] as const;
}

function RecommendedDownload({
  platform,
  release,
  artifact,
}: {
  platform: DesktopPlatform;
  release: DesktopUpdateRelease;
  artifact: DesktopUpdateArtifact;
}) {
  const t = useTranslations('download');
  const PlatformIcon = platform === 'mac' ? Apple : Monitor;

  return (
    <div className="p-6 sm:p-8">
      <div className="flex flex-col gap-6 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex gap-4">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-[8px] bg-slate-950 text-white">
            <PlatformIcon className="h-7 w-7" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-2xl font-semibold">
                {t('appFor', {platform: t(`platform.${platform}`)})}
              </h2>
              <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-800">
                {t('recommended')}
              </span>
            </div>
            <p className="mt-2 text-sm text-slate-600">
              {t('versionDetails', {
                version: release.version,
                architecture: t(
                  `architecture.${artifactArchitecture(artifact.name)}`,
                ),
                size: formatFileSize(artifact.size),
              })}
            </p>
          </div>
        </div>
      </div>

      <a
        href={artifactDownloadUrl(release.channel, artifact)}
        className="mt-8 inline-flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-5 text-base font-semibold text-white transition hover:bg-emerald-700 sm:w-auto"
      >
        <Download className="h-5 w-5" />
        {t('downloadButton', {platform: t(`platform.${platform}`)})}
      </a>
      <p className="mt-4 text-xs leading-5 text-slate-500">
        {t('automaticSelectionNote')}
      </p>
    </div>
  );
}

function WindowsInstallGuide() {
  const t = useTranslations('download');
  const steps = [
    {
      icon: FolderOpen,
      title: t('windowsInstallStep1Title'),
      description: t('windowsInstallStep1Description'),
    },
    {
      icon: MousePointerClick,
      title: t('windowsInstallStep2Title'),
      description: t('windowsInstallStep2Description'),
    },
  ];

  return (
    <section
      aria-labelledby="windows-install-guide-title"
      className="mt-8 overflow-hidden rounded-[8px] border border-slate-200 bg-white shadow-[0_18px_50px_rgba(15,23,42,0.06)]"
    >
      <div className="grid lg:grid-cols-[0.88fr_1.12fr]">
        <div className="p-6 sm:p-8 lg:p-10">
          <div className="inline-flex items-center gap-2 rounded-full border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-amber-800">
            <MousePointerClick aria-hidden="true" className="h-3.5 w-3.5" />
            {t('windowsInstallEyebrow')}
          </div>
          <h2
            id="windows-install-guide-title"
            className="mt-5 text-2xl font-semibold text-slate-950 sm:text-3xl"
          >
            {t('windowsInstallTitle')}
          </h2>
          <p className="mt-3 max-w-xl text-sm leading-6 text-slate-600">
            {t('windowsInstallDescription')}
          </p>

          <ol className="mt-6 space-y-3">
            {steps.map(({icon: Icon, title, description}, index) => (
              <li
                key={title}
                className="rounded-lg border border-slate-200 bg-slate-50/70 p-4"
              >
                <div className="flex items-start gap-3">
                  <span
                    aria-hidden="true"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-950 text-sm font-semibold text-white"
                  >
                    {index + 1}
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Icon
                        aria-hidden="true"
                        className="h-4 w-4 shrink-0 text-emerald-700"
                      />
                      <h3 className="text-sm font-semibold text-slate-950">
                        {title}
                      </h3>
                    </div>
                    <p className="mt-1.5 text-sm leading-6 text-slate-600">
                      {description}
                    </p>
                    {index === 1 && (
                      <span className="mt-2 inline-flex rounded-md border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-900">
                        {t('windowsInstallOpenAction')}
                      </span>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ol>
        </div>

        <figure className="flex min-h-full flex-col justify-center border-t border-slate-200 bg-slate-100/80 p-4 sm:p-6 lg:border-l lg:border-t-0 lg:p-8">
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-[0_16px_36px_rgba(15,23,42,0.12)]">
            <Image
              src="/download/windows-install-open-example.png"
              alt={t('windowsInstallImageAlt')}
              width={1568}
              height={1003}
              sizes="(min-width: 1024px) 50vw, 100vw"
              className="h-auto w-full"
            />
          </div>
          <figcaption className="mt-3 text-center text-xs leading-5 text-slate-500">
            {t('windowsInstallImageCaption')}
          </figcaption>
        </figure>
      </div>
    </section>
  );
}

function ReleaseRow({
  release,
  locale,
  latest,
  recommendedArtifact,
}: {
  release: DesktopUpdateRelease;
  locale: string;
  latest: boolean;
  recommendedArtifact?: DesktopUpdateArtifact;
}) {
  const t = useTranslations('download');
  const artifacts = installableArtifacts(release);
  const publishedAt = release.publishedAt || release.releaseDate;

  return (
    <details
      className="wa-details group rounded-[8px] border border-slate-200 bg-white"
      open={latest}
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 p-5">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-lg font-semibold">v{release.version}</span>
          {latest && (
            <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-800">
              {t('latest')}
            </span>
          )}
          <span className="text-sm text-slate-500">
            {new Intl.DateTimeFormat(locale, {dateStyle: 'medium'}).format(
              new Date(publishedAt),
            )}
          </span>
        </div>
        <ChevronDown className="h-5 w-5 shrink-0 text-slate-400 transition group-open:rotate-180" />
      </summary>

      <div className="wa-detail-content border-t border-slate-100 px-5 pb-5 pt-4">
        {release.releaseNotes && (
          <p className="mb-4 text-sm leading-6 text-slate-600">
            {release.releaseNotes}
          </p>
        )}
        <div className="grid gap-2">
          {artifacts.map((artifact) => {
            const architecture = artifactArchitecture(artifact.name);
            const recommended = artifact.name === recommendedArtifact?.name;
            return (
              <a
                key={artifact.name}
                href={artifactDownloadUrl(release.channel, artifact)}
                className={`flex flex-col gap-3 rounded-lg border p-4 transition sm:flex-row sm:items-center sm:justify-between ${
                  recommended
                    ? 'border-emerald-300 bg-emerald-50'
                    : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                }`}
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900">
                      {t(`architecture.${architecture}`)}
                    </span>
                    <span className="text-xs uppercase tracking-wide text-slate-500">
                      {artifact.name.split('.').pop()}
                    </span>
                    {recommended && (
                      <span className="text-xs font-semibold text-emerald-800">
                        {t('recommended')}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 break-all text-xs text-slate-500">
                    {artifact.name} · {formatFileSize(artifact.size)}
                  </p>
                </div>
                <span className="inline-flex items-center gap-2 text-sm font-semibold text-emerald-700">
                  <ArrowDownToLine className="h-4 w-4" />
                  {t('downloadFile')}
                </span>
              </a>
            );
          })}
        </div>
      </div>
    </details>
  );
}

function StatusPanel({
  icon: Icon,
  iconClassName = '',
  title,
  description,
  action,
}: {
  icon: typeof AlertCircle;
  iconClassName?: string;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex min-h-72 flex-col items-center justify-center p-8 text-center">
      <Icon className={`h-8 w-8 text-emerald-700 ${iconClassName}`} />
      <h2 className="mt-4 text-xl font-semibold">{title}</h2>
      <p className="mt-2 max-w-md text-sm leading-6 text-slate-600">
        {description}
      </p>
      {action}
    </div>
  );
}
