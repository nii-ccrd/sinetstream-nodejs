const assert = require('node:assert/strict');
const { once } = require('node:events');
const test = require('node:test');
const { MessageReader, MessageWriter } = require('sinetstream-nodejs');
const { startTestBroker } = require('../scripts/mqtt-test-broker.cjs');
const rawVectors = require('./fixtures/mqtt-user-data-only.json');

test('MQTT routes raw JSON, raw CBOR and v3 to independent Readers', { timeout: 10_000 }, async t => {
  const { broker, url: brokerUrl, close } = await startTestBroker();
  t.after(close);
  function client(Client, options) {
    const instance = new Client({ brokerUrl, ...options });
    t.after(() => instance.close());
    return instance;
  }

  const jsonTopic = 'obs/v1/legacy-json/gps/senml-json';
  const cborTopic = 'obs/v1/legacy-cbor/gps/senml-cbor';
  const v3Topic = 'obs/v1/new-boat/gps/sinetstream-v3';
  const rawFilters = ['obs/v1/+/+/senml-json', 'obs/v1/+/+/senml-cbor'];
  const v3Filter = 'obs/v1/+/+/sinetstream-v3';
  const raw = client(MessageReader, { clientId: 'map-raw', topics: rawFilters, userDataOnly: true });
  const v3 = client(MessageReader, { clientId: 'map-v3', topics: v3Filter });
  const subscriptions = new Map();
  broker.on('subscribe', (filters, subscriber) => {
    subscriptions.set(subscriber.id, filters.map(({ topic }) => topic));
  });
  await Promise.all([raw.connect(), v3.connect()]);
  assert.deepStrictEqual(subscriptions, new Map([['map-raw', rawFilters], ['map-v3', [v3Filter]]]));

  const json = client(MessageWriter, { clientId: 'legacy-json', topic: jsonTopic, userDataOnly: true });
  const cbor = client(MessageWriter, { topic: cborTopic, userDataOnly: true });
  const writer = client(MessageWriter, { topic: v3Topic });
  const invalid = client(MessageWriter, { topic: v3Topic, userDataOnly: true });
  await Promise.all([json.connect(), cbor.connect(), writer.connect(), invalid.connect()]);
  assert.ok(broker.clients['legacy-json']);
  const rawErrors = [];
  raw.on('messageError', event => rawErrors.push(event));

  async function publishRaw(source, topic, id) {
    const { payloadHex } = rawVectors.find(vector => vector.id === id);
    const payload = Buffer.from(payloadHex, 'hex');
    const publishing = source.publish(payload, 1_700_000_000_123_456n);
    payload.fill(0);
    await publishing;
    assert.deepStrictEqual(await raw.read(), { topic, timestampUs: null, payload: Buffer.from(payloadHex, 'hex') });
  }

  await assert.rejects(json.publish(new Uint8Array([0])), TypeError);
  await publishRaw(json, jsonTopic, 'json');
  await writer.publish(Buffer.from([1]), 10n);
  assert.deepStrictEqual(await v3.read(), { topic: v3Topic, timestampUs: 10n, payload: Buffer.from([1]) });
  await publishRaw(cbor, cborTopic, 'cbor');

  const reported = once(v3, 'messageError', { signal: t.signal });
  await invalid.publish(Buffer.from([0xdf, 0x03, 0, 0]));
  const [event] = await reported;
  assert.strictEqual(event.topic, v3Topic);
  assert.strictEqual(event.error.code, 'ERR_SINETSTREAM_INVALID_MESSAGE');

  await publishRaw(json, jsonTopic, 'binary');
  await writer.publish(Buffer.from([2]), -11n);
  assert.deepStrictEqual(await v3.read(), { topic: v3Topic, timestampUs: -11n, payload: Buffer.from([2]) });
  await publishRaw(cbor, cborTopic, 'v3-marker');
  await publishRaw(json, jsonTopic, 'empty');
  assert.deepStrictEqual(rawErrors, []);

  const extra = [raw.read(), v3.read()];
  await Promise.all([raw.close(), v3.close()]);
  assert.deepStrictEqual(await Promise.all(extra), [null, null]);
});

test('MQTT rejects invalid userDataOnly and clientId options', () => {
  const brokerUrl = 'mqtt://127.0.0.1';
  for (const [Client, options] of [
    [MessageReader, { brokerUrl, topics: 'example/topic' }],
    [MessageWriter, { brokerUrl, topic: 'example/topic' }],
  ]) {
    assert.throws(() => new Client({ ...options, userDataOnly: 'true' }), /userDataOnly must be a boolean/);
    assert.throws(() => new Client({ ...options, clientId: '' }), /clientId must be a nonempty MQTT string/);
  }
});
