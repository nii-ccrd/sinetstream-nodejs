const assert = require('node:assert/strict');
const { once } = require('node:events');
const test = require('node:test');
const mqtt = require('mqtt');
const { MessageReader } = require('sinetstream-nodejs');
const { startTestBroker } = require('../scripts/mqtt-test-broker.cjs');
const vectors = require('./fixtures/v3-micropython-unix.json');

const legacyTopic = 'acceptance/raw/boat-legacy';
const legacyPayload = Buffer.from('[{"bt":1700000000,"n":"gps/lat","v":34}]');

function expectedMessage({ topic, timestampUs, payloadHex }) {
  return { topic, timestampUs: BigInt(timestampUs), payload: Buffer.from(payloadHex, 'hex') };
}

for (const closedSide of ['map', 'database']) {
  test(`captured MicroPython packets and legacy traffic continue with ${closedSide} offline`, { timeout: 10_000 }, async t => {
    const { url, close } = await startTestBroker();
    t.after(close);
    const options = { brokerUrl: url, topics: 'acceptance/v3/+' };
    const readers = { map: new MessageReader(options), database: new MessageReader(options) };
    const closedReader = readers[closedSide];
    const activeReader = closedSide === 'map' ? readers.database : readers.map;
    const errors = [];
    for (const reader of Object.values(readers)) {
      t.after(() => reader.close());
      reader.on('messageError', event => errors.push(event));
    }
    const rawClient = await mqtt.connectAsync(url, { connectTimeout: 3_000, reconnectPeriod: 0 }, false);
    t.after(() => rawClient.endAsync(true));
    await rawClient.subscribeAsync(legacyTopic, { qos: 1 });
    await Promise.all(Object.values(readers).map(reader => reader.connect()));

    async function publishLegacy() {
      const received = once(rawClient, 'message', { signal: t.signal });
      const [[topic, payload]] = await Promise.all([
        received, rawClient.publishAsync(legacyTopic, legacyPayload, { qos: 1 }),
      ]);
      assert.strictEqual(topic, legacyTopic);
      assert.deepStrictEqual(payload, legacyPayload);
    }

    for (const vector of vectors.slice(0, -1)) {
      await rawClient.publishAsync(vector.topic, Buffer.from(vector.wireHex, 'hex'), { qos: 1 });
      await publishLegacy();
      const [map, database] = await Promise.all([readers.map.read(), readers.database.read()]);
      const expected = expectedMessage(vector);
      assert.deepStrictEqual(map, expected, vector.id);
      assert.deepStrictEqual(database, expected, vector.id);
    }

    await closedReader.close();
    const last = vectors.at(-1);
    await rawClient.publishAsync(last.topic, Buffer.from(last.wireHex, 'hex'), { qos: 1 });
    await publishLegacy();
    assert.deepStrictEqual(await activeReader.read(), expectedMessage(last), last.id);
    assert.strictEqual(await closedReader.read(), null);
    assert.deepStrictEqual(errors, []);
  });
}
