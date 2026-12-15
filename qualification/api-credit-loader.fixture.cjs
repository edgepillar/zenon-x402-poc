// Read the same application row through both ordinary CommonJS JSON imports.
const path = require('path').posix.join('src', 'canonical.js');
module.exports = [
  require('../src/api-credit-module-catalog.json'),
  require('../src/issued-provider-module-catalog.json'),
].map(catalog => catalog.rows.find(row => row.path === path));
