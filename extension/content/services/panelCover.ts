let covered = false;
let covers = 0;

/** The panel says whether it works for its account at the moment. Until it does, the page answers nobody by itself. */
export function setPanelCovered(next: boolean): void {
  if (next && !covered) covers += 1;
  covered = next;
}

export const isPanelCovered = (): boolean => covered;

/** Call it where an answer starts. The result says whether the panel was covered since, also if it goes on already. */
export function watchPanel(): () => boolean {
  const before = covers;
  return () => covered || covers !== before;
}
