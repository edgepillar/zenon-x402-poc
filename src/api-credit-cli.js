import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { captureApiCreditCliExecutionContext } from './api-credit-cli-execution-context.js';
import { isApiCreditPublicProfileRefusal, API_CREDIT_PUBLIC_PROFILE_REFUSAL_STDERR } from './api-credit-operator-result.js';

const HELP = 'API credit operator source candidate (native acceptance is OPEN).\n'
  + 'node src/api-credit-cli.js --profile-fd 3 --key-fd 4 --input-fd 5 --output-fd 6 --bootstrap-ms 1000\n'
  + 'Linux fresh spending store only, append --spending-request-fd 7 --spending-reply-fd 8 for two task-owned regular files.\n'
  + 'Candidate runtime: stable Node.js 24.x or 26.x; Linux/macOS x64 or arm64 compatibility only.\n'
  + 'Candidate context: no Node flags; unset NODE_OPTIONS, NODE_PATH and NODE_PRESERVE_SYMLINKS.\n'
  + 'RUN also requires the reviewed ordinary package byte catalog before pipe adoption.\n'
  + 'Supply four distinct, exclusive POSIX FIFO ends owned by the operator.\n'
  + 'Profile: canonical public bootstrap JSON terminated by EOF.\n'
  + 'Non-DP V3 explicitly selects LOOPBACK_QUALIFICATION_V1 with a port and the same CA; V2 keeps public read routes.\n'
  + 'Key: exactly 32 existing private-key bytes terminated by EOF.\n'
  + 'Input/output: bounded explicit original-funding and service commands.\n'
  + 'History only: node src/api-credit-cli.js --inspect-fd 3 --output-fd 6 --bootstrap-ms 1000\n'
  + 'Inspect input: one canonical recovery envelope and its existing service proof, then EOF.\n'
  + 'Recorded result: node src/api-credit-cli.js --recorded-result-fd 3 --output-fd 6 --bootstrap-ms 1000\n'
  + 'V1 uses the original and proof. V2 also requires the exact unanswered request under grant quarantine. Neither permits dispatch.\n'
  + 'Recorded history: node src/api-credit-cli.js --recorded-history-fd 3 --output-fd 6 --bootstrap-ms 60000\n'
  + 'One grant and 1 to 100 original IDs with existing proofs. Returns one ordered array after both stores close.\n'
  + 'Funding or quarantine history: node src/api-credit-cli.js --funding-inspect-fd 3 --output-fd 6 --bootstrap-ms 1000\n'
  + 'Funding input V1 uses the original checkpoint and pins. V2 adds the unanswered originalRequestJson for a held grant. No service proof or resend.\n'
  + 'Provider grant history: node src/api-credit-cli.js --funding-grant-query-fd 3 --output-fd 6 --bootstrap-ms 1000\n'
  + 'Query input: ready version one, or explicit existing-custody version two with independent full-profile pins; no key or resend.\n'
  + 'Signer history: node src/api-credit-cli.js --signer-inspect-fd 3 --output-fd 6 --bootstrap-ms 1000\n'
  + 'Signer output contains private existing signed-payment DATA; history grants no dispatch.\n'
  + 'No stdin, environment secret, mnemonic, generated key or default profile.\n';

/** Single documented candidate entry. Parsing/help never import the native
 * launcher or load an SDK/key. Operational bytes use only explicit pipes. */
