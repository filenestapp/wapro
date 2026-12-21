export abstract class Singleton<_T> {
    private static instances: Map<Function, any> = new Map();

    protected constructor() {
        const className = this.constructor;
        if (Singleton.instances.has(className)) {
            throw new Error(`Use ${className.name}.getInstance() instead of new.`);
        }
        // debugLogger.log('Singleton created', className);
    }

    public static getInstance<T>(this: Function & { prototype: T }): T {
        // debugLogger.log('Singleton getInstance', this);
        if (!Singleton.instances.has(this)) {
            // Use any to allow protected constructors
            Singleton.instances.set(this, new (this as any)());
        }
        return Singleton.instances.get(this);
    }
}