// Keep the geometry in sync with website/components/BrandMark.tsx.
export default function BrandMark({ className }: { className: string }) {
  return (
    <svg viewBox="0 0 40 40" aria-hidden="true" className={className}>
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
  );
}
