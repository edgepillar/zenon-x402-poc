// Exercise the actual line channel over memory streams. No native launcher,
// descriptor adoption, proof verification or physical database.
import assert from 'node:assert/strict';
import { PassThrough, Writable } from 'node:stream';
import { canonicalJson } from '../src/canonical.js';
import { createBuyerCommandLineChannel } from '../src/buyer-command-line-channel.js';
import { captureApiCreditCliArguments as args } from '../src/api-credit-cli-arguments.js';
import { captureIssuedProviderCliInvocation as provider } from '../src/issued-provider-cli-invocation.js';
import { captureApiCreditCliExecutionContext as context } from '../src/api-credit-cli-execution-context.js';
import {
  decodeApiCreditRecordedHistoryProfile as decode, decodeApiCreditRecoveryInspectionProfile as single,
} from '../src/api-credit-recovery-inspection-profile.js';
import {
  RECORDED_HISTORY_CHANNEL_LIMITS as limits, readApiCreditInspectionEnvelope,
  createApiCreditRecordedHistoryInspectionCoordinator as coordinator,
} from '../src/api-credit-recovery-inspection-coordinator.js';
import {
  prepareServiceCreditRecordedHistoryInspection as prepare, runServiceCreditRecordedHistoryInspectionOwner,
} from '../src/service-credit-recovery-inspection-owner.js';
import { compareApiCreditServiceHistory as compare } from '../src/api-credit-compare-funding-history.js';
import { serviceComparisonFrames } from './compare-service-history.cases.mjs';

const F = Object.freeze;
const argv = ['--recorded-history-fd', '3', '--output-fd', '6', '--bootstrap-ms', '60000'];

function envelope(fixture) {
  const { selection, payerOptions, backendOptions } = fixture.raw;
  const requests = fixture.profiles().map(text => {
    const { requestKey, authorizationHeader } = JSON.parse(text);
    return { requestId: requestKey.requestId, authorizationHeader };
  });
  return { recordedHistoryVersion: 1, selection, payerOptions, backendOptions, requests };
}

export async function historyChannel(fixture, options = {}) {
  const input = new PassThrough(), writes = [];
  const output = new Writable({ highWaterMark: 8, write(chunk, encoding, done) {
    writes.push(chunk.toString('utf8'));
    queueMicrotask(done);
  } });
  const channel = createBuyerCommandLineChannel({ input, output, limits });
  let rows, token, controller;
  const ports = F({
    ...fixture.coordinatorPorts,
    readProfile: F(guard => readApiCreditInspectionEnvelope(channel, guard)),
    inspectOriginal: F(async (profile, requireOpening) => {
      token = profile;
      rows = await runServiceCreditRecordedHistoryInspectionOwner({
        profiles: profile, ports: fixture.recordedPorts, requireOpening,
      });
      if (options.stop) controller.requestStop();
      return options.edit ? options.edit(rows) : rows;
    }),
    writeResult: F((line, guard) => {
      guard();
      assert.equal(fixture.backendClosed, true);
      assert.equal(fixture.readerClosed, true);
      return channel.writeResult(line);
    }),
    inspect: channel.inspect, close: channel.close,
  });
  controller = coordinator({ arguments: args(argv), ports });
  const run = controller.run();
  assert.equal(controller.run(), run);
  const bytes = Buffer.from(options.input ?? canonicalJson(envelope(fixture)) + '\n');
  input.write(bytes.subarray(0, 57));
  input.end(bytes.subarray(57));
  const outcome = await run;
  assert.equal(outcome.apiCreditRecordedHistoryInspectionVersion, 1);
  assert.equal(outcome.authority, 'NONE');
  assert.equal(outcome.automaticRetry, false);
  assert.equal(outcome.nativeResourceRelease, 'NOT_ESTABLISHED');
  if (token) assert.throws(() => prepare(token), { stage: 'INPUT' });
  const view = channel.inspect();
  if (outcome.status === 'CLOSED') {
    assert.deepEqual([view.lifecycle, view.reads, view.writes, writes.length], ['CLOSED', 2, 1, 1]);
    assert.equal(writes[0], canonicalJson(rows) + '\n');
    assert.doesNotMatch(writes[0], /ServiceCredit |authorizationHeader|serializedCheckpoint|databasePath|executionId/);
  } else {
    assert.deepEqual(writes, []);
    assert.equal(outcome.outputWriteObserved, false);
  }
  return { rows, line: writes[0], outcome };
}

