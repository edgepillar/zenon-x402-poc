import assert from 'node:assert/strict';
import test from 'node:test';
import { createHook } from 'node:async_hooks';
import { createServiceCreditBoundedCloseCompletion } from '../src/service-credit-bounded-close-completion.js';

await test('a close started under tracing joins the reserved completion', async () => {
  const close = createServiceCreditBoundedCloseCompletion(1000);
  assert.equal(Object.isExtensible(close.promise), true);
  const constructor = Object.getOwnPropertyDescriptor(close.promise, 'constructor');
  assert.equal(constructor.value, Promise);
  assert.equal(constructor.writable, false);
  assert.equal(constructor.configurable, false);

  let observedPromises = 0;
  const hook = createHook({ init(_id, type) { if (type === 'PROMISE') observedPromises++; } });
  hook.enable();
  try {
    assert.equal(close.start(), close.promise);
    assert.equal(close.complete(), true);
    await close.promise;
    assert.equal(close.inspect().outcome, 'CLOSED');
    assert.ok(observedPromises > 0);
  } finally {
    hook.disable();
  }
});
