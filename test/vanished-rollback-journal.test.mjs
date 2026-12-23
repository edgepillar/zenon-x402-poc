// SQLite removes its rollback journal at the end of each write. Another process that checks the
// files of a store at this moment can find a name without a file, or a file that has no name any
// more. That is no reason to refuse the store. It was one of the causes of a refused snapshot in CI.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import test from 'node:test';

import {
  assertCleanClose, createProvider, createWorkspace, freePort, fundProvider, openObserver, providerProfile, readIntake, readLedger,
} from '../test-support/issued-provider-native-fixture.mjs';

const { lstatSync, readdirSync } = fs;

/** Runs `work` while the journal of this database vanishes under the eyes of whoever looks at it. */
function whileJournalVanishes(databasePath, how, work) {
  const journal = `${databasePath}-journal`;
  let vanished = false;
  function remove() {
    const file = fs.openSync(journal, 'r');
    fs.unlinkSync(journal);
    vanished = true;
    try { return fs.fstatSync(file, { bigint: true }); } finally { fs.closeSync(file); }
  }
  fs.writeFileSync(journal, '', { mode: 0o600 });
  if (how === 'name without a file') {
    fs.readdirSync = (...args) => {
      const names = readdirSync(...args);
      if (!vanished) remove();
      return names;
    };
  } else fs.lstatSync = (path, options) => (path === journal && !vanished ? remove() : lstatSync(path, options));
  syncBuiltinESMExports();
  try { return work(); } finally {
    Object.assign(fs, { lstatSync, readdirSync });
    syncBuiltinESMExports();
    assert.equal(vanished, true, 'nobody looked at the journal');
  }
}

test('a store stays usable when its writer removes the journal at the wrong moment', { timeout: 120_000 }, async t => {
  const { directory, tls } = createWorkspace(t), port = await freePort(), profile = providerProfile(directory, port);
  const { application } = createProvider(profile, tls);
  t.after(() => application.close().catch(() => {}));
  await application.start();
  await fundProvider(application, profile, port, tls.cert);
  await assertCleanClose(application, port);

  const [{ binding }] = readIntake(profile, store => store.loadBound());
  const observerPath = `${profile.funding.observerRoot}/${binding.observerFileName}`;
  function readObserver() {
    const observer = openObserver(profile, binding);
    try { return observer.load().state; } finally { observer.close(); }
  }
  const stores = [
    ['intake', profile.intakeStore.databasePath, () => readIntake(profile, store => store.loadBound()), 'ZENON_FUNDING_INTAKE_STORE_UNSAFE_FILE'],
    ['observer', observerPath, readObserver, 'ZENON_FUNDING_OBSERVER_STORE_UNSAFE_FILE'],
    ['ledger', profile.serviceStore.databasePath, () => readLedger(profile).ledger.state, 'SERVICE_CREDIT_STORE_UNSAFE_FILE'],
  ];
  for (const [name, path, read, code] of stores) {
    const expected = read();
    // The ledger asks for the journal by its name and never lists the folder.
    const ways = name === 'ledger' ? ['file without a name'] : ['name without a file', 'file without a name'];
    for (const how of ways) assert.deepEqual(whileJournalVanishes(path, how, read), expected, `${name}: ${how}`);

    // A journal with a second name could change unnoticed. It is still refused.
    fs.writeFileSync(`${path}-journal`, '', { mode: 0o600 });
    fs.linkSync(`${path}-journal`, `${directory}/second-name`);
    assert.throws(read, { code }, name);
    for (const file of [`${path}-journal`, `${directory}/second-name`]) fs.unlinkSync(file);
    assert.deepEqual(read(), expected);
  }
});
