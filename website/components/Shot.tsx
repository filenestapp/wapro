import {SHOTS, mediaLocale, mediaUrl, type ShotName} from '@/lib/media';

/** A picture of the real product, in half of its pixel size at most. */
export default function Shot({name, locale, alt, className = ''}: {name: ShotName; locale: string; alt: string; className?: string}) {
  const [width, height] = SHOTS[name][mediaLocale(locale)];
  return (
    <img
      src={mediaUrl(locale, `${name}.webp`)}
      width={width}
      height={height}
      alt={alt}
      loading="lazy"
      decoding="async"
      className={`mx-auto h-auto w-full rounded-2xl shadow-tile ring-1 ring-line ${className}`}
      style={{maxWidth: width / 2}}
    />
  );
}
