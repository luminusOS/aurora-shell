import type { LifecycleScope } from '~/core/lifecycleScope.ts';

type Method = (this: any, ...args: any[]) => any;

/**
 * Overrides a method of `target` until `scope` is disposed.
 *
 * The Shell's InjectionManager restores the original even when another extension has overridden the
 * method since, which would drop that override whenever a single module is turned off. Here ours
 * stays in place in that case, and only calls the original.
 */
export function overrideMethod(
  scope: LifecycleScope,
  target: any,
  name: string,
  createOverride: (original: Method) => Method,
): void {
  const original: Method = target[name];
  let current = createOverride(original);
  const installed: Method = function (...args) {
    return current.apply(this, args);
  };

  target[name] = installed;
  scope.onDispose(() => {
    current = original;
    if (target[name] === installed) target[name] = original;
  });
}
