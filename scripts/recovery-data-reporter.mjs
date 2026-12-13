// One file per Node invocation. Emit only the final counts and repository path.
import { relative, sep } from 'node:path';
import process from 'node:process';

export default async function* recoverySummary(events) {
  for await (const { type, data } of events) {
    if (type !== 'test:summary') continue;
    const file = relative(process.cwd(), data.file).split(sep).join('/');
    yield JSON.stringify({ file, success: data.success, counts: data.counts }) + '\n';
  }
}
