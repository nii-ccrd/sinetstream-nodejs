const { MessageReader, MessageWriter } = require('sinetstream-nodejs');

async function main(brokerUrl) {
  const topic = 'example/measurements';
  const reader = new MessageReader({ brokerUrl, topics: topic });
  const writer = new MessageWriter({ brokerUrl, topic });
  try {
    await reader.connect();
    await writer.connect();
    await writer.publish(Buffer.from([0x41, 0x00, 0xff]), 1_700_000_000_123_456n);

    const message = await reader.read();
    console.log(JSON.stringify({
      topic: message.topic,
      timestampUs: message.timestampUs.toString(),
      payloadHex: message.payload.toString('hex'),
    }));
  } finally {
    await Promise.all([reader.close(), writer.close()]);
  }
}

main(process.argv[2] ?? 'mqtt://127.0.0.1:1883').catch(error => {
  console.error(error);
  process.exitCode = 1;
});
