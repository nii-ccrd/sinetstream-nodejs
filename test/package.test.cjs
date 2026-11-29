const assert = require('node:assert/strict');
const test = require('node:test');

test('loads the package entry point by name from CommonJS', () => {
  const sinetstream = require('sinetstream-nodejs');

  assert.strictEqual(sinetstream, require('../src/index.js'));
});
