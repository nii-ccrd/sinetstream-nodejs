import argparse
import json

from sinetstream import AT_LEAST_ONCE, BYTE_ARRAY, MessageReader


def main():
    parser = argparse.ArgumentParser(description='Receive packets with the official MQTT MessageReader')
    parser.add_argument('broker')
    parser.add_argument('topic')
    parser.add_argument('count', type=int)
    parser.add_argument('--user-data-only', action='store_true')
    args = parser.parse_args()

    with MessageReader(
        no_config=True,
        type='mqtt',
        brokers=args.broker,
        topics=args.topic,
        client_id='v3-python-reader',
        consistency=AT_LEAST_ONCE,
        value_type=BYTE_ARRAY,
        message_format=3,
        user_data_only=args.user_data_only,
        receive_timeout_ms=5000,
    ) as reader:
        messages = iter(reader)
        results = []
        for _ in range(args.count):
            message = next(messages)
            results.append({
                'topic': message.topic,
                'timestampUs': str(message.timestamp_us),
                'payloadHex': message.value.hex(),
            })
    print(json.dumps(results))


if __name__ == '__main__':
    main()
