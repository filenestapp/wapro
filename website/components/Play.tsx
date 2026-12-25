'use client';

import {useEffect, useRef, type ReactNode} from 'react';

/**
 * Plays the `.play-*` animations of its children once, when it scrolls into view.
 * Without a script or IntersectionObserver, with reduced motion, or when it is on screen from the start,
 * the children are simply shown (see "Play" in globals.css).
 */
export default function Play({children, className}: {children: ReactNode; className?: string}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element || !('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (element.getBoundingClientRect().top < window.innerHeight) return;

    element.dataset.play = 'wait';
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        element.dataset.play = 'run';
        observer.disconnect();
      },
      {rootMargin: '0px 0px -15% 0px'},
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
      delete element.dataset.play;
    };
  }, []);

  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
