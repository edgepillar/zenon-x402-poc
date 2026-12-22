// Installs an operator command and starts it for a test.
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { startOperatorProcess } from '../src/operator-process.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/**
 * Copies the cataloged files of a command, the smallest installation that can
 * start. npm also installs optional native addons, which a command must ignore.
 */
export function installCommand(directory, name, { addons = false } = {}) {
  const catalog = `src/${name}-module-catalog.json`;
  const { rows } = JSON.parse(readFileSync(join(ROOT, catalog), 'utf8'));
  // The catalog cannot list itself or the two modules that check it.
  const bootstrap = [catalog, `src/${name}-native-package-admission.js`, 'src/api-credit-module-source-guard.js'];
  for (const path of [...bootstrap, ...rows.map(row => row.path)]) {
    const target = join(directory, path);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(ROOT, path), target);
  }
  for (const addon of addons ? ['bufferutil', 'utf-8-validate', 'node-gyp-build'] : []) {
    const path = join('node_modules', addon);
    if (existsSync(join(ROOT, path))) cpSync(join(ROOT, path), join(directory, path), { recursive: true });
  }
  return directory;
}

/** Starts the command. A failed test must not leave it behind. */
export function startOperatorCommand(t, options) {
  const command = startOperatorProcess(options);
  t.after(() => command.kill());
  return command;
}
