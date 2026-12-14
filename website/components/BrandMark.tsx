type BrandMarkProps = {
  className?: string;
  withWordmark?: boolean;
};

// A chat bubble carrying a read tick: the product's job in one glyph.
export default function BrandMark({className = '', withWordmark = true}: BrandMarkProps) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <svg viewBox="0 0 40 40" aria-hidden="true" className="h-9 w-9 shrink-0">
        <path
          d="M8 4h24a6 6 0 0 1 6 6v15a6 6 0 0 1-6 6H17l-8.6 6.4c-.9.7-2.2 0-2.2-1.1V31A6 6 0 0 1 2 25V10a6 6 0 0 1 6-6Z"
          fill="#5B3BEA"
        />
        <path
          d="m11.5 17.8 4.1 4.1 9-9"
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="m21.6 21 .9.9 7-7"
          fill="none"
          stroke="#BFF0D0"
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {withWordmark && (
        <span className="font-display text-[1.375rem] font-bold leading-none tracking-[-0.02em] text-ink">WA Pro</span>
      )}
    </span>
  );
}
