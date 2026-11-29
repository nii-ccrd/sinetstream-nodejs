const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { join } = require('node:path');
const { pipeline } = require('node:stream/promises');
const { setTimeout: delay } = require('node:timers/promises');
const { promisify } = require('node:util');
const { MessageReader } = require('sinetstream-nodejs');
const { startTestBroker } = require('./mqtt-test-broker.cjs');

const execFileAsync = promisify(execFile);
const topic = 'acceptance/v3/boat-new';
const samples = [
  { id: 'binary', timestampUs: '1700000000125000', payloadHex: '4100ff' },
  { id: 'senml', timestampUs: '1700000000250000', payloadHex: positionHex(35) },
  { id: 'senml-after-close', timestampUs: '1700000000500000', payloadHex: positionHex(35.001) },
];

function positionHex(latitude) {
  return Buffer.from(JSON.stringify([
    { bt: 1_700_000_000, n: 'gps/lat', v: latitude },
    { n: 'gps/lon', v: 139 },
  ])).toString('hex');
}

async function verifyReceived(reader) {
  for (const { timestampUs, payloadHex } of samples) {
    assert.deepStrictEqual(await reader.read(), {
      topic, timestampUs: BigInt(timestampUs), payload: Buffer.from(payloadHex, 'hex'),
    });
  }
}

async function capture(executable) {
  const { broker, url, port, close } = await startTestBroker();
  const readers = [];
  const frames = [];
  const captured = Promise.withResolvers();
  const deadline = new AbortController();
  let writerExited;

  broker.on('publish', (packet, client) => {
    if (client && packet.topic === topic) {
      frames.push(packet.payload.toString('hex'));
      if (frames.length === samples.length) captured.resolve();
    }
  });
  try {
    const options = { brokerUrl: url, topics: topic };
    readers.push(new MessageReader(options));
    readers.push(new MessageReader(options));
    await Promise.all(readers.map(reader => reader.connect()));
    const writer = execFileAsync(executable, [
      join(__dirname, 'write-v3-micropython.py'), `127.0.0.1:${port}`, topic,
    ], { timeout: 10_000 });
    writerExited = new Promise(resolve => writer.child.once('close', resolve));
    await Promise.all([writer, pipeline([JSON.stringify(samples)], writer.child.stdin)]);
    await Promise.race([
      Promise.all([captured.promise, ...readers.map(verifyReceived)]),
      delay(5_000, undefined, { signal: deadline.signal }).then(() => {
        throw new Error('Timed out waiting for the captured packets and both Readers');
      }),
    ]);
    assert.strictEqual(frames.length, samples.length);
    return samples.map((sample, index) => ({ ...sample, topic, wireHex: frames[index] }));
  } finally {
    deadline.abort();
    try {
      await Promise.all(readers.map(reader => reader.close()));
    } finally {
      await Promise.all([writerExited, close()]);
    }
  }
}

capture(process.argv[2] ?? 'micropython').then(vectors => {
  console.log(JSON.stringify(vectors, null, 2));
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
