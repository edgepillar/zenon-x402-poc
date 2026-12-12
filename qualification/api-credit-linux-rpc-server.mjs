// Separate qualification process for a reviewed private RPC transcript.
// Both listeners bind numeric loopback. There is no upstream client.
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream, fstatSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import process from 'node:process';
import { TextDecoder } from 'node:util';
import { WebSocketServer } from '../node_modules/ws/wrapper.mjs';
import { canonicalJson } from '../src/canonical.js';
import { isApiCreditRuntimeCompatible } from '../src/api-credit-cli-invocation.js';
import { captureIssuedProviderTlsFrame } from '../src/issued-provider-operator-bootstrap.js';
import { createApiCreditLinuxRpcFixture, RPC_FIXTURE_MAX_BYTES, RPC_REQUEST_MAX_BYTES } from './api-credit-linux-rpc-fixture.mjs';

const LOOPBACK = '127.0.0.1';
const READ_PATHS = new Set(['/rpc/first', '/rpc/second', '/rpc/account']);
const decoder = new TextDecoder('utf-8', { fatal: true });
const sockets = new Set();
const listeners = [];
const startup = new AbortController();
let fixtureInput, tlsInput;
let ready = false, stopped = false, failed = false, pendingReplies = 0, completeStop;
let fundingCheckpointEmitted = false;
const stopPromise = new Promise(resolve => { completeStop = resolve; });

function refuse() {
  throw new TypeError('API_CREDIT_LINUX_RPC_FIXTURE_REFUSED');
}

async function boundedBytes(input, maximum) {
  const chunks = [];
  let length = 0;
  try {
    for await (const chunk of input) {
      chunks.push(chunk);
      length += chunk.length;
      if (stopped || length > maximum) refuse();
    }
    return Buffer.concat(chunks, length);
  } finally {
    for (const chunk of chunks) chunk.fill(0);
  }
}

function stop(unknown = false) {
  failed ||= unknown || pendingReplies !== 0;
  if (stopped) return;
  stopped = true;
  if (!ready) startup.abort();
  process.stdin.destroy();
  fixtureInput?.destroy();
  tlsInput?.destroy();
  for (const socket of sockets) socket.destroy();
  completeStop();
}

function writeReply(send) {
  pendingReplies++;
  send(error => {
    pendingReplies--;
    if (error) {
      stop(true);
      return;
    }
    if (pendingReplies !== 0 || fundingCheckpointEmitted || !ready || stopped || failed) return;
    const result = fixture.inspect();
    if (!result.complete) return;
    fundingCheckpointEmitted = true;
    process.stdout.write(canonicalJson({
      status: 'LOOPBACK_RPC_FUNDING_MATCHED', ...result, pendingReplies,
    }) + '\n');
  });
}

function own(server) {
  server.on('error', () => stop(true));
  server.on('connection', socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
    if (stopped || socket.remoteAddress !== LOOPBACK) socket.destroy();
  });
  server.maxConnections = 8;
  listeners.push(server);
  return server;
}

async function listen(server, port) {
  if (stopped) refuse();
  const listening = once(server, 'listening');
  server.listen({ host: LOOPBACK, port, exclusive: true, signal: startup.signal });
  await Promise.race([listening, stopPromise]);
  if (stopped || server.address()?.address !== LOOPBACK || server.address()?.port !== port) refuse();
}

function close(server) {
  return new Promise(resolve => {
    if (server.listening) server.close(error => { failed ||= error != null; resolve(); });
    else resolve();
  });
}

function privateFileDescriptor(text, maximum) {
  if (typeof text !== 'string' || !/^[0-9]{1,4}$/u.test(text)) refuse();
  const fd = Number(text);
  if (fd < 3 || fd > 1023) refuse();
  const info = fstatSync(fd);
  if (!info.isFile() || info.uid !== process.getuid() || info.nlink !== 1
      || (info.mode & 0o7077) !== 0 || info.size < 1 || info.size > maximum) refuse();
  return fd;
}

let fixture, tls, websocket;
// The parent has a 120-second ceiling. EOF on its private control pipe stops
// the server on normal closure and if the parent exits before cleanup.
const timer = setTimeout(() => stop(true), 150000);
process.stdin.on('error', () => stop(true));
process.stdin.once('end', () => stop(!ready || !fundingCheckpointEmitted));
process.stdin.on('data', () => stop(true));

