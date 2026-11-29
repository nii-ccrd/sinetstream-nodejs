const { domainToASCII } = require('node:url');
const mqtt = require('mqtt');
const { encode } = require('./v3-codec.js');

const MQTT_FIELD_LIMIT = 65_535;
const MQTT_REMAINING_LENGTH_LIMIT = 268_435_455;
const TIMER_LIMIT = 2_147_483_647;

function isMqttString(value) {
  return typeof value === 'string' && value.isWellFormed() &&
    !value.includes('\0') && Buffer.byteLength(value) <= MQTT_FIELD_LIMIT;
}

class MessageWriter {
  #topic;
  #qos;
  #timeoutMs;
  #mqttOptions;

  #client;
  #connecting;
  #connected = false;
  #closing;
  #stopReason;
  #pending = new Set();

  constructor({ brokerUrl, topic, username, password, tls, qos = 1, timeoutMs = 10_000 } = {}) {
    if (typeof brokerUrl !== 'string') {
      throw new TypeError('brokerUrl must be an MQTT URL');
    }
    const endpoint = new URL(brokerUrl);
    const hostname = domainToASCII(endpoint.hostname);
    if (!['mqtt:', 'mqtts:'].includes(endpoint.protocol) || !hostname || endpoint.port === '0' ||
        endpoint.username || endpoint.password || endpoint.search || endpoint.hash ||
        (endpoint.pathname && endpoint.pathname !== '/')) {
      throw new TypeError('brokerUrl must specify an mqtt:// or mqtts:// host and optional port');
    }
    if (!isMqttString(topic) || !topic || /[+#]/.test(topic)) {
      throw new TypeError('topic must be a nonempty MQTT topic name without wildcards');
    }
    if (username !== undefined && !isMqttString(username)) {
      throw new TypeError('username must be a valid MQTT string');
    }
    if (password !== undefined && (username === undefined ||
        (typeof password !== 'string' && !Buffer.isBuffer(password)) || Buffer.byteLength(password) > MQTT_FIELD_LIMIT)) {
      throw new TypeError('password requires a username and must be a string or Buffer of at most 65535 bytes');
    }
    if (tls !== undefined && (endpoint.protocol !== 'mqtts:' || !tls || typeof tls !== 'object' || Array.isArray(tls))) {
      throw new TypeError('tls options require an mqtts:// broker URL');
    }
    if (![0, 1, 2].includes(qos)) {
      throw new RangeError('qos must be 0, 1, or 2');
    }
    if (!Number.isInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > TIMER_LIMIT) {
      throw new RangeError('timeoutMs must be a positive integer of at most 2147483647');
    }

    this.#topic = topic;
    this.#qos = qos;
    this.#timeoutMs = timeoutMs;
    this.#mqttOptions = {
      protocol: endpoint.protocol.slice(0, -1),
      host: hostname.startsWith('[') ? hostname.slice(1, -1) : hostname,
      port: endpoint.port ? Number(endpoint.port) : undefined,
      username,
      password,
      ca: tls?.ca,
      cert: tls?.cert,
      key: tls?.key,
      rejectUnauthorized: true,
      protocolVersion: 4,
      clean: true,
      manualConnect: true,
      connectTimeout: timeoutMs,
      reconnectPeriod: 0,
      queueQoSZero: false,
    };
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

    const wire = encode(payload, timestampUs);
    const packetIdSize = this.#qos === 0 ? 0 : 2;
    const remainingLength = 2 + Buffer.byteLength(this.#topic) + packetIdSize + wire.length;
    if (remainingLength > MQTT_REMAINING_LENGTH_LIMIT) {
      throw new RangeError('v3 message exceeds the MQTT packet size limit');
    }
    return this.#run(finish => {
      this.#client.publish(this.#topic, wire, { qos: this.#qos }, finish);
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
      this.#closing = Promise.resolve().then(() => this.#end(force));
      // Transport events can start cleanup before the caller awaits close().
      this.#closing.catch(() => {});
      for (const finish of this.#pending) {
        finish(reason);
      }
    }
    return this.#closing;
  }

  async #end(force) {
    const client = this.#client;
    this.#client = undefined;
    if (!client?.stream) {
      return;
    }
    if (force || !client.connected) {
      await client.endAsync(true);
      return;
    }

    const timer = setTimeout(() => client.stream.destroy(), this.#timeoutMs);
    try {
      await client.endAsync();
    } finally {
      clearTimeout(timer);
    }
  }
}

module.exports = { MessageWriter };
