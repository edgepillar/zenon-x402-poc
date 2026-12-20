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

/** The optional pair belongs only to Linux RUN. Keep the same plain process
 * and four-pipe admission as ordinary startup. Never select it from a profile. */
export function captureIssuedProviderCliInvocation(argv, version, release, platform, architecture, execution) {
  if (arguments.length !== 6 || !Array.isArray(argv) || types.isProxy(argv)
      || Object.getPrototypeOf(argv) !== Array.prototype) fail();
  const n = D(argv, 'length')?.value;
  if (![1, 6, 10, 14, 18].includes(n) || Reflect.ownKeys(argv).length !== n + 1) fail();
  const values = [];
  for (let i = 0; i < n; i++) {
    const d = D(argv, String(i));
    if (!d?.enumerable || !Object.hasOwn(d, 'value') || typeof d.value !== 'string') fail();
    values.push(d.value);
  }
  if (n === 1) {
    if (values[0] !== '--help') fail();
  } else if (n === 6) {
    if (values[0] !== '--initialize-journal-fd') fail();
    values[0] = '--inspect-fd';
  } else {
    if (values[2] !== '--tls-fd') fail();
    values[2] = '--key-fd';
  }
  let stores;
  if (n >= 14) {
    const [request, out, reply, input, observerRequest, obsOut, observerReply, obsIn] = values.splice(10);
    const fds = n === 18 ? [out, input, obsOut, obsIn] : [out, input];
    if (request !== '--store-request-fd' || reply !== '--store-reply-fd'
        || (n === 18 && (observerRequest !== '--observer-request-fd' || observerReply !== '--observer-reply-fd'))
        || !fds.every(s => /^[1-9][0-9]{0,3}$/u.test(s) && Number(s) >= 3 && Number(s) <= 1023)
        || new Set([values[1], values[3], values[5], values[7], ...fds]).size !== 4 + fds.length) fail();
    stores = { storeRequestFd: Number(out), storeReplyFd: Number(input) };
    if (n === 18) Object.assign(stores, { observerRequestFd: Number(obsOut), observerReplyFd: Number(obsIn) });
  }
  const selected = captureApiCreditCliExecutionContext(values, version, release, platform, architecture, execution);
  if (n === 6 && selected.mode === 'INSPECT') {
    return platform === 'linux' ? F({ mode: 'INITIALIZE_JOURNAL', profileFd: selected.inspectionFd,
      outputFd: selected.outputFd, bootstrapMs: selected.bootstrapMs }) : F({ mode: 'RUNTIME_REFUSED' });
  }
  if (selected.mode !== 'RUN') return selected;
  if (stores && platform !== 'linux') return F({ mode: 'RUNTIME_REFUSED' });
  return F({ mode: 'RUN', profileFd: selected.profileFd, tlsFd: selected.keyFd,
    inputFd: selected.inputFd, outputFd: selected.outputFd, bootstrapMs: selected.bootstrapMs, ...stores });
}
