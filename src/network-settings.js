import { SETTINGS, explained } from './explain-failure.js';
import { selectOperatorTrustedExecutionPolicy } from './zenon/operator-trusted-execution-policy-selector.js';

/**
 * The network that the settings of a program choose. If they are missing or wrong, the error says what to do. The
 * commands of this repository read the file `.env` by themselves, but the program of somebody else has to be told.
 */
export function readNetwork(environment) {
  // The check takes only a plain object. In Deno, `process.env` is none.
  try { return selectOperatorTrustedExecutionPolicy({ ...environment }); } catch (error) {
    const problem = explained(error);
    if (problem.message === SETTINGS) problem.message += ', and node --env-file=<that file> gives them to your program';
    throw problem;
  }
}
