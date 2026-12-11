import { Buffer } from 'node:buffer';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { TextDecoder } from 'node:util';

import { buildFundingSpvCommitmentExpectations } from '../src/zenon/funding-spv-commitment-expectations.js';
import { observeFundingSpvCommitmentFromLocalBundle } from '../src/zenon/funding-spv-local-observer.js';

const MAX_INPUT_BYTES = 256 * 1024;
const UNKNOWN = 'FUNDING_SPV_LOCAL_OBSERVATION_UNKNOWN';

function refuse() {
  throw new TypeError(UNKNOWN);
}

export async function runFundingSpvLocalCommand(args, stdin, observe = observeFundingSpvCommitmentFromLocalBundle) {
  const started = performance.now();
  const [command] = args;
  if (args.length !== 1 || !['--prepare-expectations', '--observe'].includes(command)) refuse();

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
  if (Object.keys(selected).length !== (bounded ? 3 : 2)) refuse();
  let result;
  if (bounded) {
    const budget = selected.maximumOpenMs;
    if (!Number.isSafeInteger(budget) || budget < 1 || budget > 120000) refuse();
    const deadline = started + budget;
    if (performance.now() >= deadline) refuse();
    result = await observe(selected.input, selected.configuration, deadline);
    if (performance.now() >= deadline) refuse();
  } else {
    result = await observe(selected.input, selected.configuration);
  }
  if (result.status !== 'CONTENT_INCLUSION_OBSERVED' || result.authority !== 'NONE') refuse();
  return JSON.stringify({ version: 1, status: result.status, authority: result.authority }) + '\n';
}

if (import.meta.main) {
  try {
    const output = await runFundingSpvLocalCommand(process.argv.slice(2), process.stdin);
    process.stdout.write(output);
  } catch {
    process.stderr.write(UNKNOWN + '\n');
    process.exitCode = 4;
  }
}