export async function runApiCreditCli(argv) {
  const args = captureApiCreditCliExecutionContext(argv, process.versions?.node, process.release?.name, process.platform, process.arch, {
    execArgv: process.execArgv, nodeOptions: process.env.NODE_OPTIONS, nodePath: process.env.NODE_PATH, preserveSymlinks: process.env.NODE_PRESERVE_SYMLINKS,
  });
  if (args.mode === 'HELP') { process.stdout.write(HELP); return 0; }
  if (args.mode === 'RUNTIME_REFUSED') { process.stderr.write('API_CREDIT_OPERATOR_RUNTIME_REFUSED\n'); return 1; }
  if (args.mode === 'EXECUTION_CONTEXT_REFUSED') { process.stderr.write('API_CREDIT_OPERATOR_CONTEXT_REFUSED\n'); return 1; }
  let packageState = null;
  if (args.mode === 'RUN') {
    try {
      const admission = await import('./api-credit-native-package-admission.js');
      const state = admission.admitNativeApiCreditPackages();
      if (state === 'REFUSED') { process.stderr.write('API_CREDIT_OPERATOR_PACKAGES_REFUSED\n'); return 1; }
      if (state !== 'READY' || admission.readNativeApiCreditPackageAdmissionState() !== 'READY') {
        process.stderr.write('API_CREDIT_OPERATOR_PACKAGES_UNKNOWN\n'); return 4;
      }
      // ws looks for two optional native addons, and npm installs them. The
      // catalog refuses native code, so tell ws not to look.
      process.env.WS_NO_BUFFER_UTIL = '1';
      process.env.WS_NO_UTF_8_VALIDATE = '1';
      await import('./api-credit-native-package-entries.js');
      packageState = admission.readNativeApiCreditPackageAdmissionState;
      if (packageState() !== 'READY') {
        process.stderr.write('API_CREDIT_OPERATOR_PACKAGES_UNKNOWN\n'); return 4;
      }
    } catch { process.stderr.write('API_CREDIT_OPERATOR_PACKAGES_UNKNOWN\n'); return 4; }
  }
  let result;
  try {
    if (args.mode === 'ORIGINAL_GRANT_QUERY') {
      const { runNativeApiCreditOriginalGrantQuery } = await import('./zenon/native-api-credit-recovery-inspection-launcher.js');
      result = await runNativeApiCreditOriginalGrantQuery(args);
    } else if (args.mode === 'FUNDING_INSPECT') {
      const { runNativeApiCreditFundingInspection } = await import('./zenon/native-api-credit-recovery-inspection-launcher.js');
      result = await runNativeApiCreditFundingInspection(args);
    } else if (args.mode === 'RECORDED_HISTORY') {
      const { runNativeApiCreditRecordedHistoryInspection } = await import('./zenon/native-api-credit-recovery-inspection-launcher.js');
      result = await runNativeApiCreditRecordedHistoryInspection(args);
    } else if (args.mode === 'RECORDED_RESULT') {
      const { runNativeApiCreditRecordedResultInspection } = await import('./zenon/native-api-credit-recovery-inspection-launcher.js');
      result = await runNativeApiCreditRecordedResultInspection(args);
    } else if (args.mode === 'SIGNER_INSPECT') {
      const { runNativeApiCreditSignerInspection } = await import('./zenon/native-api-credit-recovery-inspection-launcher.js');
      result = await runNativeApiCreditSignerInspection(args);
    } else if (args.mode === 'INSPECT') {
      const { runNativeApiCreditRecoveryInspection } = await import('./zenon/native-api-credit-recovery-inspection-launcher.js');
      result = await runNativeApiCreditRecoveryInspection(args);
    } else {
      const { runNativeApiCreditOperator } = await import('./zenon/native-api-credit-operator-launcher.js');
      // Package code may catch a refused optional resolution. Check sticky
      // admission again before any launcher function can adopt the pipes/key.
      if (packageState === null || packageState() !== 'READY') {
        process.stderr.write('API_CREDIT_OPERATOR_PACKAGES_UNKNOWN\n'); return 4;
      }
      result = await runNativeApiCreditOperator(args, packageState);
    }
  } catch {
    process.stderr.write('API_CREDIT_OPERATOR_CLOSE_UNKNOWN\n'); return 4;
  }
  // Never append status to the already-owned/closed command result pipe.
  process.stderr.write(result.exitCode === 0 ? 'API_CREDIT_OPERATOR_CLOSED\n'
    : result.exitCode === 1 ? args.mode === 'RUN' && isApiCreditPublicProfileRefusal(result)
      ? API_CREDIT_PUBLIC_PROFILE_REFUSAL_STDERR : 'API_CREDIT_OPERATOR_BOOTSTRAP_REFUSED\n' : 'API_CREDIT_OPERATOR_CLOSE_UNKNOWN\n');
  return result.exitCode;
}

if (process.argv[1] !== undefined && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try { process.exitCode = await runApiCreditCli(process.argv.slice(2)); }
  catch { process.stderr.write('API_CREDIT_CLI_ARGUMENTS_REFUSED\n'); process.exitCode = 1; }
}
