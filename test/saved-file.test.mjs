import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { saveFile } from '../src/saved-file.js';
import { isPrivate } from '../test-support/workspace.mjs';

/** Refuses to rename a file for a while, as Windows does while a virus scanner looks at it. */
function hold(t, { platform, code = 'EPERM', times }) {
  const { renameSync } = fs, before = Object.getOwnPropertyDescriptor(process, 'platform');
  let refused = 0;
  fs.renameSync = (...paths) => {
    if (refused === times) return renameSync(...paths);
    refused += 1;
    throw Object.assign(new Error(`${code}: the file is held`), { code });
  };
  syncBuiltinESMExports();
  Object.defineProperty(process, 'platform', { ...before, value: platform });
  t.after(() => {
    fs.renameSync = renameSync;
    syncBuiltinESMExports();
    Object.defineProperty(process, 'platform', before);
  });
  return () => refused;
}

test('a saved file is private and complete, also if Windows refuses it at first', async t => {
  const folder = fs.mkdtempSync(join(tmpdir(), 'saved-')), path = join(folder, 'key.json'), read = () => fs.readFileSync(path, 'utf8');
  t.after(() => fs.rmSync(folder, { recursive: true }));
  saveFile(path, 'one');
  assert.deepEqual([read(), isPrivate(path)], ['one', true]);
  await t.test('it tries again', scope => {
    const refused = hold(scope, { platform: 'win32', times: 3 });
    saveFile(path, 'two');
    assert.deepEqual([read(), refused()], ['two', 3]);
  });
  // Another refusal, or one of another system, is an answer. The old file stays.
  for (const [platform, code] of [['linux', 'EPERM'], ['win32', 'ENOSPC']]) {
    await t.test(`${code} on ${platform}`, scope => {
      const refused = hold(scope, { platform, code, times: 3 });
      assert.throws(() => saveFile(path, 'three'), { code });
      assert.deepEqual([read(), refused()], ['two', 1]);
    });
  }
  saveFile(path, 'four');
  assert.deepEqual([read(), fs.readdirSync(folder)], ['four', ['key.json']]);
});
