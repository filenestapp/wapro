'use client';

import {Lock, Pause, Play as PlayIcon} from 'lucide-react';
import {useTranslations} from 'next-intl';
import {useEffect, useRef, useState} from 'react';
import {mediaUrl} from '@/lib/media';

// Phones get a picture of the column beside the chat instead: the whole window would be too small to read.
const WIDE = '(min-width: 640px)';

// Browsers start a video by themselves only when it is muted, and React does not write that attribute.
const play = (element: HTMLVideoElement) => {
  element.muted = true;
  element.play().catch(() => undefined);
};

/**
 * The real product at work. The picture is there at once; the video is loaded after it and lies on top.
 * It starts by itself only while it is on the screen, and not with reduced motion or a data saver.
 */
export default function HeroVideo({locale}: {locale: string}) {
  const t = useTranslations('home.scene');
  const video = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  const [started, setStarted] = useState(false);
  const [playing, setPlaying] = useState(false);
  /** The person decides: after a pause it does not start by itself again. */
  const paused = useRef(false);

  useEffect(() => {
    const element = video.current;
    if (!element) return;
    setReady(true);
    const connection = (navigator as Navigator & {connection?: {saveData?: boolean}}).connection;
    paused.current = window.matchMedia('(prefers-reduced-motion: reduce)').matches || !!connection?.saveData;
    if (!('IntersectionObserver' in window)) return;
    // Hidden on phones, so it is never on the screen there and never loaded.
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) element.pause();
        else if (!paused.current && window.matchMedia(WIDE).matches) play(element);
      },
      {threshold: 0.25},
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const toggle = () => {
    const element = video.current;
    if (!element) return;
    paused.current = !element.paused;
    if (element.paused) play(element);
    else element.pause();
  };

  return (
    <figure>
      <div className="mx-auto max-w-[24rem] overflow-hidden rounded-[1.5rem] border border-line bg-white shadow-window sm:max-w-none">
        <div className="hidden h-11 items-center gap-3 border-b border-line bg-paper px-4 sm:flex" aria-hidden="true">
          <div className="flex gap-1.5">
            <span className="h-3 w-3 rounded-full bg-[#E3E1EA]" />
            <span className="h-3 w-3 rounded-full bg-[#E3E1EA]" />
            <span className="h-3 w-3 rounded-full bg-[#E3E1EA]" />
          </div>
          <div className="mx-auto flex h-7 w-full max-w-sm items-center justify-center gap-1.5 rounded-full bg-white px-3 text-[0.8125rem] text-ink-mute shadow-tile">
            <Lock className="h-3 w-3" />
            web.whatsapp.com
          </div>
          <span className="w-12" />
        </div>
        <div className="relative">
          <picture>
            <source media={WIDE} srcSet={mediaUrl(locale, 'hero.webp')} width={1920} height={1200} />
            <img src={mediaUrl(locale, 'hero-phone.webp')} width={716} height={1040} alt={t('label')} fetchPriority="high" className="h-auto w-full" />
          </picture>
          <video
            ref={video}
            src={mediaUrl(locale, 'hero.mp4')}
            preload="none"
            muted
            loop
            playsInline
            aria-hidden="true"
            tabIndex={-1}
            onPlaying={() => {
              setStarted(true);
              setPlaying(true);
            }}
            onPause={() => setPlaying(false)}
            className={`absolute inset-0 hidden h-full w-full sm:block ${started ? '' : 'opacity-0'}`}
          />
          {ready && (
            <button
              type="button"
              onClick={toggle}
              aria-label={t(playing ? 'pause' : 'play')}
              className="absolute bottom-4 left-4 hidden h-11 w-11 items-center justify-center rounded-full bg-ink/80 text-white shadow-tile transition-colors hover:bg-ink sm:flex"
            >
              {playing ? <Pause className="h-5 w-5" aria-hidden="true" /> : <PlayIcon className="h-5 w-5" aria-hidden="true" />}
            </button>
          )}
        </div>
      </div>
      <figcaption className="mt-4 text-center text-sm text-ink-mute">{t('caption')}</figcaption>
    </figure>
  );
}
