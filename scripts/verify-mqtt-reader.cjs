const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { join } = require('node:path');
const test = require('node:test');
const { promisify } = require('node:util');
const { MessageReader } = require('sinetstream-nodejs');
const { startTestBroker } = require('./mqtt-test-broker.cjs');
const vectors = require('../test/fixtures/v3-python.json');

const execFileAsync = promisify(execFile);
const topic = 'test/v3/python-writer';

function writeWithPython(port, messages, signal) {
  return execFileAsync('python3', [
    join(__dirname, 'write-v3-mqtt.py'), `127.0.0.1:${port}`, topic, JSON.stringify(messages),
  ], { signal, timeout: 10_000 });
}

async function verify(reader, messages) {
  for (const { timestampUs, payloadHex } of messages) {
    assert.deepStrictEqual(await reader.read(), {
      topic,
      timestampUs: BigInt(timestampUs),
      payload: Buffer.from(payloadHex, 'hex'),
    });
  }
}

test('official Python MessageWriter reaches two independent Node.js Readers', { timeout: 20_000 }, async t => {
  const { url, port, close } = await startTestBroker();
  t.after(close);
  const primary = new MessageReader({ brokerUrl: url, topics: topic });
  const secondary = new MessageReader({ brokerUrl: url, topics: topic });
  t.after(() => Promise.all([primary.close(), secondary.close()]));
  await Promise.all([primary.connect(), secondary.connect()]);

  const shared = vectors.slice(0, -1);
  await writeWithPython(port, shared, t.signal);
  await Promise.all([verify(primary, shared), verify(secondary, shared)]);

  await primary.close();
  const remaining = vectors.slice(-1);
  await writeWithPython(port, remaining, t.signal);
  await verify(secondary, remaining);
  assert.strictEqual(await primary.read(), null);
});
