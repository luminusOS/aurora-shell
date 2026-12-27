import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const sourceRoot = resolve('src');

// Class fields are initialized after `_init()` has run, and silently erase what it stored.
test('GObject classes are built in constructor(), not in _init()', () => {
  const files = (readdirSync(sourceRoot, { recursive: true }) as string[]).filter(
    (path) => path.endsWith('.ts') && !path.endsWith('.d.ts'),
  );
  const violations = files.filter((path) =>
    /\b_init\(/u.test(readFileSync(resolve(sourceRoot, path), 'utf8')),
  );
  assert.deepEqual(violations, []);
});
