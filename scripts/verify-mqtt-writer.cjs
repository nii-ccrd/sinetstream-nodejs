const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { once } = require('node:events');
const { join } = require('node:path');
const { promisify } = require('node:util');
const { MessageWriter } = require('sinetstream-nodejs');
const { startTestBroker } = require('./mqtt-test-broker.cjs');
const vectors = require('../test/fixtures/v3-python.json');

const execFileAsync = promisify(execFile);

async function main() {
  const topic = 'test/v3/python-reader';
  const { broker, url, port, close } = await startTestBroker();
  const writer = new MessageWriter({ brokerUrl: url, topic });
  const controller = new AbortController();
  try {
    const subscribed = once(broker, 'subscribe', {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8_000)]),
    });
    const reader = execFileAsync('python3', [
      join(__dirname, 'read-v3-mqtt.py'), `127.0.0.1:${port}`, topic, String(vectors.length),
    ], { signal: controller.signal, timeout: 15_000 });
    const [[subscription], client] = await Promise.race([
      subscribed,
      reader.then(() => { throw new Error('Python MessageReader exited before subscribing'); }),
    ]);
    assert.strictEqual(client.id, 'v3-python-reader');
    assert.strictEqual(subscription.topic, topic);
    assert.strictEqual(subscription.qos, 1);

    await writer.connect();
    for (const { payloadHex, timestampUs } of vectors) {
      await writer.publish(Buffer.from(payloadHex, 'hex'), BigInt(timestampUs));
    }
    const { stdout } = await reader;
    assert.deepStrictEqual(JSON.parse(stdout), vectors.map(({ timestampUs, payloadHex }) => ({
      topic, timestampUs, payloadHex,
    })));
    console.log(`Official Python MessageReader received ${vectors.length} v3 messages over MQTT`);
  } finally {
    controller.abort();
    try {
      await writer.close();
    } finally {
      await close();
    }
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
