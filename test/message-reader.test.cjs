const assert = require('node:assert/strict');
const { once } = require('node:events');
const test = require('node:test');
const { MessageReader, encode } = require('sinetstream-nodejs');
const { startTestBroker } = require('../scripts/mqtt-test-broker.cjs');

const topic = 'test/v3/reader';
const timestampUs = 1_700_000_000_123_456n;

async function setup(t, options = {}, brokerOptions) {
  const { broker, url, close } = await startTestBroker(brokerOptions);
  t.after(close);
  const reader = new MessageReader({ brokerUrl: url, topics: topic, ...options });
  t.after(() => reader.close());
  return { broker, reader };
}

function publish(broker, payload, destination = topic) {
  return new Promise((resolve, reject) => {
    broker.publish({ topic: destination, payload, qos: 1, retain: false }, error => {
      if (error) reject(error);
      else resolve();
    });
  });
}

test('MessageReader receives actual topic, exact timestamp and bytes in read order', { timeout: 5_000 }, async t => {
  const { broker, reader } = await setup(t, { topics: ['test/v3/+', 'test/other/#'] });
  await assert.rejects(reader.read(), /await connect/);
  const connecting = reader.connect();
  assert.strictEqual(reader.connect(), connecting);
  await connecting;

  const first = reader.read();
  const second = reader.read();
  const payload = Buffer.from([0, 128, 255]);
  await publish(broker, encode(payload, timestampUs));
  await publish(broker, encode(Buffer.alloc(0), -1n), 'test/other/source');
  assert.deepStrictEqual(await first, { topic, timestampUs, payload });
  assert.deepStrictEqual(await second, { topic: 'test/other/source', timestampUs: -1n, payload: Buffer.alloc(0) });

  const waiting = reader.read();
  const closing = reader.close();
  assert.strictEqual(reader.close(), closing);
  assert.strictEqual(await waiting, null);
  await closing;
  assert.strictEqual(await reader.read(), null);
  await assert.rejects(reader.connect(), /reader is closed/);
});

test('MessageReader reports invalid and unsupported packets and continues receiving', { timeout: 5_000 }, async t => {
  const { broker, reader } = await setup(t);
  await reader.connect();
  const next = reader.read();
  const valid = encode(Buffer.from([255]), timestampUs);
  const unsupported = Buffer.from(valid);
  unsupported[5] = 1;
  for (const [wire, code] of [
    [valid.subarray(0, 5), 'ERR_SINETSTREAM_INVALID_MESSAGE'],
    [unsupported, 'ERR_SINETSTREAM_UNSUPPORTED_FORMAT'],
  ]) {
    const reported = once(reader, 'messageError');
    await publish(broker, wire);
    const [event] = await reported;
    assert.strictEqual(event.topic, topic);
    assert.strictEqual(event.error.code, code);
  }
  await publish(broker, valid);
  assert.deepStrictEqual(await next, { topic, timestampUs, payload: Buffer.from([255]) });
});

test('MessageReader drops newest packets over either queue limit and keeps FIFO order', { timeout: 5_000 }, async t => {
  const { broker, reader } = await setup(t, { queueCapacity: 2, maxQueueBytes: 3 });
  await reader.connect();
  await publish(broker, encode(Buffer.from([1, 2]), 1n));
  const overBytes = once(reader, 'messageError');
  await publish(broker, encode(Buffer.from([3, 4]), 2n));
  assert.strictEqual((await overBytes)[0].error.code, 'ERR_SINETSTREAM_QUEUE_FULL');

  await publish(broker, encode(Buffer.from([5]), 3n));
  const overCount = once(reader, 'messageError');
  await publish(broker, encode(Buffer.alloc(0), 4n));
  assert.strictEqual((await overCount)[0].error.code, 'ERR_SINETSTREAM_QUEUE_FULL');

  assert.strictEqual((await reader.read()).timestampUs, 1n);
  await publish(broker, encode(Buffer.from([6, 7]), 5n));
  assert.strictEqual((await reader.read()).timestampUs, 3n);
  assert.strictEqual((await reader.read()).timestampUs, 5n);
});

test('MessageReader keeps a pending read through disconnect and re-subscribes', { timeout: 5_000 }, async t => {
  let subscriptions = 0;
  const { broker, reader } = await setup(t, { reconnectPeriodMs: 25 }, {
    authorizeSubscribe(client, subscription, done) {
      subscriptions += 1;
      if (subscriptions === 2) {
        // Interrupt the first retry while the SUBACK is still pending.
        client.close();
      } else {
        done(null, subscription);
      }
    },
  });
  const subscribed = once(broker, 'subscribe');
  const [[, client]] = await Promise.all([subscribed, reader.connect()]);
  const waiting = reader.read();
  const resumed = once(broker, 'subscribe');
  client.close();
  const [[filter]] = await resumed;
  assert.strictEqual(filter.topic, topic);
  assert.strictEqual(subscriptions, 3);
  await publish(broker, encode(Buffer.from([6]), timestampUs));
  assert.deepStrictEqual(await waiting, { topic, timestampUs, payload: Buffer.from([6]) });
});

test('MessageReader rejects a refused subscription', { timeout: 5_000 }, async t => {
  const { reader } = await setup(t, {}, {
    authorizeSubscribe(_client, _subscription, done) { done(null, null); },
  });
  await assert.rejects(reader.connect(), /Subscribe error/);
  await assert.rejects(reader.read(), /Subscribe error/);
});

test('MessageReader rejects waiting reads when re-subscription is refused', { timeout: 5_000 }, async t => {
  let permitSubscribe = true;
  const { broker, reader } = await setup(t, { reconnectPeriodMs: 25 }, {
    authorizeSubscribe(_client, subscription, done) {
      done(null, permitSubscribe ? subscription : null);
    },
  });
  const subscribed = once(broker, 'subscribe');
  const [[, client]] = await Promise.all([subscribed, reader.connect()]);
  const waiting = assert.rejects(reader.read(), /Subscribe error/);

  permitSubscribe = false;
  client.close();
  await waiting;
  await assert.rejects(reader.read(), /Subscribe error/);
});

test('MessageReader times out when the broker omits SUBACK', { timeout: 5_000 }, async t => {
  const { reader } = await setup(t, { timeoutMs: 500 }, { authorizeSubscribe() {} });
  await assert.rejects(reader.connect(), /subscription timed out/);
});

test('MessageReader close cancels a pending subscription', { timeout: 5_000 }, async t => {
  const received = Promise.withResolvers();
  const { reader } = await setup(t, {}, { authorizeSubscribe() { received.resolve(); } });
  const connecting = assert.rejects(reader.connect(), /reader is closed/);
  await received.promise;
  await reader.close();
  await connecting;
  assert.strictEqual(await reader.read(), null);
});

test('MessageReader rejects invalid filters and queue limits', () => {
  const options = { brokerUrl: 'mqtt://localhost', topics: topic };
  assert.throws(() => new MessageReader({ ...options, topics: [] }), TypeError);
  assert.throws(() => new MessageReader({ ...options, topics: 'test/#/invalid' }), TypeError);
  assert.throws(() => new MessageReader({ ...options, topics: 'test/+invalid' }), TypeError);
  assert.throws(() => new MessageReader({ ...options, queueCapacity: 0 }), RangeError);
  assert.throws(() => new MessageReader({ ...options, maxQueueBytes: -1 }), RangeError);
  assert.throws(() => new MessageReader({ ...options, reconnectPeriodMs: 0 }), RangeError);
});
