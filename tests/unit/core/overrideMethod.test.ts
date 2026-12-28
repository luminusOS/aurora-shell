import assert from 'node:assert/strict';
import { test } from 'node:test';

import { LifecycleScope } from '~/core/lifecycleScope.ts';
import { overrideMethod } from '~/core/overrideMethod.ts';

class Greeter {
  constructor(readonly name: string) {}

  greet(greeting: string): string {
    return `${greeting}, ${this.name}`;
  }
}

function overrideGreeting(scope: LifecycleScope, target: object, suffix: string): void {
  overrideMethod(
    scope,
    target,
    'greet',
    (original) =>
      function (...args) {
        return `${original.apply(this, args)}${suffix}`;
      },
  );
}

test('overrideMethod: keeps the receiver and the arguments, and restores the original', () => {
  const scope = new LifecycleScope();
  const greeter = new Greeter('Aurora');
  const original = Greeter.prototype.greet;

  overrideGreeting(scope, Greeter.prototype, '!');
  assert.equal(greeter.greet('Hello'), 'Hello, Aurora!');

  scope.dispose();
  assert.equal(greeter.greet('Hello'), 'Hello, Aurora');
  assert.equal(Greeter.prototype.greet, original);
});

test('overrideMethod: undoes overrides of the same method in any order', () => {
  const first = new LifecycleScope();
  const second = new LifecycleScope();
  const greeter = new Greeter('Aurora');

  overrideGreeting(first, greeter, '!');
  overrideGreeting(second, greeter, '?');
  assert.equal(greeter.greet('Hello'), 'Hello, Aurora!?');

  first.dispose();
  assert.equal(greeter.greet('Hello'), 'Hello, Aurora?');

  second.dispose();
  assert.equal(greeter.greet('Hello'), 'Hello, Aurora');
});
