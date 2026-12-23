// A shop or a buyer may already have older official packages. This runs everything that
// official-packages.test.mjs runs, with version 2.23.0 of them:
//
//   npm ci --ignore-scripts --prefix test-support/official-packages-2.23
await import('./official-packages.test.mjs?older=official-packages-2.23');
