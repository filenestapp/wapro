'use client';

import {useEffect, useRef, useState} from 'react';

/** Links to the sections of a page. Stays under the header and marks the section in view. */
export default function SectionNav({label, items}: {label: string; items: Array<{id: string; name: string}>}) {
  const [active, setActive] = useState(items[0]?.id);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const sections = items.flatMap(({id}) => document.getElementById(id) ?? []);
    const update = () => {
      // The section that has reached the upper third of the window.
      const line = window.innerHeight / 3;
      const current = sections.filter((section) => section.getBoundingClientRect().top <= line).pop();
      setActive((current ?? sections[0])?.id);
    };
    update();
    window.addEventListener('scroll', update, {passive: true});
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [items]);

  useEffect(() => {
    // On a phone the row scrolls sideways; keep the marked link visible.
    const list = listRef.current;
    const link = list?.querySelector<HTMLElement>('[aria-current]');
    if (list && link) list.scrollTo({left: link.offsetLeft - (list.clientWidth - link.offsetWidth) / 2});
  }, [active]);

  return (
    <nav aria-label={label} className="sticky top-[4.5rem] z-40 border-y border-line bg-white/95 backdrop-blur">
      <ul ref={listRef} className="relative mx-auto flex max-w-6xl gap-1 overflow-x-auto px-4 py-2 [scrollbar-width:none] sm:px-7 [&::-webkit-scrollbar]:hidden">
        {items.map(({id, name}) => (
          <li key={id} className="shrink-0">
            <a
              href={`#${id}`}
              aria-current={active === id ? 'location' : undefined}
              className={`inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-4 text-[0.9375rem] font-semibold transition-colors ${
                active === id ? 'bg-grape-50 text-grape-700' : 'text-ink-soft hover:text-grape-700'
              }`}
            >
              {name}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