export async function checkHistoryChannel(check, paired) {
  await check('history command admits only distinct descriptors and no wallet input', async () => {
    assert.deepEqual(args(argv), { mode: 'RECORDED_HISTORY', recordedHistoryFd: 3, outputFd: 6, bootstrapMs: 60000 });
    const runtime = ['24.19.0', 'node', 'linux', 'x64'];
    const clean = { execArgv: [], nodeOptions: undefined, nodePath: undefined, preserveSymlinks: undefined };
    assert.deepEqual(context(argv, ...runtime, clean), args(argv));
    assert.equal(context(argv, ...runtime, { ...clean, nodeOptions: 'declared' }).mode, 'EXECUTION_CONTEXT_REFUSED');
    assert.throws(() => provider(argv, ...runtime, clean));
    for (const bad of [argv.with(1, '6'), argv.with(1, '03'), argv.with(3, '1'), argv.with(5, '60001'),
      [...argv, '--key-fd', '4'], argv.with(2, '--input-fd')]) assert.throws(() => args(bad));
    const { fixture } = await paired('matched', 1);
    const text = canonicalJson(envelope(fixture));
    assert.throws(() => single(text));
    assert.throws(() => decode(fixture.text));
    const profile = decode(text);
    profile.release();
    assert.throws(() => prepare(profile), { stage: 'INPUT' });
    const { rows, outcome } = await historyChannel(fixture);
    assert.equal(outcome.exitCode, 0);
    assert.deepEqual(rows.map(r => r.requestId), [fixture.key.requestId]);
  });

  await check('history envelope rejects malformed final selections before either open', async () => {
    const { fixture, payer, trace } = await paired('matched', 2);
    const raw = envelope(fixture), text = canonicalJson(raw);
    const change = edit => { const v = structuredClone(raw); edit(v); return canonicalJson(v); };
    for (const bad of [text + ' ', text.replace('"requests":', '"requests":[],"requests":'),
      change(v => { v.requests.length = 0; }), change(v => { v.recordedHistoryVersion = 2; }),
      change(v => { v.requests[1].grantId = 'other'; }), change(v => { v.wallet = {}; }),
      change(v => { v.requests[1].requestId = v.requests[0].requestId; }),
      change(v => { v.requests[1].authorizationHeader = 'ServiceCredit ' + 'x'.repeat(1011); }),
      change(v => { v.requests[1].authorizationHeader += '\n'; }),
      change(v => { v.requests = Array.from({ length: 101 }, (_, i) => ({ ...v.requests[0], requestId: 'r.' + i })); }),
      change(v => { v.backendOptions.databasePath = v.payerOptions.databasePath; })]) {
      const { outcome } = await historyChannel(fixture, { input: bad + '\n' });
      assert.equal(outcome.status, 'BOOTSTRAP_REFUSED');
      assert.equal(outcome.inspectionEntered, false);
    }
    assert.throws(() => decode(' '.repeat(limits.maxLineBytes + 1)));
    const large = change(v => {
      v.requests = Array.from({ length: 100 }, (_, i) => ({
        requestId: 'r.' + i, authorizationHeader: 'ServiceCredit ' + 'x'.repeat(1010),
      }));
    });
    assert.ok(Buffer.byteLength(large) > 65536);
    const token = decode(large);
    assert.equal(token.requestKeys.length, 100);
    token.release();
    assert.deepEqual([fixture.trace, trace, payer.trace], [[], [], []]);
  });

  await check('history channel requires a single complete line and EOF before inspection', async () => {
    const { fixture } = await paired('matched', 2);
    const text = canonicalJson(envelope(fixture));
    for (const input of [text + '\n{}\n', text, 'x'.repeat(limits.maxLineBytes + 1) + '\n']) {
      const { outcome } = await historyChannel(fixture, { input });
      assert.equal(outcome.inspectionEntered, false);
      assert.notEqual(outcome.exitCode, 0);
    }
    assert.deepEqual(fixture.trace, []);
  });

  await check('history output refuses reordered partial and altered results before writing', async () => {
    for (const edit of [rows => F([...rows].reverse()), rows => F([rows[0]]),
      rows => F([rows[0], F({ ...rows[1], mayStartPayment: true })]),
      rows => F([rows[0], F({ ...rows[1], grantId: 'different' })])]) {
      const { fixture } = await paired('matched', 2);
      const { outcome } = await historyChannel(fixture, { edit });
      assert.equal(outcome.status, 'CLOSE_UNKNOWN');
      assert.equal(outcome.stage, 'INSPECTION');
      assert.equal(fixture.backendCloseCalls, 1);
    }
  });

  await check('a stopped history command cannot release a completed batch', async () => {
    const { fixture } = await paired('matched', 2);
    const { outcome } = await historyChannel(fixture, { stop: true });
    assert.equal(outcome.status, 'CLOSE_UNKNOWN');
    assert.deepEqual([fixture.backendReads, fixture.backendCloseCalls], [2, 1]);
  });

  await check('comparison accepts one canonical batch without mixing detached results', async () => {
    const text = await serviceComparisonFrames(2);
    const frames = text.trimEnd().split('\n'), rows = frames.splice(4).map(line => JSON.parse(line));
    const prefix = frames.join('\n') + '\n', batch = canonicalJson(rows);
    assert.deepEqual(compare(prefix + batch + '\n'), compare(text));
    for (const bad of [batch + '\n' + canonicalJson(rows[0]), canonicalJson([rows[0]]),
      canonicalJson([...rows].reverse()), batch.replace('[', '[ '),
      batch.replace('"authority":', '"authority":"NONE","authority":'),
      canonicalJson([rows[0], { ...rows[1], mayDispatchService: true }])]) {
      assert.throws(() => compare(prefix + bad + '\n'), /FUNDING_HISTORY_COMPARISON_UNAVAILABLE/);
    }
  });
}
