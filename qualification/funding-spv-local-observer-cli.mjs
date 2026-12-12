import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { isDeepStrictEqual, TextDecoder } from 'node:util';

import { buildFundingSpvCommitmentExpectations } from '../src/zenon/funding-spv-commitment-expectations.js';
import {
  checkFundingSpvLocalBundle, observeFundingSpvCommitmentFromLocalBundle,
} from '../src/zenon/funding-spv-local-observer.js';

const MAX_INPUT_BYTES = 256 * 1024;
const UNKNOWN = 'FUNDING_SPV_LOCAL_OBSERVATION_UNKNOWN';

function refuse() {
  throw new TypeError(UNKNOWN);
}

export async function runFundingSpvLocalCommand(args, stdin, observe = observeFundingSpvCommitmentFromLocalBundle,
  checkBundle = checkFundingSpvLocalBundle) {
  const started = performance.now();
  const [command] = args;
  if (args.length !== 1 || !['--prepare-expectations', '--check-bundle', '--observe'].includes(command)) refuse();

  const chunks = [];
  let size = 0;
  for await (const chunk of stdin) {
    size += chunk.length;
    if (size > MAX_INPUT_BYTES) refuse();
    chunks.push(chunk);
  }
  const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks, size));
  const selected = JSON.parse(raw);
  // Exact encoding rejects duplicate keys and numbers that do not round-trip.
  if (raw !== JSON.stringify(selected) + '\n') refuse();

  if (command === '--prepare-expectations') {
    return JSON.stringify(buildFundingSpvCommitmentExpectations(selected)) + '\n';
  }
  if (selected === null || typeof selected !== 'object'
      || !Object.hasOwn(selected, 'input') || !Object.hasOwn(selected, 'configuration')) refuse();

  const bounded = Object.hasOwn(selected, 'maximumOpenMs');
  const boundCommitment = Object.hasOwn(selected, 'commitmentMomentumHash');
  if (Object.keys(selected).length !== 2 + Number(bounded) + Number(boundCommitment)
      || (boundCommitment && !bounded)) refuse();
  const commitment = selected.commitmentMomentumHash;
  if (boundCommitment && (typeof commitment !== 'string' || !/^[0-9a-f]{64}$/u.test(commitment)
      || commitment.length !== 64 || commitment === '0'.repeat(64))) refuse();
  const budget = selected.maximumOpenMs;
  if (bounded && (!Number.isSafeInteger(budget) || budget < 1 || budget > 120000)) refuse();
  const deadline = bounded ? started + budget : Infinity;
  if (command === '--check-bundle') {
    if (!bounded || performance.now() >= deadline) refuse();
    const receipt = boundCommitment
      ? await checkBundle(selected.input, selected.configuration, deadline, commitment)
      : await checkBundle(selected.input, selected.configuration, deadline);
    const expected = { status: 'PINNED_LOCAL_BUNDLE_INPUTS_MATCH', checkedFiles: 9,
      nativeExecutions: 0, authority: 'NONE' };
    const inputSha256 = createHash('sha256').update(raw).digest('hex');
    if (!isDeepStrictEqual(receipt, expected) || performance.now() >= deadline) refuse();
    return JSON.stringify({ version: 1, ...expected, inputSha256 }) + '\n';
  }
  const expectations = buildFundingSpvCommitmentExpectations(selected.input);
  if (performance.now() >= deadline) refuse();
  const result = boundCommitment ? await observe(selected.input, selected.configuration, deadline, commitment)
    : bounded ? await observe(selected.input, selected.configuration, deadline)
    : await observe(selected.input, selected.configuration);
  const status = 'CONTENT_INCLUSION_OBSERVED', authority = 'NONE';
  if (!isDeepStrictEqual(result, { status, authority, contextFingerprint: expectations.context_fingerprint,
    verificationTip: expectations.verification_tip, target: expectations.targets[0] })) refuse();
  if (!bounded) return JSON.stringify({ version: 1, status, authority }) + '\n';

  const inputSha256 = createHash('sha256').update(raw).digest('hex');
  if (performance.now() >= deadline) refuse();
  return JSON.stringify({ version: 2, status, authority, inputSha256 }) + '\n';
}

if (import.meta.main) {
  try {
    const output = await runFundingSpvLocalCommand(process.argv.slice(2), process.stdin);
    process.stdout.write(output);
  } catch {
    const marker = process.argv[2] === '--check-bundle' ? 'FUNDING_SPV_LOCAL_BUNDLE_INPUTS_UNKNOWN' : UNKNOWN;
    process.stderr.write(marker + '\n');
    process.exitCode = 4;
  }
}
