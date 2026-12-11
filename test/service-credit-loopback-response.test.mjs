import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

const path = '/service-credit/v1/execute';
let declaredServer;
mock.module('node:http', {
  namedExports: {
    createServer(_options, listener) {
      declaredServer.dispatch = listener;
      return declaredServer;
    },
  },
});
mock.module(new URL('../src/service-credit-http.js', import.meta.url).href, {
  namedExports: { SERVICE_CREDIT_HTTP_PATH: path },
});
const { createServiceCreditLoopbackServer } = await import('../src/service-credit-loopback-server.js');

async function dispatch(handler) {
  const { promise: closeRequested, resolve: notifyClose } = Promise.withResolvers();
  declaredServer = {
    listening: false,
    setTimeout() {},
    on() {},
    listen(_options, ready) {
      this.listening = true;
      ready();
    },
    address() {
      return this.listening ? { address: '127.0.0.1', family: 'IPv4', port: 8101 } : null;
    },
    close(done) {
      this.listening = false;
      done();
      notifyClose();
    },
    closeIdleConnections() {},
    closeAllConnections() {},
    unref() {},
  };
  const owner = createServiceCreditLoopbackServer({ handler });
  assert.equal((await owner.start()).path, path);
  const headerNames = [];
  const bodies = [];
  let destroys = 0;
  const reply = {
    statusCode: 200,
    headersSent: false,
    destroyed: false,
    writableEnded: false,
    setHeader(name) {
      headerNames.push(name);
      if (this.headersSent) throw new Error('declared headers already sent');
    },
    end(body) {
      bodies.push(body.toString('utf8'));
      this.writableEnded = true;
    },
    destroy() {
      destroys += 1;
      this.destroyed = true;
    },
  };
  declaredServer.dispatch({ method: 'POST', rawHeaders: [], socket: {} }, reply);
  await closeRequested;
  await assert.rejects(owner.close(), { code: 'SERVICE_CREDIT_LOOPBACK_CLOSE_UNCERTAIN' });
  return { reply, headerNames, bodies, destroys };
}

for (const rejects of [false, true]) {
  test(`an incomplete committed reply is destroyed when the handler ${rejects ? 'rejects' : 'returns'}`, async () => {
    const { reply, headerNames, bodies, destroys } = await dispatch((_request, response) => {
      response.headersSent = true;
      if (rejects) throw new Error('declared handler write failure');
    });
    assert.equal(reply.statusCode, 200);
    assert.deepEqual(headerNames, ['Connection']);
    assert.deepEqual(bodies, []);
    assert.equal(destroys, 1);
  });
}

test('a handler failure before any reply still permits one fallback response', async () => {
  const { reply, bodies, destroys } = await dispatch(() => {
    throw new Error('declared handler failure before headers');
  });
  assert.equal(reply.statusCode, 503);
  assert.deepEqual(bodies, ['{"error":"service_unavailable"}']);
  assert.equal(destroys, 0);
});
