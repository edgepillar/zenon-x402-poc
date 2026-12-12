import { join, sep } from 'node:path';

function databaseReserves(scope, path) {
  return path.startsWith(scope.intakePrefix)
    || scope.files.some(file => path === file || path.startsWith(file + sep));
}

// The original transaction hash is unknown at startup. Reserve only the
// names the intake can derive, including their SQLite sidecar namespace.
function observerReserves(scope, path) {
  if (!path.startsWith(scope.observerPrefix)) return false;
  const name = path.slice(scope.observerPrefix.length).split(sep, 1)[0];
  return /^[a-f0-9]{64}\.sqlite(?:-|$)/u.test(name);
}

function observerConflicts(stores, observer) {
  return databaseReserves(stores, observer.observerRoot)
    || observer.observerPrefix.startsWith(stores.intakePrefix)
    || stores.files.some(path => observerReserves(observer, path));
}

// Callers supply canonical absolute paths. The intake store checks every
// sibling starting with its basename and a hyphen, including directories.
export function issuedProviderDatabasePaths(serviceStore, intakeStore, observerRoot) {
  const { databasePath } = serviceStore;
  const intakePath = intakeStore.databasePath;
  const intakePrefix = intakePath + '-';
  const serviceCompanions = ['-journal', '-wal', '-shm'].map(suffix => databasePath + suffix);
  const servicePaths = [databasePath, ...serviceCompanions];
  if (servicePaths.some(path => path === intakePath || path.startsWith(intakePrefix)
      || path.startsWith(intakePath + sep) || intakePath.startsWith(path + sep))) return null;
  const scope = Object.freeze({
    files: Object.freeze([databasePath, intakePath, ...serviceCompanions, intakePath + '-journal']),
    intakePrefix,
    observerRoot,
    observerPrefix: join(observerRoot, 'funding-observer-'),
  });
  return observerConflicts(scope, scope) ? null : scope;
}

export function issuedProviderDirectoryFits(scope, directory) {
  return !databaseReserves(scope, directory) && !observerReserves(scope, directory);
}

export function issuedProviderDatabasePathsOverlap(left, right) {
  return left.files.some(path => databaseReserves(right, path))
    || right.files.some(path => databaseReserves(left, path))
    || observerConflicts(left, right) || observerConflicts(right, left);
}
