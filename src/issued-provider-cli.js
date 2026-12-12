import process from 'node:process';
import { types } from 'node:util';
import { pathToFileURL } from 'node:url';
import { captureIssuedProviderCliInvocation } from './issued-provider-cli-invocation.js';

const HELP='Issued API-credit provider source candidate; native/Linux acceptance is OPEN.\n'
 +'node src/issued-provider-cli.js --profile-fd 3 --tls-fd 4 --input-fd 5 --output-fd 6 --bootstrap-ms 1000\n'
 +'Linux-only explicit new journal: node src/issued-provider-cli.js --initialize-journal-fd 3 --output-fd 6 --bootstrap-ms 1000\n'
 +'Stable Node.js 24.x; plain Linux/macOS x64/arm64 process, without Node flags or loader environment.\n'
 +'Four distinct exclusive operator-owned FIFO ends. Public canonical profile then EOF; binary existing TLS frame then EOF.\n'
 +'Control/output use bounded canonical JSON lines. No stdin, generated key, wallet, secret path or default profile.\n';

async function admitProviderPackages() {
 const admission=await import('./issued-provider-native-package-admission.js');
 return admission.admitNativeIssuedProviderPackages()==='READY'
  ?admission.readNativeIssuedProviderPackageAdmissionState:null;
}

async function loadProviderOperator(readPackageState) {
 // Resolve from this cataloged CLI after the ordinary loader hooks are active.
 const operator=await import('./issued-provider-native-operator.js');
 if(readPackageState()!=='READY')throw new TypeError('ISSUED_PROVIDER_PACKAGES_REFUSED');
 return operator;
}

/** Fixed qualification callers supply the two owned loss ports. There is no
 * public CLI argument that selects this path or changes module admission. */
export async function runIssuedProviderQualificationLoss(args,selectProfile,mount,fundingLoss) {
 if(arguments.length!==4||process.platform!=='linux'||process.versions.node!=='24.19.0'
    ||args?.mode!=='RUN'||typeof fundingLoss!=='boolean'
    ||![selectProfile,mount].every(fn=>typeof fn==='function'&&!types.isProxy(fn)&&Object.isFrozen(fn)))
  throw new TypeError('ISSUED_PROVIDER_QUALIFICATION_REFUSED');
 const readPackageState=await admitProviderPackages();
 if(readPackageState===null)throw new TypeError('ISSUED_PROVIDER_PACKAGES_REFUSED');
 const operator=await loadProviderOperator(readPackageState);
 const run=fundingLoss?operator.runNativeIssuedProviderFundingLossOperator:operator.runNativeIssuedProviderServiceLossOperator;
 return run(args,readPackageState,selectProfile,mount);
}

export async function runIssuedProviderCli(argv){
 const args=captureIssuedProviderCliInvocation(argv,process.versions.node,process.release.name,process.platform,process.arch,{execArgv:process.execArgv,nodeOptions:process.env.NODE_OPTIONS,nodePath:process.env.NODE_PATH,preserveSymlinks:process.env.NODE_PRESERVE_SYMLINKS});
 if(args.mode==='HELP'){process.stdout.write(HELP);return 0;}
 if(args.mode!=='RUN'&&args.mode!=='INITIALIZE_JOURNAL'){process.stderr.write('ISSUED_PROVIDER_CONTEXT_REFUSED\n');return 1;}
 try{const readPackageState=await admitProviderPackages();if(readPackageState===null){process.stderr.write('ISSUED_PROVIDER_PACKAGES_REFUSED\n');return 4;}
  if(args.mode==='INITIALIZE_JOURNAL'){
   const {runNativeIssuedProviderJournalSetup}=await import('./issued-provider-native-journal-setup.js');if(readPackageState()!=='READY')throw Error();
   const result=await runNativeIssuedProviderJournalSetup(args,readPackageState);process.stderr.write(result.exitCode===0?'ISSUED_PROVIDER_JOURNAL_INITIALIZED\n':'ISSUED_PROVIDER_HELD\n');return result.exitCode;
  }
  const {runNativeIssuedProviderOperator}=await loadProviderOperator(readPackageState);
  const result=await runNativeIssuedProviderOperator(args,readPackageState);process.stderr.write(result.exitCode===0?'ISSUED_PROVIDER_CLOSED\n':result.exitCode===1?'ISSUED_PROVIDER_INPUT_REFUSED\n':'ISSUED_PROVIDER_HELD\n');return result.exitCode;
 }catch{process.stderr.write('ISSUED_PROVIDER_HELD\n');return 4;}
}
if(process.argv[1]!==undefined&&pathToFileURL(process.argv[1]).href===import.meta.url){try{process.exitCode=await runIssuedProviderCli(process.argv.slice(2));}catch{process.stderr.write('ISSUED_PROVIDER_ARGUMENTS_REFUSED\n');process.exitCode=1;}}
