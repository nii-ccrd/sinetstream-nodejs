const mqtt = require('mqtt');
const { createMqttOptions, endMqttClient, isMqttString } = require('./mqtt-connection.js');
const { encode } = require('./v3-codec.js');

const MQTT_REMAINING_LENGTH_LIMIT = 268_435_455;

class MessageWriter {
  #topic;
  #qos;
  #timeoutMs;
  #mqttOptions;
  #userDataOnly;

  #client;
  #connecting;
  #connected = false;
  #closing;
  #stopReason;
  #pending = new Set();

  constructor({
    brokerUrl, topic, clientId, username, password, tls, qos = 1, timeoutMs = 10_000, userDataOnly = false,
  } = {}) {
    this.#mqttOptions = createMqttOptions({ brokerUrl, clientId, username, password, tls, qos, timeoutMs });
    if (!isMqttString(topic) || !topic || /[+#]/.test(topic)) {
      throw new TypeError('topic must be a nonempty MQTT topic name without wildcards');
    }
    if (typeof userDataOnly !== 'boolean') {
      throw new TypeError('userDataOnly must be a boolean');
    }

    this.#topic = topic;
    this.#qos = qos;
    this.#timeoutMs = timeoutMs;
    this.#userDataOnly = userDataOnly;
  }

  connect() {
    if (this.#stopReason) {
      return Promise.reject(this.#stopReason);
    }
    this.#connecting ??= this.#run(finish => {
      const client = mqtt.connect(this.#mqttOptions);
      this.#client = client;
      client.once('connect', () => {
        this.#connected = true;
        finish();
      });
      client.on('error', error => this.#stop(error, true));
      client.once('close', () => this.#stop(new Error('MQTT connection closed'), true));
      client.connect();
    }, 'MQTT connection timed out');
    return this.#connecting;
  }

  async publish(payload, timestampUs) {
    if (this.#stopReason) {
      throw this.#stopReason;
    }
    if (!this.#connected) {
      throw new Error('Call and await connect() before publishing');
    }

    if (this.#userDataOnly && !Buffer.isBuffer(payload)) {
      throw new TypeError('payload must be a Buffer');
    }
    const wire = this.#userDataOnly ? payload : encode(payload, timestampUs);
    const packetIdSize = this.#qos === 0 ? 0 : 2;
    const remainingLength = 2 + Buffer.byteLength(this.#topic) + packetIdSize + wire.length;
    if (remainingLength > MQTT_REMAINING_LENGTH_LIMIT) {
      throw new RangeError('message exceeds the MQTT packet size limit');
    }
    const packet = this.#userDataOnly ? Buffer.from(wire) : wire;
    return this.#run(finish => {
      this.#client.publish(this.#topic, packet, { qos: this.#qos }, finish);
    }, 'MQTT publish timed out');
  }

  close() {
    const force = !this.#connected || this.#pending.size > 0;
    return this.#stop(new Error('MQTT writer is closed'), force);
  }

  #run(start, timeoutMessage) {
    return new Promise((resolve, reject) => {
      const finish = error => {
        if (!this.#pending.delete(finish)) {
          return;
        }
        clearTimeout(timer);
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      };
      const timer = setTimeout(() => this.#stop(new Error(timeoutMessage), true), this.#timeoutMs);
      this.#pending.add(finish);
      try {
        start(finish);
      } catch (error) {
        this.#stop(error, true);
      }
    });
  }

  #stop(reason, force) {
    if (!this.#closing) {
      this.#stopReason = reason;
      const client = this.#client;
      this.#client = undefined;
      this.#closing = Promise.resolve().then(() => endMqttClient(client, force, this.#timeoutMs));
      // Transport events can start cleanup before the caller awaits close().
      this.#closing.catch(() => {});
      for (const finish of this.#pending) {
        finish(reason);
      }
    }
    return this.#closing;
  }
}

module.exports = { MessageWriter };
