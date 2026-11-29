import binascii
import json
import sys

from sinetstream import AT_LEAST_ONCE, BYTE_ARRAY, MessageWriter


def main():
    broker, topic = sys.argv[1:]
    samples = json.load(sys.stdin)
    with MessageWriter(
        no_config=True,
        type='mqtt',
        brokers=broker,
        topic=topic,
        consistency=AT_LEAST_ONCE,
        value_type=BYTE_ARRAY,
        message_format=3,
    ) as writer:
        for sample in samples:
            # The test timestamps use exactly representable fractions of a second.
            seconds = int(sample['timestampUs']) / 1_000_000
            writer.publish(binascii.unhexlify(sample['payloadHex']), timestamp=seconds)


if __name__ == '__main__':
    main()
