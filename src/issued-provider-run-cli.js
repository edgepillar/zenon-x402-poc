import { explainFailure } from './explain-failure.js';
import { runIssuedProvider } from './issued-provider-run.js';

const USAGE = 'usage: node src/issued-provider-run-cli.js <directory from issued-provider-setup-cli.js>';
const [directory] = process.argv.slice(2), stop = new AbortController();
for (const name of ['SIGINT', 'SIGTERM']) process.once(name, () => stop.abort());
try {
  if (directory === undefined) throw new Error(USAGE);
  await runIssuedProvider({ directory, signal: stop.signal, report: line => console.log(line) });
} catch (error) {
  console.error(`Provider stopped: ${explainFailure(error) ?? error.message}`);
  process.exitCode = 1;
}
