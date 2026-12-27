import assert from 'node:assert/strict';
import test from 'node:test';

import { WindowCycle } from '~/dock/windowCycle.ts';

/** Shell.App lists the most recently focused window first. */
function raise(windows: readonly string[], focused: string): string[] {
  return [focused, ...windows.filter((window) => window !== focused)];
}

test('an app without focus shows its most recent window', () => {
  const cycle = new WindowCycle<string>();

  assert.equal(cycle.next(['a', 'b'], null), 'a');
  assert.equal(cycle.next(['a', 'b'], 'another app'), 'a');
});

test('repeated clicks visit every window even though each click reorders them', () => {
  const cycle = new WindowCycle<string>();
  let windows = ['a', 'b', 'c'];
  let focused = 'a';
  const visited: string[] = [];

  for (let click = 0; click < 4; click++) {
    focused = cycle.next(windows, focused);
    visited.push(focused);
    windows = raise(windows, focused);
  }

  assert.deepEqual(visited, ['b', 'c', 'a', 'b']);
});

test('focusing another window by other means starts a new walk', () => {
  const cycle = new WindowCycle<string>();
  assert.equal(cycle.next(['a', 'b', 'c'], 'a'), 'b');

  assert.equal(cycle.next(['c', 'b', 'a'], 'c'), 'b');
});

test('leaving the app forgets the walk', () => {
  const cycle = new WindowCycle<string>();
  assert.equal(cycle.next(['a', 'b', 'c'], 'a'), 'b');
  assert.equal(cycle.next(['b', 'a', 'c'], 'another app'), 'b');

  assert.equal(cycle.next(['b', 'a', 'c'], 'b'), 'a');
});

test('a walk whose next window closed starts again from the current windows', () => {
  const cycle = new WindowCycle<string>();
  assert.equal(cycle.next(['a', 'b', 'c'], 'a'), 'b');

  assert.equal(cycle.next(['b', 'a'], 'b'), 'a');
});

test('the only window stays focused until the app opens another', () => {
  const cycle = new WindowCycle<string>();

  assert.equal(cycle.next(['a'], 'a'), 'a');
  assert.equal(cycle.next(['a', 'b'], 'a'), 'b');
});
