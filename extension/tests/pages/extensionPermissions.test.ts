import { describe, it, expect } from 'vitest';
import {
  defaultExtensionPages,
  defaultExtensionOperations,
  normalizeExtensionPermissions,
} from '../../src/config/extensionPermissions';

describe('defaultExtensionPages (fail-closed Free plan defaults)', () => {
  it('enables only Free tier productivity pages by default', () => {
    expect(defaultExtensionPages['dashboard']).toBe(true);
    expect(defaultExtensionPages['contacts']).toBe(true);
    expect(defaultExtensionPages['message-templates']).toBe(true);
    expect(defaultExtensionPages['settings']).toBe(true);
  });

  it('denies paid tier pages by default', () => {
    const paidPages = [
      'bulk-message',
      'message-forwarding',
      'media-library',
      'call-logs',
      'stats-history',
      'message-stats',
      'knowledge-base',
      'todolist',
      'workflow',
      'ai-analysis',
      'credentials',
      'plugins',
    ];
    for (const page of paidPages) {
      expect(defaultExtensionPages[page]).toBe(false);
    }
  });
});

describe('defaultExtensionOperations (fail-closed Free plan defaults)', () => {
  it('allows basic local CRUD and starter AI helpers on Free', () => {
    expect(defaultExtensionOperations['contacts:create']).toBe(true);
    expect(defaultExtensionOperations['message-templates:create']).toBe(true);
    expect(defaultExtensionOperations['settings:update']).toBe(true);
    expect(defaultExtensionOperations['smartReply']).toBe(true);
    expect(defaultExtensionOperations['translate']).toBe(true);
    expect(defaultExtensionOperations['screenshot']).toBe(true);
    expect(defaultExtensionOperations['quickReply']).toBe(true);
    expect(defaultExtensionOperations['contactSettings']).toBe(true);
  });

  it('denies cloud sync, bulk campaigns, automation, and webhook operations by default', () => {
    expect(defaultExtensionOperations['contacts:sync']).toBe(false);
    expect(defaultExtensionOperations['bulk-message:send']).toBe(false);
    expect(defaultExtensionOperations['workflow:create']).toBe(false);
    expect(defaultExtensionOperations['media-library:upload']).toBe(false);
    expect(defaultExtensionOperations['ai-analysis:run']).toBe(false);
    expect(defaultExtensionOperations['plugins:create']).toBe(false);
    expect(defaultExtensionOperations['email']).toBe(false);
    expect(defaultExtensionOperations['messageFunctions']).toBe(false);
  });
});

describe('normalizeExtensionPermissions', () => {
  it('returns fail-closed Free defaults for null, undefined, or empty object', () => {
    for (const input of [null, undefined, {}]) {
      const result = normalizeExtensionPermissions(input);
      expect(result.pages.dashboard).toBe(true);
      expect(result.pages['bulk-message']).toBe(false);
      expect(result.operations['contacts:create']).toBe(true);
      expect(result.operations['contacts:sync']).toBe(false);
    }
  });

  it('merges explicit server grants for paid plans without dropping other keys', () => {
    const result = normalizeExtensionPermissions({
      pages: { 'bulk-message': true, workflow: true },
      operations: { 'contacts:sync': true, 'bulk-message:send': true },
    });
    expect(result.pages['bulk-message']).toBe(true);
    expect(result.pages.workflow).toBe(true);
    expect(result.pages.dashboard).toBe(true);
    expect(result.pages.plugins).toBe(false);
    expect(result.operations['contacts:sync']).toBe(true);
    expect(result.operations['bulk-message:send']).toBe(true);
    expect(result.operations['plugins:create']).toBe(false);
  });

  it('preserves exact default page count on partial override', () => {
    const result = normalizeExtensionPermissions({
      pages: { dashboard: false },
    });
    expect(Object.keys(result.pages).length).toBe(Object.keys(defaultExtensionPages).length);
  });
});
