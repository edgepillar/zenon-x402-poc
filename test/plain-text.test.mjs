// A seller or a buyer sends characters with which a terminal would remove lines, write others or fill the clipboard. Nobody's terminal gets them.
import assert from 'node:assert/strict';
import { createServer as createPlainServer, get } from 'node:http';
import { createServer } from 'node:https';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { writeFileSync } from 'node:fs';

import { plainLines, plainText } from '../src/plain-text.js';
import { createListener } from '../src/x402-node-http.js';
import { ROOT, createLab, createProject, mnemonic } from '../test-support/command-lab.mjs';

// It removes a line, goes up one, and copies something.
const BAD = '\x1b[2K\x1b[1A\x1b]52;c;ZXZpbA==\x07', SHOWN = '?[2K?[1A?]52;c;ZXZpbA==?';
const hasControls = text => /[^\P{C}\n\t]/u.test(text);

test('a text of somebody else has no characters that move or hide something', () => {
  assert.equal(plainText(`a\nb\t${BAD}`), `a?b?${SHOWN}`);
  assert.equal(plainLines(`a\nb\t${BAD}\r\u202e\u0085 é 市 😀`), `a\nb\t${SHOWN}??? é 市 😀`);
});

test('the log of a shop shows a strange request without its characters', async t => {
  const errors = t.mock.method(console, 'error', () => {}), server = createPlainServer(createListener('http://shop.example', async (_, url) => JSON.parse(decodeURIComponent(url.search.slice(1)))));
  await new Promise(resolve => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => server.close());
  const status = await new Promise((resolve, reject) => { get(`http://127.0.0.1:${server.address().port}/?${encodeURIComponent(BAD)}`, reply => resolve(reply.resume().statusCode)).once('error', reject); });
  const [{ arguments: [line] }] = errors.mock.calls;
  assert.equal(status, 500);
  assert.match(line, /^The request failed: Unexpected token '\?', "\?\[2K/);
  assert.equal(hasControls(line), false);
});

test('commands show what a seller says without its characters', { timeout: 60_000 }, async t => {
  const lab = await createLab(t), server = createServer(lab.tls, (_, response) => response.writeHead(403).end(BAD + 'x'.repeat(10_000)));
  await new Promise(resolve => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => server.close());
  const url = `https://127.0.0.1:${server.address().port}`, env = { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: lab.certPath };
  const said = await lab.start('examples/credits-client.mjs', [`${url}/credits`, `${url}/report`], env).failure();
  assert(said.includes(`Stopped: The seller of the credits answered 403 ${SHOWN}xxx`), said);
  assert.equal(hasControls(said), false);
  // The text of a seller is no place for a whole page.
  assert(said.length < 1_000, String(said.length));

  // An error that no sentence explains keeps its trace.
  const file = join(createProject(lab.directory), 'fails.mjs');
  writeFileSync(file, `import { explainFailures } from '${pathToFileURL(ROOT).href}src/explain-failure.js';\nexplainFailures();\nthrow new Error(${JSON.stringify(BAD)});`);
  const trace = await lab.start(file, [], {}).failure();
  assert.match(trace, /Error: \?\[2K\?\[1A\?\]52;c;ZXZpbA==\?\n {4}at .*fails\.mjs:3/);
  assert.equal(hasControls(trace), false);
});
