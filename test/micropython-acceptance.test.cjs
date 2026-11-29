const assert = require('node:assert/strict');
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
    const errors = [];
    function reader(clientId, topics, userDataOnly) {
      const instance = new MessageReader({ brokerUrl: url, clientId, topics, userDataOnly });
      t.after(() => instance.close());
      instance.on('messageError', event => errors.push(event));
      return instance;
    }
    const sides = ['map', 'database'].map(name => ({
      name,
      v3: reader(`${name}-v3`, 'acceptance/v3/+', false),
      raw: reader(`${name}-raw`, 'acceptance/raw/+', true),
    }));
    const closed = sides.find(side => side.name === closedSide);
    const active = sides.find(side => side.name !== closedSide);
    const readers = sides.flatMap(({ v3, raw }) => [v3, raw]);
    const replayClient = await mqtt.connectAsync(url, { connectTimeout: 3_000, reconnectPeriod: 0 }, false);
    t.after(() => replayClient.endAsync(true));
    await Promise.all(readers.map(instance => instance.connect()));

    async function publishLegacy(destinations) {
      await replayClient.publishAsync(legacyTopic, legacyPayload, { qos: 1 });
      const messages = await Promise.all(destinations.map(({ raw }) => raw.read()));
      for (const message of messages) {
        assert.deepStrictEqual(message, { topic: legacyTopic, timestampUs: null, payload: legacyPayload });
      }
    }

    for (const vector of vectors.slice(0, -1)) {
      await replayClient.publishAsync(vector.topic, Buffer.from(vector.wireHex, 'hex'), { qos: 1 });
      await publishLegacy(sides);
      for (const { v3 } of sides) {
        assert.deepStrictEqual(await v3.read(), expectedMessage(vector), vector.id);
      }
    }

    await Promise.all([closed.raw.close(), closed.v3.close()]);
    const last = vectors.at(-1);
    await replayClient.publishAsync(last.topic, Buffer.from(last.wireHex, 'hex'), { qos: 1 });
    await publishLegacy([active]);
    assert.deepStrictEqual(await active.v3.read(), expectedMessage(last), last.id);
    assert.deepStrictEqual(await Promise.all([closed.raw.read(), closed.v3.read()]), [null, null]);
    assert.deepStrictEqual(errors, []);
  });
}
