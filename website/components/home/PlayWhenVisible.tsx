'use client';

import {useEffect, useRef, useState, type ReactNode} from 'react';

// Holds the hero conversation still until it is on screen, so visitors who
// land lower on the page (or on small screens) still see it play.
export default function PlayWhenVisible({children, className = ''}: {children: ReactNode; className?: string}) {
  const ref = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'armed' | 'play'>('armed');

  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setState('play');
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setState('play');
          observer.disconnect();
        }
      },
      {threshold: 0.35},
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={ref} data-chat={state} className={className}>
      {children}
    </div>
  );
}
