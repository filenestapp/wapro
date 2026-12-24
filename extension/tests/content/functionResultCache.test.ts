import { expect, it } from 'vitest';
import { TranslationCacheService } from '../../content/services/TranslationCacheService';

it('keeps the latest 100 Flow results, in memory only', () => {
  const cache = TranslationCacheService.getInstance();
  for (let i = 0; i <= 100; i++) cache.cacheFunctionResult(`k${i}`, { value: i });
  expect(cache.getCachedFunctionResult('k0')).toBeNull();
  expect(cache.getCachedFunctionResult('k100')).toEqual({ data: { value: 100 } });
  cache.deleteCachedFunctionResult('k100');
  expect(cache.getCachedFunctionResult('k100')).toBeNull();
  expect((cache as any).db.tables.map(({ name }: { name: string }) => name)).not.toContain('functionResults');
});
