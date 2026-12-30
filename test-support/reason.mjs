// Why a program or a comparison has failed, in one line that somebody can read and pass on.
import { inspect } from 'node:util';

import { explainFailure } from '../src/explain-failure.js';

/** Node.js writes the warnings while everything is fine, and `assert` adds the last one to the text of a program. */
const NOTE = /^\s*$|^\(node:\d+\) |^\(Use `node --trace-|^\S+ !== 0$/;

/**
 * The line that says why a program has stopped. The other lines can name folders of this computer. `error` is also the one of `output()`
 * of a started program, with all its lines and its exit status. A program can end without a word, and then only the status is left.
 */
export function reasonOf(error) {
  // The first line of a comparison does not say what came.
  const compared = error.generatedMessage ? `Got ${inspect(error.actual)} in place of ${inspect(error.expected)}`.replaceAll('\n', ' ').slice(0, 300) : error.message;
  const text = explainFailure(error) ?? compared, [, named] = /^(?:\w*Error|[\w ]*[Ss]topped)(?: \[\w+\])?: (.+)$/m.exec(text) ?? [];
  const last = text.split('\n').findLast(line => !NOTE.test(line)), isProgram = error.expected === 0 && !error.generatedMessage;
  // Without a status, a signal has stopped it.
  const end = () => `A program ended with the status ${error.actual}. ${last === undefined ? 'It did not say why' : `Its last line: ${last.trim()}`}`;
  const reason = named ?? (isProgram ? end() : text.split('\n', 1)[0]);
  return (explainFailure({ message: reason }) ?? reason).replaceAll(process.cwd(), '.');
}
