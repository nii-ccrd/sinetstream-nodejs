const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { once } = require('node:events');
const { join } = require('node:path');
const test = require('node:test');
const { promisify } = require('node:util');
const { MessageWriter } = require('sinetstream-nodejs');
const { startTestBroker } = require('./mqtt-test-broker.cjs');
const vectors = require('../test/fixtures/v3-python.json');
const rawVectors = require('../test/fixtures/mqtt-user-data-only.json');

const execFileAsync = promisify(execFile);

async function verifyWriter(t, frames, userDataOnly = false) {
  const topic = 'test/v3/python-reader';
  const { broker, url, port, close } = await startTestBroker();
  t.after(close);
  const writer = new MessageWriter({ brokerUrl: url, topic, userDataOnly });
  t.after(() => writer.close());

  const subscribed = once(broker, 'subscribe', {
    signal: AbortSignal.any([t.signal, AbortSignal.timeout(8_000)]),
  });
  const reader = execFileAsync('python3', [
    join(__dirname, 'read-v3-mqtt.py'), `127.0.0.1:${port}`, topic, String(frames.length),
    ...(userDataOnly ? ['--user-data-only'] : []),
  ], { signal: t.signal, timeout: 15_000 });
  const exited = new Promise(resolve => reader.child.once('close', resolve));
  t.after(() => exited);
  const [[subscription], client] = await Promise.race([
    subscribed,
    reader.then(() => { throw new Error('Python MessageReader exited before subscribing'); }),
  ]);
  assert.strictEqual(client.id, 'v3-python-reader');
  assert.strictEqual(subscription.topic, topic);
  assert.strictEqual(subscription.qos, 1);

  await writer.connect();
  for (const { payloadHex, timestampUs } of frames) {
    await writer.publish(Buffer.from(payloadHex, 'hex'), userDataOnly ? undefined : BigInt(timestampUs));
  }
  const { stdout } = await reader;
  assert.deepStrictEqual(JSON.parse(stdout), frames.map(({ timestampUs, payloadHex }) => ({
    topic, timestampUs: userDataOnly ? '0' : timestampUs, payloadHex,
  })));
}

test('Node.js MessageWriter reaches the official Python MessageReader', { timeout: 20_000 },
  t => verifyWriter(t, vectors));

test('Node.js raw MessageWriter interoperates with the official Python MessageReader', { timeout: 20_000 },
  t => verifyWriter(t, rawVectors, true));
