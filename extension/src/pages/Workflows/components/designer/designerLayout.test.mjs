import test from 'node:test';
import assert from 'node:assert/strict';

import {
  getDesignerGridClassName,
  shouldShowNodePropertyPopover,
} from './designerLayout.js';

test('designer grid gives the canvas more room when the palette is collapsed', () => {
  assert.match(getDesignerGridClassName(false), /240px_minmax\(0,1fr\)/);
  assert.match(getDesignerGridClassName(true), /72px_minmax\(0,1fr\)/);
});

test('node property popover only shows when a node is selected on desktop', () => {
  assert.equal(shouldShowNodePropertyPopover({ selectedNode: null, isDesktop: true }), false);
  assert.equal(shouldShowNodePropertyPopover({ selectedNode: { id: 'node-1' }, isDesktop: false }), false);
  assert.equal(shouldShowNodePropertyPopover({ selectedNode: { id: 'node-1' }, isDesktop: true }), true);
});
