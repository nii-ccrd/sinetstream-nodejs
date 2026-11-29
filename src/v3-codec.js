const PACKET_MARKER = Buffer.from([0xdf, 0x03, 0x00, 0x00]);
const AVRO_MARKER = Buffer.from([0xc3, 0x01]);
const SCHEMA_FINGERPRINT = Buffer.from('1f9c0c91eb33664f', 'hex');
const KEY_VERSION_OFFSET = PACKET_MARKER.length;
const AVRO_MARKER_OFFSET = KEY_VERSION_OFFSET + 2;
const FINGERPRINT_OFFSET = AVRO_MARKER_OFFSET + AVRO_MARKER.length;
const HEADER = Buffer.concat([PACKET_MARKER, Buffer.alloc(2), AVRO_MARKER, SCHEMA_FINGERPRINT]);
const MIN_LONG = -(1n << 63n);
const MAX_LONG = (1n << 63n) - 1n;
const UNSUPPORTED_FORMAT = 'ERR_SINETSTREAM_UNSUPPORTED_FORMAT';

class V3DecodeError extends Error {
  constructor(message, code = 'ERR_SINETSTREAM_INVALID_MESSAGE') {
    super(message);
    this.name = 'V3DecodeError';
    this.code = code;
  }
}

function encodeLong(value) {
  // Avro stores signed longs as ZigZag-encoded unsigned varints.
  let unsigned = (value << 1n) ^ (value >> 63n);
  const bytes = [];
  while (unsigned > 0x7fn) {
    bytes.push(Number(unsigned & 0x7fn) | 0x80);
    unsigned >>= 7n;
  }
  bytes.push(Number(unsigned));
  return Buffer.from(bytes);
}

function readLong(wire, offset, field) {
  let unsigned = 0n;
  let shift = 0n;
  while (offset < wire.length) {
    const byte = wire[offset++];
    // The tenth byte can carry only the last bit and must end the varint.
    if (shift === 63n && byte > 1) {
      throw new V3DecodeError(`${field} exceeds the Avro long range`);
    }
    unsigned |= BigInt(byte & 0x7f) << shift;
    if (byte < 0x80) {
      return { value: (unsigned >> 1n) ^ -(unsigned & 1n), offset };
    }
    shift += 7n;
  }
  throw new V3DecodeError(`Truncated Avro long for ${field}`);
}

function encode(payload, timestampUs) {
  if (!Buffer.isBuffer(payload)) {
    throw new TypeError('payload must be a Buffer');
  }
  if (typeof timestampUs !== 'bigint') {
    throw new TypeError('timestampUs must be a bigint');
  }
  if (timestampUs < MIN_LONG || timestampUs > MAX_LONG) {
    throw new RangeError('timestampUs must fit in a signed 64-bit integer');
  }

  return Buffer.concat([HEADER, encodeLong(timestampUs), encodeLong(BigInt(payload.length)), payload]);
}

function validateHeader(wire) {
  if (wire.subarray(0, AVRO_MARKER.length).equals(AVRO_MARKER)) {
    throw new V3DecodeError('Avro single-object packet without the SINETStream v3 envelope', UNSUPPORTED_FORMAT);
  }
  if (wire.length < AVRO_MARKER_OFFSET) {
    throw new V3DecodeError('Truncated SINETStream packet header');
  }
  if (wire[0] !== PACKET_MARKER[0] || wire[2] !== PACKET_MARKER[2] || wire[3] !== PACKET_MARKER[3]) {
    throw new V3DecodeError('Invalid SINETStream packet marker');
  }
  if (wire[1] !== PACKET_MARKER[1]) {
    throw new V3DecodeError(`Unsupported SINETStream version ${wire[1]}`, UNSUPPORTED_FORMAT);
  }
  const keyVersion = wire.readUInt16BE(KEY_VERSION_OFFSET);
  if (keyVersion !== 0) {
    throw new V3DecodeError(`Unsupported key version ${keyVersion}`, UNSUPPORTED_FORMAT);
  }
  if (wire.length < HEADER.length) {
    throw new V3DecodeError('Truncated Avro single-object header');
  }
  if (!wire.subarray(AVRO_MARKER_OFFSET, FINGERPRINT_OFFSET).equals(AVRO_MARKER)) {
    throw new V3DecodeError('Invalid Avro single-object marker');
  }
  if (!wire.subarray(FINGERPRINT_OFFSET, HEADER.length).equals(SCHEMA_FINGERPRINT)) {
    throw new V3DecodeError('Unexpected Avro schema fingerprint');
  }
}

function decode(wire) {
  if (!Buffer.isBuffer(wire)) {
    throw new TypeError('wire must be a Buffer');
  }
  validateHeader(wire);

  const timestamp = readLong(wire, HEADER.length, 'timestamp');
  const length = readLong(wire, timestamp.offset, 'payload length');
  if (length.value !== BigInt(wire.length - length.offset)) {
    throw new V3DecodeError('Avro payload length does not match the remaining packet bytes');
  }

  return { payload: Buffer.from(wire.subarray(length.offset)), timestampUs: timestamp.value };
}

module.exports = { encode, decode, V3DecodeError };
