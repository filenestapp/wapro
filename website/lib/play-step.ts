import type {CSSProperties} from 'react';

/** The place of an element in a <Play> sequence: each step starts a little later. */
export const step = (index: number) => ({'--step': index}) as CSSProperties;
