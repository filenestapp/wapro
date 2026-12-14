import assert from 'node:assert/strict';
import {
  calculateScrollAnchorAdjustment,
  chooseVisibleAnchorMessage,
  createScrollAnchorState,
  shouldPreserveBottomScroll,
} from './ScrollAnchorCompensation.mjs';

assert.equal(
  calculateScrollAnchorAdjustment(240, 286),
  46,
  'scrollTop should increase by the same amount the anchor moved down'
);
assert.equal(calculateScrollAnchorAdjustment(240, 220), -20);
assert.equal(calculateScrollAnchorAdjustment(undefined, 220), 0);

assert.equal(
  shouldPreserveBottomScroll({ scrollHeight: 1200, scrollTop: 790, clientHeight: 400 }),
  true
);
assert.equal(
  shouldPreserveBottomScroll({ scrollHeight: 1200, scrollTop: 700, clientHeight: 400 }),
  false
);

const makeMessage = (id, top, bottom) => ({
  id,
  getBoundingClientRect: () => ({ top, bottom }),
  querySelector: () => null,
  className: '',
  getAttribute: () => null,
});

const anchor = chooseVisibleAnchorMessage(
  [
    makeMessage('above', -80, -20),
    makeMessage('top', 20, 80),
    makeMessage('center', 180, 240),
    makeMessage('bottom', 360, 420),
  ],
  0,
  400
);

assert.equal(anchor.id, 'center');
assert.equal(chooseVisibleAnchorMessage([makeMessage('above', -90, -10)], 0, 400), null);

const highlighted = {
  ...makeMessage('highlighted', 30, 80),
  querySelector: (selector) => selector.includes('aria-selected') ? {} : null,
};
const preferredAnchor = chooseVisibleAnchorMessage(
  [
    makeMessage('center', 180, 240),
    highlighted,
  ],
  0,
  400
);
assert.equal(preferredAnchor.id, 'highlighted');

const passiveAnchorState = createScrollAnchorState(
  { getBoundingClientRect: () => ({ top: 0, height: 400 }) },
  [
    makeMessage('top', 20, 80),
    makeMessage('center', 180, 240),
  ]
);
assert.equal(passiveAnchorState.active, false, 'normal visible messages should not trigger scroll compensation');
assert.equal(passiveAnchorState.anchor.id, 'center');

const focusedAnchorState = createScrollAnchorState(
  { getBoundingClientRect: () => ({ top: 0, height: 400 }) },
  [
    makeMessage('center', 180, 240),
    highlighted,
  ]
);
assert.equal(focusedAnchorState.active, true, 'search/highlighted messages should preserve position during injection');
assert.equal(focusedAnchorState.anchor.id, 'highlighted');

console.log('scroll anchor compensation tests passed');
