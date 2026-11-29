import argparse
import json
import sys
from pathlib import Path

from sinetstream.marshal import Marshaller, Unmarshaller
from sinetstream.packet import Packet


FIXTURES = Path(__file__).resolve().parents[1] / 'test/fixtures/v3-python.json'
FIXED_TIMESTAMP_US = 1_700_000_000_123_456
CASES = (
    ('empty', 0, b''),
    ('embedded-nul', FIXED_TIMESTAMP_US, b'A\x00B'),
    ('non-utf8', -1, bytes.fromhex('80ffc328')),
    ('length-63', FIXED_TIMESTAMP_US, bytes(range(63))),
    ('length-64', FIXED_TIMESTAMP_US, bytes(range(64))),
    ('timestamp-min', -(2**63), b'\x01'),
    ('timestamp-max', 2**63 - 1, b'\x01'),
)


def generate():
    marshaller = Marshaller()
    vectors = []
    for name, timestamp_us, payload in CASES:
        wire = Packet.pack(marshaller.marshal(payload, timestamp_us), Packet.KEYVER_NOENC)
        vectors.append({
            'id': name,
            'timestampUs': str(timestamp_us),
            'payloadHex': payload.hex(),
            'wireHex': wire.hex(),
        })
    return json.dumps(vectors, indent=2) + '\n'


def verify_frames(vectors, frames):
    if frames.keys() != {vector['id'] for vector in vectors}:
        raise ValueError('Frame IDs must match the Python fixture IDs')

    unmarshaller = Unmarshaller()
    for vector in vectors:
        name = vector['id']
        wire = bytes.fromhex(frames[name])
        key_version, avro = Packet.unpack(wire)
        if key_version != Packet.KEYVER_NOENC:
            raise ValueError(f'{name}: expected an unencrypted v3 packet')
        timestamp_us, payload = unmarshaller.unmarshal(avro)
        if timestamp_us != int(vector['timestampUs']):
            raise ValueError(f'{name}: timestamp differs from the fixture input')
        if payload != bytes.fromhex(vector['payloadHex']):
            raise ValueError(f'{name}: payload differs from the fixture input')
        if wire != bytes.fromhex(vector['wireHex']):
            raise ValueError(f'{name}: encoded bytes differ from the Python reference')


def main():
    parser = argparse.ArgumentParser(description='Generate and verify v3 frames with official SINETStream')
    parser.add_argument('command', choices=('generate', 'check', 'verify-node'))
    command = parser.parse_args().command

    if command == 'generate':
        FIXTURES.parent.mkdir(parents=True, exist_ok=True)
        FIXTURES.write_text(generate(), encoding='utf-8', newline='\n')
        return

    contents = FIXTURES.read_text(encoding='utf-8')
    vectors = json.loads(contents)
    if command == 'check':
        if contents != generate():
            raise SystemExit('Fixtures differ from the Python reference. Run v3-fixtures.py generate.')
        verify_frames(vectors, {vector['id']: vector['wireHex'] for vector in vectors})
        print(f'Checked {len(vectors)} v3 fixtures against the Python reference')
    else:
        verify_frames(vectors, json.load(sys.stdin))
        print(f'Python verified {len(vectors)} Node.js v3 frames')


if __name__ == '__main__':
    main()
