// One file per Node invocation. Never relay test names, errors or raw diagnostics.
import { relative, sep } from 'node:path';
import process from 'node:process';

export default async function* recoverySummary(events) {
  let firstFailure;
  for await (const { type, data } of events) {
    if (type === 'test:fail' && data?.nesting === 0 && !firstFailure) {
      firstFailure = { file: data.file, number: data.testNumber };
    }
    if (type !== 'test:summary') continue;
    const file = relative(process.cwd(), data.file).split(sep).join('/');
    const summary = { file, success: data.success, counts: data.counts };
    if (data.success === false && file.startsWith('test/service-credit-zenon-')
        && firstFailure?.file === data.file && Number.isSafeInteger(firstFailure.number)
        && firstFailure.number > 0 && firstFailure.number <= data.counts?.topLevel) {
      summary.firstFailedTest = firstFailure.number;
    }
    yield JSON.stringify(summary) + '\n';
  }
}
