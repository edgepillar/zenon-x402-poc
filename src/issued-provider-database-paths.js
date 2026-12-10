// The caller has already validated the canonical database paths. The intake
// store reserves its entire basename-and-hyphen namespace on either layout.
export function issuedProviderDatabasePaths(serviceStore, intakeStore) {
  const { databasePath } = serviceStore;
  const intakePath = intakeStore.databasePath;
  const intakePrefix = intakePath + '-';
  const serviceCompanions = ['-journal', '-wal', '-shm'].map(suffix => databasePath + suffix);
  const servicePaths = [databasePath, ...serviceCompanions];
  if (servicePaths.some(path => path === intakePath || path.startsWith(intakePrefix))) return null;
  return Object.freeze({
    files: Object.freeze([databasePath, intakePath, ...serviceCompanions, intakePath + '-journal']),
    intakePrefix,
  });
}

export function issuedProviderDatabasePathsOverlap(left, right) {
  return left.files.some(path => right.files.includes(path) || path.startsWith(right.intakePrefix))
    || right.files.some(path => path.startsWith(left.intakePrefix));
}
