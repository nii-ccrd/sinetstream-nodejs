const assert = require('node:assert/strict');
const { once } = require('node:events');
const test = require('node:test');
const mqtt = require('mqtt');
const { MessageWriter, decode } = require('sinetstream-nodejs');
const { startTestBroker } = require('../scripts/mqtt-test-broker.cjs');

const topic = 'test/v3/writer';
const timestampUs = 1_700_000_000_123_456n;

test('MessageWriter publishes v3 through MQTT 3.1.1 at QoS 0, 1 and 2', { timeout: 10_000 }, async t => {
  const auth = { username: 'test-writer', password: 'test-password' };
  const { url, close } = await startTestBroker({
    authenticate(_client, username, password, done) {
      done(null, username === auth.username && password?.toString() === auth.password);
    },
  });
  t.after(close);
  const subscriber = await mqtt.connectAsync(url, { ...auth, reconnectPeriod: 0 }, false);
  t.after(() => subscriber.endAsync(true));
  await subscriber.subscribeAsync(topic, { qos: 2 });

  const refused = new MessageWriter({ brokerUrl: url, topic, ...auth, password: 'invalid-password' });
  await assert.rejects(refused.connect(), { code: 5 });
  await refused.close();

  for (const qos of [0, 1, 2]) {
    const writer = new MessageWriter({ brokerUrl: url, topic, qos, ...auth });
    try {
      const connecting = writer.connect();
      assert.strictEqual(writer.connect(), connecting);
      await connecting;
      const payload = Buffer.from([qos, 0x80, 0xff]);
      const message = once(subscriber, 'message', { signal: AbortSignal.timeout(3_000) });
      const [[receivedTopic, wire, packet]] = await Promise.all([message, writer.publish(payload, timestampUs)]);
      assert.strictEqual(receivedTopic, topic);
      assert.strictEqual(packet.qos, qos);
      assert.deepStrictEqual(decode(wire), { payload, timestampUs });
    } finally {
      await writer.close();
    }
  }
});

test('MessageWriter validates configuration and rejects publish outside a live connection', async () => {
  const options = { brokerUrl: 'mqtt://localhost', topic };
  assert.throws(() => new MessageWriter({ ...options, topic: 'test/+' }), TypeError);
  assert.throws(() => new MessageWriter({ ...options, topic: 'test/\ud800' }), TypeError);
  assert.throws(() => new MessageWriter({ ...options, brokerUrl: 'https://localhost' }), TypeError);
  assert.throws(() => new MessageWriter({ ...options, tls: {} }), TypeError);
  assert.throws(() => new MessageWriter({ ...options, password: 'test' }), TypeError);
  assert.throws(() => new MessageWriter({ ...options, qos: 3 }), RangeError);
  assert.throws(() => new MessageWriter({ ...options, timeoutMs: 0 }), RangeError);

  const writer = new MessageWriter(options);
  await assert.rejects(writer.publish(Buffer.alloc(0), 0n), /await connect/);
  const closing = writer.close();
  assert.strictEqual(writer.close(), closing);
  await closing;
  await assert.rejects(writer.connect(), /writer is closed/);
  await assert.rejects(writer.publish(Buffer.alloc(0), 0n), /writer is closed/);
});

test('MessageWriter close cancels an in-progress connection', { timeout: 5_000 }, async t => {
  const { url, close } = await startTestBroker({ preConnect() {} });
  t.after(close);
  const writer = new MessageWriter({ brokerUrl: url, topic });
  const connecting = assert.rejects(writer.connect(), /writer is closed/);
  await writer.close();
  await connecting;
});

test('MessageWriter rejects on connection timeout and releases the transport', { timeout: 5_000 }, async t => {
  const { url, close } = await startTestBroker({ preConnect() {} });
  t.after(close);
  const writer = new MessageWriter({ brokerUrl: url, topic, timeoutMs: 500 });
  t.after(() => writer.close());
  await assert.rejects(writer.connect(), /MQTT connection timed out/);
});

for (const action of ['close', 'timeout', 'disconnect']) {
  test(`MessageWriter rejects an unacknowledged publish on ${action}`, { timeout: 6_000 }, async t => {
    const received = Promise.withResolvers();
    const broker = await startTestBroker({
      authorizePublish(client, _packet, _done) {
        received.resolve(client);
      },
    });
    t.after(broker.close);
    const writer = new MessageWriter({ brokerUrl: broker.url, topic, timeoutMs: 1_000 });
    t.after(() => writer.close());
    await writer.connect();
    await assert.rejects(writer.publish('not a Buffer', 0n), TypeError);

    const expected = {
      close: /writer is closed/,
      timeout: /MQTT publish timed out/,
      disconnect: /MQTT connection closed/,
    }[action];
    const sending = assert.rejects(writer.publish(Buffer.alloc(0), 0n), expected);
    const client = await received.promise;
    if (action === 'close') {
      await writer.close();
    }
    if (action === 'disconnect') {
      client.close();
    }
    await sending;
    await assert.rejects(writer.publish(Buffer.alloc(0), 0n), expected);
  });
}
