import { types } from 'node:util';
import { captureApiCreditCliExecutionContext } from './api-credit-cli-execution-context.js';

const F=Object.freeze,D=Object.getOwnPropertyDescriptor;
function fail(){throw new TypeError('ISSUED_PROVIDER_CLI_ARGUMENTS');}

// Only a held RUN result can carry this additional observation. Keep
// the existing final status line, including when profile I/O failed.
export function issuedProviderRunDiagnostic(result) {
  if (result.exitCode === 0) return 'ISSUED_PROVIDER_CLOSED\n';
  if (result.exitCode === 1) return 'ISSUED_PROVIDER_INPUT_REFUSED\n';
  if (result.exitCode === 4 && result.status === 'HELD'
      && D(result, 'publicProfileDecodeFailed')?.value === true) {
    return 'ISSUED_PROVIDER_PUBLIC_PROFILE_DECODE_FAILED\nISSUED_PROVIDER_HELD\n';
  }
  return 'ISSUED_PROVIDER_HELD\n';
}

/** Only explicit Linux invocations can pass private task owner descriptors.
 * Keep journal setup and provider startup options separate. */
export function captureIssuedProviderCliInvocation(argv, version, release, platform, architecture, execution) {
  if (arguments.length !== 6 || !Array.isArray(argv) || types.isProxy(argv)
      || Object.getPrototypeOf(argv) !== Array.prototype) fail();
  const n = D(argv, 'length')?.value;
  if (![1, 6, 10, 14, 18, 22].includes(n) || Reflect.ownKeys(argv).length !== n + 1) fail();
  const values = [];
  for (let i = 0; i < n; i++) {
    const d = D(argv, String(i));
    if (!d?.enumerable || !Object.hasOwn(d, 'value') || typeof d.value !== 'string') fail();
    values.push(d.value);
  }
  const journal = values[0] === '--initialize-journal-fd';
  let journalChannel;
  if (n === 1) {
    if (values[0] !== '--help') fail();
  } else if (journal) {
    if (n !== 6 && n !== 10) fail();
    if (n === 10) {
      const [request, out, reply, input] = values.splice(6);
      if (request !== '--journal-request-fd' || reply !== '--journal-reply-fd'
          || ![out, input].every(s => /^[1-9][0-9]{0,3}$/u.test(s) && Number(s) >= 3 && Number(s) <= 1023)
          || new Set([values[1], values[3], out, input]).size !== 4) fail();
      journalChannel = { journalRequestFd: Number(out), journalReplyFd: Number(input) };
    }
    values[0] = '--inspect-fd';
  } else {
    if (n === 6 || values[2] !== '--tls-fd') fail();
    values[2] = '--key-fd';
  }
  let stores;
  if (n >= 14) {
    const used = new Set([values[1], values[3], values[5], values[7]]);
    stores = {};
    for (const role of ['store', 'observer', 'revision']) {
      if (values.length === 10) break;
      const [request, out, reply, input] = values.splice(10, 4);
      if (request !== '--' + role + '-request-fd' || reply !== '--' + role + '-reply-fd') fail();
      for (const fd of [out, input]) {
        if (!/^[1-9][0-9]{0,3}$/u.test(fd) || Number(fd) < 3 || Number(fd) > 1023 || used.has(fd)) fail();
        used.add(fd);
      }
      stores[role + 'RequestFd'] = Number(out);
      stores[role + 'ReplyFd'] = Number(input);
    }
  }
  const selected = captureApiCreditCliExecutionContext(values, version, release, platform, architecture, execution);
  if (journal && selected.mode === 'INSPECT') {
    return platform === 'linux' ? F({ mode: 'INITIALIZE_JOURNAL', profileFd: selected.inspectionFd,
      outputFd: selected.outputFd, bootstrapMs: selected.bootstrapMs, ...journalChannel }) : F({ mode: 'RUNTIME_REFUSED' });
  }
  if (selected.mode !== 'RUN') return selected;
  if (stores && platform !== 'linux') return F({ mode: 'RUNTIME_REFUSED' });
  return F({ mode: 'RUN', profileFd: selected.profileFd, tlsFd: selected.keyFd,
    inputFd: selected.inputFd, outputFd: selected.outputFd, bootstrapMs: selected.bootstrapMs, ...stores });
}
