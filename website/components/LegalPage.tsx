export type LegalSection = {
  id: string;
  title: string;
  content: string | string[];
};

/**
 * Shared layout for the privacy policy and terms: a readable single column,
 * every section open, and a contents list beside it on wide screens.
 * The legal text is English in every locale.
 */
export default function LegalPage({
  title,
  summary,
  updated,
  highlights,
  sections,
  footnote,
}: {
  title: string;
  summary: string;
  updated: string;
  highlights: ReadonlyArray<readonly string[]>;
  sections: LegalSection[];
  footnote: string;
}) {
  return (
    <div lang="en" className="mx-auto max-w-6xl px-5 pb-24 pt-16 sm:px-8 lg:pb-32 lg:pt-24">
      <header className="max-w-3xl">
        <h1 className="text-h1 font-bold tracking-[-0.035em]">{title}</h1>
        <p className="mt-6 text-lead text-ink-soft">{summary}</p>
        <p className="mt-4 text-[0.9375rem] text-ink-mute">{updated}</p>
      </header>

      <div className="mt-14 grid gap-12 lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-16">
        <nav aria-label="On this page" className="hidden lg:block">
          <div className="sticky top-28">
            <p className="text-sm font-semibold text-ink">On this page</p>
            <ol className="mt-3 space-y-1 border-l border-line">
              {sections.map((section) => (
                <li key={section.id}>
                  <a
                    href={`#${section.id}`}
                    className="-ml-px block border-l-2 border-transparent py-1.5 pl-4 text-[0.9375rem] text-ink-soft hover:border-grape-600 hover:text-ink"
                  >
                    {section.title}
                  </a>
                </li>
              ))}
            </ol>
          </div>
        </nav>

        <div className="max-w-3xl">
          <section aria-labelledby="in-short" className="rounded-[1.5rem] bg-paper p-6 sm:p-8">
            <h2 id="in-short" className="text-[1.375rem] font-bold">In short</h2>
            <ul className="mt-5 space-y-4">
              {highlights.map(([heading, text]) => (
                <li key={heading} className="flex gap-3">
                  <span className="mt-[0.6rem] h-2 w-2 shrink-0 rounded-full bg-grape-600" aria-hidden="true" />
                  <p>
                    <span className="font-semibold">{heading}.</span>{' '}
                    <span className="text-ink-soft">{text}</span>
                  </p>
                </li>
              ))}
            </ul>
          </section>

          {sections.map((section) => (
            <section key={section.id} id={section.id} aria-labelledby={`${section.id}-title`} className="mt-12 scroll-mt-28">
              <h2 id={`${section.id}-title`} className="text-[1.5rem] font-bold leading-tight tracking-[-0.015em]">
                {section.title}
              </h2>
              {Array.isArray(section.content) ? (
                <ul className="mt-4 space-y-3">
                  {section.content.map((item) => (
                    <li key={item} className="flex gap-3 text-ink-soft">
                      <span className="mt-[0.7rem] h-1.5 w-1.5 shrink-0 rounded-full bg-ink-mute" aria-hidden="true" />
                      {item}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-4 text-ink-soft">{section.content}</p>
              )}
            </section>
          ))}

          <p className="mt-14 border-t border-line pt-6 text-[0.9375rem] text-ink-mute">{footnote}</p>
        </div>
      </div>
    </div>
  );
}
