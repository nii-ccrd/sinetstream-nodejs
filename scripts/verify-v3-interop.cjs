const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { join, resolve } = require('node:path');
const vectors = require('../test/fixtures/v3-python.json');

const adapterPath = process.argv[2];
assert.ok(adapterPath, 'Usage: npm run test:interop -- <codec module path>');
const { encode, decode } = require(resolve(adapterPath));

const frames = {};
for (const { id, timestampUs, payloadHex, wireHex } of vectors) {
  const expectedTimestampUs = BigInt(timestampUs);
  const expectedPayload = Buffer.from(payloadHex, 'hex');

  const decoded = decode(Buffer.from(wireHex, 'hex'));
  assert.strictEqual(decoded.timestampUs, expectedTimestampUs, `${id}: decoded timestamp`);
  assert.deepStrictEqual(decoded.payload, expectedPayload, `${id}: decoded payload`);

  const wire = encode(expectedPayload, expectedTimestampUs);
  assert.ok(Buffer.isBuffer(wire), `${id}: encode() must return a Buffer`);
  frames[id] = wire.toString('hex');
}
console.log(`Node.js decoded ${vectors.length} Python v3 frames`);

const verifier = spawnSync('python3', [join(__dirname, 'v3-fixtures.py'), 'verify-node'], {
  input: JSON.stringify(frames),
  stdio: ['pipe', 'inherit', 'inherit'],
});
if (verifier.error) {
  throw verifier.error;
}
process.exitCode = verifier.status ?? 1;
