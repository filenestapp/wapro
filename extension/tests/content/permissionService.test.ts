import { describe, it, expect, beforeEach } from 'vitest';
import { PermissionService } from '../../content/services/PermissionService';

describe('PermissionService (fail-closed Free plan defaults)', () => {
  let service: PermissionService;

  beforeEach(() => {
    service = PermissionService.getInstance();
  });

  it('withDefaults starts with fail-closed Free plan defaults when empty', () => {
    const result = service.withDefaults({});
    expect(result.smartReply).toBe(true);
    expect(result.translate).toBe(true);
    expect(result.screenshot).toBe(true);
    expect(result.quickReply).toBe(true);
    expect(result.contactSettings).toBe(true);

    expect(result.email).toBe(false);
    expect(result.messageFunctions).toBe(false);

    expect(result.pages?.dashboard).toBe(true);
    expect(result.pages?.contacts).toBe(true);
    expect(result.pages?.['bulk-message']).toBe(false);
    expect(result.pages?.workflow).toBe(false);
    expect(result.operations?.['contacts:sync']).toBe(false);
    expect(result.operations?.['bulk-message:send']).toBe(false);
  });

  it('withDefaults merges partial page and operation grants without wiping default keys', () => {
    const result = service.withDefaults({
      pages: { 'bulk-message': true },
      operations: { 'contacts:sync': true },
    });
    expect(result.pages?.['bulk-message']).toBe(true);
    expect(result.pages?.settings).toBe(true);
    expect(result.pages?.plugins).toBe(false);
    expect(result.operations?.['contacts:sync']).toBe(true);
    expect(result.operations?.['contacts:create']).toBe(true);
    expect(result.operations?.['plugins:create']).toBe(false);
  });

  it('syncs top-level feature flags into operations', () => {
    const result = service.withDefaults({ smartReply: false, email: true });
    expect(result.smartReply).toBe(false);
    expect(result.operations?.smartReply).toBe(false);
    expect(result.email).toBe(true);
    expect(result.operations?.email).toBe(true);
  });

  it('has() fails closed on unknown pages, operations, features, or empty strings', async () => {
    await service.save({});
    expect(service.has('pages', 'dashboard')).toBe(true);
    expect(service.has('pages', 'bulk-message')).toBe(false);
    expect(service.has('pages', 'nonexistent')).toBe(false);
    expect(service.has('pages')).toBe(false);

    expect(service.hasOperation('contacts:create')).toBe(true);
    expect(service.hasOperation('contacts:sync')).toBe(false);
    expect(service.hasOperation('unknown:op')).toBe(false);
    expect(service.has('operations')).toBe(false);

    expect(service.has('unknownFeature')).toBe(false);
    expect(service.has('')).toBe(false);
  });

  it('has() respects granted Pro/Business permissions', async () => {
    await service.save({
      pages: { 'bulk-message': true },
      operations: { 'contacts:sync': true, 'bulk-message:send': true },
      email: true,
    });
    expect(service.has('pages', 'bulk-message')).toBe(true);
    expect(service.hasOperation('contacts:sync')).toBe(true);
    expect(service.hasOperation('bulk-message:send')).toBe(true);
    expect(service.has('email')).toBe(true);
  });
});
