const assert = require('node:assert/strict');
const test = require('node:test');
const { encode, decode, V3DecodeError } = require('sinetstream-nodejs');
const vectors = require('./fixtures/v3-python.json');

const INVALID_MESSAGE = 'ERR_SINETSTREAM_INVALID_MESSAGE';
const UNSUPPORTED_FORMAT = 'ERR_SINETSTREAM_UNSUPPORTED_FORMAT';
const emptyFrame = Buffer.from(vectors[0].wireHex, 'hex');

for (const { id, timestampUs, payloadHex, wireHex } of vectors) {
  test(`v3 matches the Python fixture for ${id}`, () => {
    const timestamp = BigInt(timestampUs);
    const payload = Buffer.from(payloadHex, 'hex');
    const wire = Buffer.from(wireHex, 'hex');

    assert.deepStrictEqual(encode(payload, timestamp), wire);
    assert.deepStrictEqual(decode(wire), { payload, timestampUs: timestamp });
  });
}

test('v3 encode and decode return independent buffers', () => {
  const payload = Buffer.from([0, 255]);
  const wire = encode(payload, 1n);
  payload.fill(0x41);
  const decoded = decode(wire);
  wire.fill(0x42);

  assert.deepStrictEqual(decoded, { payload: Buffer.from([0, 255]), timestampUs: 1n });
});

test('v3 rejects invalid argument types and timestamps outside signed 64 bits', () => {
  assert.throws(() => encode(new Uint8Array(), 0n), TypeError);
  assert.throws(() => encode(Buffer.alloc(0), 0), TypeError);
  assert.throws(() => decode(new Uint8Array(emptyFrame)), TypeError);
  assert.throws(() => encode(Buffer.alloc(0), -(2n ** 63n) - 1n), RangeError);
  assert.throws(() => encode(Buffer.alloc(0), 2n ** 63n), RangeError);
});

test('v3 distinguishes invalid markers and fingerprints from unsupported versions', () => {
  const cases = [
    { offset: 0, byte: 0, code: INVALID_MESSAGE },
    { offset: 1, byte: 4, code: UNSUPPORTED_FORMAT },
    { offset: 2, byte: 1, code: INVALID_MESSAGE },
    { offset: 3, byte: 1, code: INVALID_MESSAGE },
    { offset: 4, byte: 1, code: UNSUPPORTED_FORMAT },
    { offset: 5, byte: 1, code: UNSUPPORTED_FORMAT },
    { offset: 6, byte: 0, code: INVALID_MESSAGE },
    { offset: 8, byte: 0, code: INVALID_MESSAGE },
  ];
  for (const { offset, byte, code } of cases) {
    const wire = Buffer.from(emptyFrame);
    wire[offset] = byte;
    assert.throws(() => decode(wire), { name: 'V3DecodeError', code }, `header byte ${offset}`);
  }

  const legacyWire = emptyFrame.subarray(6);
  assert.throws(() => decode(legacyWire), { code: UNSUPPORTED_FORMAT });
  assert.throws(() => decode(legacyWire), V3DecodeError);
});

test('v3 rejects truncation at every offset of a packet', () => {
  const { wireHex } = vectors.find(({ id }) => id === 'embedded-nul');
  const wire = Buffer.from(wireHex, 'hex');
  for (let length = 0; length < wire.length; length += 1) {
    assert.throws(() => decode(wire.subarray(0, length)), { code: INVALID_MESSAGE }, `length ${length}`);
  }
});

test('v3 rejects out-of-range Avro longs and inconsistent payload lengths', () => {
  const header = emptyFrame.subarray(0, -2);
  const overflow = '80'.repeat(9) + '02';
  const continuation = '80'.repeat(10) + '00';
  const maxLong = 'fe' + 'ff'.repeat(8) + '01';
  const bodies = {
    'timestamp overflow': overflow + '00',
    'timestamp extends beyond ten bytes': continuation + '00',
    'length overflow': '00' + overflow,
    'truncated length varint': '0080',
    'negative length': '0001',
    'length above the exact Number range': '00' + maxLong,
    'trailing bytes': '0000ff',
  };
  for (const [description, hex] of Object.entries(bodies)) {
    const wire = Buffer.concat([header, Buffer.from(hex, 'hex')]);
    assert.throws(() => decode(wire), { code: INVALID_MESSAGE }, description);
  }
});
