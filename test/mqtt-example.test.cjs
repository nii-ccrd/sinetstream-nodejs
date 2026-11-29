const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { join } = require('node:path');
const test = require('node:test');
const { promisify } = require('node:util');
const { startTestBroker } = require('../scripts/mqtt-test-broker.cjs');

const execFileAsync = promisify(execFile);

test('README MQTT example sends and receives a v3 message', { timeout: 10_000 }, async t => {
  const { url, close } = await startTestBroker();
  t.after(close);
  const example = execFileAsync(process.execPath, [join(__dirname, '../examples/mqtt.cjs'), url], {
    signal: t.signal,
    timeout: 8_000,
  });
  const exited = new Promise(resolve => example.child.once('close', resolve));
  t.after(() => exited);
  const { stdout } = await example;
  assert.deepStrictEqual(JSON.parse(stdout), {
    topic: 'example/measurements',
    timestampUs: '1700000000123456',
    payloadHex: '4100ff',
  });
});
