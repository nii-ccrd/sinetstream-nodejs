const codec = require('./v3-codec.js');
const { MessageReader } = require('./message-reader.js');
const { MessageWriter } = require('./message-writer.js');

module.exports = { ...codec, MessageReader, MessageWriter };
