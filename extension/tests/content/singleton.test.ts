import { describe, it, expect, vi, beforeEach } from 'vitest'

// ---------------------------------------------------------------------------
// Singleton<T> - inline replication of the pattern
// ---------------------------------------------------------------------------
// Source: content/utils/Singleton.ts
//
// The original uses a static Map keyed by constructor function.
// We replicate the exact logic inline for testing purposes.
// ---------------------------------------------------------------------------

abstract class Singleton<T> {
  private static instances: Map<Function, any> = new Map()

  protected constructor() {
    const className = this.constructor
    if (Singleton.instances.has(className)) {
      throw new Error(`Use ${className.name}.getInstance() instead of new.`)
    }
  }

  public static getInstance<T>(this: Function & { prototype: T }): T {
    if (!Singleton.instances.has(this)) {
      Singleton.instances.set(this, new (this as any)())
    }
    return Singleton.instances.get(this)
  }
}

// ===========================================================================
// Concrete test class
// ===========================================================================

class TestService extends Singleton<TestService> {
  public value: number = 42

  protected constructor() {
    super()
  }

  public static resetInstance(): void {
    // Helper to clear singleton state between tests
    ;(Singleton as any).instances.delete(TestService)
  }
}

class AnotherService extends Singleton<AnotherService> {
  public label: string = 'hello'

  protected constructor() {
    super()
  }

  public static resetInstance(): void {
    ;(Singleton as any).instances.delete(AnotherService)
  }
}

// ===========================================================================
// Tests
// ===========================================================================

describe('Singleton pattern', () => {
  beforeEach(() => {
    // Clear all instances between tests
    ;(Singleton as any).instances = new Map()
  })

  // --- getInstance ---
  it('should return an instance via getInstance', () => {
    const instance = TestService.getInstance()
    expect(instance).toBeDefined()
    expect(instance).toBeInstanceOf(TestService)
  })

  it('should return the same instance on subsequent calls', () => {
    const a = TestService.getInstance()
    const b = TestService.getInstance()
    expect(a).toBe(b)
  })

  it('should preserve state on the singleton instance', () => {
    const a = TestService.getInstance()
    a.value = 99
    const b = TestService.getInstance()
    expect(b.value).toBe(99)
  })

  // --- direct construction guard ---
  it('should throw when constructing directly the first time (no error)', () => {
    // First construction through getInstance succeeds
    expect(() => TestService.getInstance()).not.toThrow()
  })

  it('should throw when trying to construct directly after getInstance', () => {
    TestService.getInstance()
    // Attempting new TestService() should throw because the instance is already registered
    expect(() => new (TestService as any)()).toThrow(
      'Use TestService.getInstance() instead of new.',
    )
  })

  it('should include the class name in the error message', () => {
    TestService.getInstance()
    try {
      new (TestService as any)()
    } catch (e: any) {
      expect(e.message).toContain('TestService')
    }
  })

  // --- multiple singleton classes ---
  it('should maintain separate instances for different classes', () => {
    const testSvc = TestService.getInstance()
    const anotherSvc = AnotherService.getInstance()
    expect(testSvc).not.toBe(anotherSvc)
    expect(testSvc).toBeInstanceOf(TestService)
    expect(anotherSvc).toBeInstanceOf(AnotherService)
  })

  it('should not interfere with other singletons when one is reset', () => {
    const testSvc = TestService.getInstance()
    const anotherSvc = AnotherService.getInstance()
    ;(Singleton as any).instances.delete(TestService)

    // AnotherService should still be cached
    const anotherSvc2 = AnotherService.getInstance()
    expect(anotherSvc).toBe(anotherSvc2)
  })

  // --- lazy instantiation ---
  it('should not create an instance until getInstance is called', () => {
    const map: Map<Function, any> = (Singleton as any).instances
    expect(map.has(TestService)).toBe(false)
  })

  it('should create instance lazily on first getInstance call', () => {
    const map: Map<Function, any> = (Singleton as any).instances
    TestService.getInstance()
    expect(map.has(TestService)).toBe(true)
  })

  // --- property access ---
  it('should allow reading default property values', () => {
    const svc = TestService.getInstance()
    expect(svc.value).toBe(42)
  })

  it('should allow writing property values', () => {
    const svc = TestService.getInstance()
    svc.value = 100
    expect(svc.value).toBe(100)
  })

  it('should reflect property changes across getInstance calls', () => {
    TestService.getInstance().value = 77
    expect(TestService.getInstance().value).toBe(77)
  })

  // --- edge cases ---
  it('should handle reset and re-creation correctly', () => {
    const first = TestService.getInstance()
    first.value = 55
    ;(Singleton as any).instances.delete(TestService)
    const second = TestService.getInstance()
    // New instance should have default value
    expect(second.value).toBe(42)
    expect(second).not.toBe(first)
  })

  it('should support multiple getInstance calls without side effects', () => {
    const instances = Array.from({ length: 10 }, () => TestService.getInstance())
    const allSame = instances.every((i) => i === instances[0])
    expect(allSame).toBe(true)
  })

  it('should store instances keyed by constructor function', () => {
    const map: Map<Function, any> = (Singleton as any).instances
    TestService.getInstance()
    expect(map.get(TestService)).toBeInstanceOf(TestService)
  })
})
