import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { captureIssuedProviderCliInvocation, issuedProviderRunDiagnostic } from './issued-provider-cli-invocation.js';

const HELP = 'Issued API-credit provider source candidate; native/Linux acceptance is OPEN.\n'
  + 'node src/issued-provider-cli.js --profile-fd 3 --tls-fd 4 --input-fd 5 --output-fd 6 --bootstrap-ms 1000\n'
  + 'Linux fresh stores only, append --store-request-fd 7 --store-reply-fd 8 for two task-owned regular files.\n'
  + 'For one managed observer, append --observer-request-fd 9 --observer-reply-fd 10 after the store pair.\n'
  + 'For supervised fresh journal revisions, append --revision-request-fd 11 --revision-reply-fd 12 after the observer pair.\n'
  + 'Linux-only explicit new journal: node src/issued-provider-cli.js --initialize-journal-fd 3 --output-fd 6 --bootstrap-ms 1000\n'
  + 'For task-owned initialization, append --journal-request-fd 7 --journal-reply-fd 8 to the journal command.\n'
  + 'Stable Node.js 24.x or 26.x; plain Linux/macOS x64 or arm64 process, without Node flags or loader environment.\n'
  + 'Four distinct exclusive operator-owned FIFO ends. Public canonical profile then EOF; binary existing TLS frame then EOF.\n'
  + 'Control/output use bounded canonical JSON lines. No stdin, generated key, wallet, secret path or default profile.\n';

function packagesUnknown() {
  process.stderr.write('ISSUED_PROVIDER_PACKAGES_UNKNOWN\nISSUED_PROVIDER_HELD\n');
  return 4;
}

function held() {
  process.stderr.write('ISSUED_PROVIDER_HELD\n');
  return 4;
}

function stillReady(readState) {
  try {
    return readState() === 'READY';
  } catch {
    return false;
  }
}

export async function runIssuedProviderCli(argv) {
  const args = captureIssuedProviderCliInvocation(
    argv, process.versions.node, process.release.name, process.platform, process.arch,
    {
      execArgv: process.execArgv,
      nodeOptions: process.env.NODE_OPTIONS,
      nodePath: process.env.NODE_PATH,
      preserveSymlinks: process.env.NODE_PRESERVE_SYMLINKS,
    },
  );
  if (args.mode === 'HELP') {
    process.stdout.write(HELP);
    return 0;
  }
  if (args.mode !== 'RUN' && args.mode !== 'INITIALIZE_JOURNAL') {
    process.stderr.write('ISSUED_PROVIDER_CONTEXT_REFUSED\n');
    return 1;
  }

  // Only an explicit opening refusal establishes REFUSED. A failed readback
  // can leave hooks or files held, even before a launcher adopts its pipes.
  let state, readState;
  try {
    const admission = await import('./issued-provider-native-package-admission.js');
    state = admission.admitNativeIssuedProviderPackages();
    readState = admission.readNativeIssuedProviderPackageAdmissionState;
  } catch {
    return packagesUnknown();
  }
  if (state === 'REFUSED') {
    process.stderr.write('ISSUED_PROVIDER_PACKAGES_REFUSED\n');
    return 4;
  }
  if (state !== 'READY' || !stillReady(readState)) return packagesUnknown();
  // The first settlement loads the Zenon SDK and with it ws, which looks for two
  // optional native addons. npm installs them, and the catalog refuses native
  // code, so tell ws not to look.
  process.env.WS_NO_BUFFER_UTIL = '1';
  process.env.WS_NO_UTF_8_VALIDATE = '1';

  const journal = args.mode === 'INITIALIZE_JOURNAL';
  try {
    let launch;
    if (journal) {
      const { runNativeIssuedProviderJournalSetup } = await import('./issued-provider-native-journal-setup.js');
      launch = runNativeIssuedProviderJournalSetup;
    } else {
      const { runNativeIssuedProviderOperator } = await import('./issued-provider-native-operator.js');
      launch = runNativeIssuedProviderOperator;
    }
    if (!stillReady(readState)) return packagesUnknown();
    const result = await launch(args, readState);

    // The launcher may already have performed work. A lost readback here
    // must never look like a pre-entry refusal.
    if (!stillReady(readState)) return held();
    if (journal) {
      process.stderr.write(result.exitCode === 0 ? 'ISSUED_PROVIDER_JOURNAL_INITIALIZED\n' : 'ISSUED_PROVIDER_HELD\n');
    } else process.stderr.write(issuedProviderRunDiagnostic(result));
    return result.exitCode;
  } catch {
    return held();
  }
}

if (process.argv[1] !== undefined && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    process.exitCode = await runIssuedProviderCli(process.argv.slice(2));
  } catch {
    process.stderr.write('ISSUED_PROVIDER_ARGUMENTS_REFUSED\n');
    process.exitCode = 1;
  }
}
