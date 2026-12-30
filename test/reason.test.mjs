import assert from 'node:assert/strict';
import test from 'node:test';

import { reasonOf } from '../test-support/reason.mjs';

const NOTES = '(node:5648) Warning: this anchor is operator trusted\n(Use `node --trace-warnings ...` to show where the warning was created)\n';
/** As `output()` of a started program fails. */
const endOf = (status, text) => { try { assert.equal(status, 0, text); } catch (error) { return reasonOf(error); } return undefined; };

test('the reason of a failed program is what it says, and not a warning', () => {
  assert.equal(endOf(1, `Selling\n${NOTES}Stopped: The offer is for another shop\n    at buyer.mjs:3\n`), 'The offer is for another shop');
  assert.equal(endOf(1, `${NOTES}file.mjs:3\nTypeError [ERR_X]: no such thing\n    at file.mjs\n`), 'no such thing');
  assert.equal(endOf(1, `${NOTES}Error: live_rpc_read_timeout\n`), 'The Zenon node did not answer as expected. Try again in a minute');
});

test('a program that says nothing leaves at least its status', () => {
  assert.equal(endOf(13, NOTES), 'A program ended with the status 13. It did not say why');
  assert.equal(endOf(null, 'Selling\n'), 'A program ended with the status null. Its last line: Selling');
  assert.equal(endOf(3221226505, `${NOTES}Assertion failed: !(handle->flags & UV_HANDLE_CLOSING), file async.c, line 76\n`), 'A program ended with the status 3221226505. Its last line: Assertion failed: !(handle->flags & UV_HANDLE_CLOSING), file async.c, line 76');
});

test('a comparison says what came', () => {
  try { assert.deepEqual([1, 'a'], [1, 'b']); } catch (error) { assert.equal(reasonOf(error), "Got [ 1, 'a' ] in place of [ 1, 'b' ]"); }
  assert.equal(reasonOf(new Error('It took too long')), 'It took too long');
  assert.equal(reasonOf(new Error(`Nothing is in ${process.cwd()}/folder`)), 'Nothing is in ./folder');
});
