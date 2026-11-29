import argparse
import json
from decimal import Decimal

from sinetstream import AT_LEAST_ONCE, BYTE_ARRAY, MessageWriter


def main():
    parser = argparse.ArgumentParser(description='Publish packets with the official MQTT MessageWriter')
    parser.add_argument('broker')
    parser.add_argument('topic')
    parser.add_argument('messages')
    parser.add_argument('--user-data-only', action='store_true')
    args = parser.parse_args()

    with MessageWriter(
        no_config=True,
        type='mqtt',
        brokers=args.broker,
        topic=args.topic,
        consistency=AT_LEAST_ONCE,
        value_type=BYTE_ARRAY,
        message_format=3,
        user_data_only=args.user_data_only,
    ) as writer:
        for message in json.loads(args.messages):
            # The Python API accepts seconds and multiplies by 1,000,000 internally.
            seconds = None if args.user_data_only else Decimal(message['timestampUs']) / 1_000_000
            published = writer.publish(bytes.fromhex(message['payloadHex']), timestamp=seconds)
            if not published.is_published():
                raise RuntimeError('Python MessageWriter did not finish publishing')


if __name__ == '__main__':
    main()