try {
  const args = process.argv.slice(2);
  const [fixtureFlag, fixtureFdText, shaFlag, sha, tlsFlag, tlsFdText, tlsShaFlag, tlsSha] = args;
  if (args.length !== 8 || fixtureFlag !== '--fixture-fd' || shaFlag !== '--fixture-sha256'
      || tlsFlag !== '--tls-fd' || tlsShaFlag !== '--tls-sha256'
      || !/^[a-f0-9]{64}$/u.test(sha) || !/^[a-f0-9]{64}$/u.test(tlsSha)
      || process.platform !== 'linux'
      || !isApiCreditRuntimeCompatible(process.versions.node, process.release.name, process.platform, process.arch)) refuse();
  const fixtureFd = privateFileDescriptor(fixtureFdText, RPC_FIXTURE_MAX_BYTES);
  const tlsFd = privateFileDescriptor(tlsFdText, 131080);
  if (fixtureFd === tlsFd) refuse();
  fixtureInput = createReadStream(null, { fd: fixtureFd, autoClose: true });
  const rawFixture = await boundedBytes(fixtureInput, RPC_FIXTURE_MAX_BYTES);
  try {
    fixture = createApiCreditLinuxRpcFixture(decoder.decode(rawFixture), sha);
  } finally { rawFixture.fill(0); }
  if (stopped) refuse();
  tlsInput = createReadStream(null, { fd: tlsFd, autoClose: true });
  const frame = await boundedBytes(tlsInput, 131080);
  try {
    if (stopped || createHash('sha256').update(frame).digest('hex') !== tlsSha) refuse();
    tls = captureIssuedProviderTlsFrame(frame);
  } finally { frame.fill(0); }

  const buyer = own(createHttpsServer({
    ...tls.material, minVersion: 'TLSv1.3', handshakeTimeout: 5000,
    maxHeaderSize: 16384, requestTimeout: 5000, headersTimeout: 5000,
  }, async (request, output) => {
    try {
      if (request.method !== 'POST' || !READ_PATHS.has(request.url)
          || request.headers.host !== `localhost:${fixture.buyerPort}`) refuse();
      const body = decoder.decode(await boundedBytes(request, RPC_REQUEST_MAX_BYTES));
      if (stopped) refuse();
      const reply = fixture.reply(request.url, body);
      output.on('error', () => stop(true));
      output.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(reply), Connection: 'close' });
      writeReply(done => output.end(reply, done));
    } catch { stop(true); }
  }));
  tls.release();
  buyer.on('tlsClientError', () => stop(true));
  buyer.on('clientError', () => stop(true));

  const provider = own(createHttpServer({ maxHeaderSize: 16384, headersTimeout: 5000 }, () => stop(true)));
  provider.on('clientError', () => stop(true));
  websocket = new WebSocketServer({ noServer: true, maxPayload: RPC_REQUEST_MAX_BYTES, perMessageDeflate: false });
  websocket.on('error', () => stop(true));
  provider.on('upgrade', (request, socket, head) => {
    if (stopped || request.url !== '/' || request.headers.host !== `${LOOPBACK}:${fixture.providerPort}`) {
      stop(true);
      return;
    }
    try {
      websocket.handleUpgrade(request, socket, head, peer => {
        peer.on('error', () => stop(true));
        peer.on('message', (bytes, binary) => {
          try {
            if (stopped || binary || !Buffer.isBuffer(bytes) || peer.bufferedAmount > 1024 * 1024) refuse();
            const reply = fixture.reply('/', decoder.decode(bytes));
            writeReply(done => peer.send(reply, done));
          } catch { stop(true); }
        });
      });
    } catch { stop(true); }
  });
  await listen(buyer, fixture.buyerPort);
  await listen(provider, fixture.providerPort);
  ready = true;
  process.stdout.write(canonicalJson({ status: 'LOOPBACK_RPC_READY', fixtureSha256: sha }) + '\n');
  await stopPromise;
} catch {
  stop(true);
} finally {
  clearTimeout(timer);
  process.stdin.destroy();
  fixtureInput?.destroy();
  tlsInput?.destroy();
  tls?.release();
  const closures = listeners.map(close);
  if (websocket) closures.push(new Promise(resolve => websocket.close(error => {
    failed ||= error != null;
    resolve();
  })));
  await Promise.all(closures);
}

const result = fixture?.inspect();
const complete = !failed && result?.complete === true && fundingCheckpointEmitted;
process.stdout.write(canonicalJson({ status: complete ? 'LOOPBACK_RPC_TRANSCRIPT_MATCHED' : 'LOOPBACK_RPC_UNKNOWN',
  ...(result === undefined ? {} : result), complete }) + '\n');
process.exitCode = complete ? 0 : 4;
