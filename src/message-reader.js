const { EventEmitter } = require('node:events');
const mqtt = require('mqtt');
const { createMqttOptions, endMqttClient, isMqttString, validateTimer } = require('./mqtt-connection.js');
const { decode } = require('./v3-codec.js');

function isTopicFilter(filter) {
  if (!isMqttString(filter) || !filter) {
    return false;
  }
  const levels = filter.split('/');
  return levels.every((level, index) =>
    (!level.includes('+') || level === '+') &&
    (!level.includes('#') || (level === '#' && index === levels.length - 1)));
}

class MessageReader extends EventEmitter {
  #topics;
  #qos;
  #timeoutMs;
  #queueCapacity;
  #maxQueueBytes;
  #userDataOnly;
  #mqttOptions;

  #client;
  #ready;
  #subscribed = false;
  #initialTimer;
  #subscription;
  #subscriptionTimer;
  #closing;
  #failure;
  #queue = [];
  #queuedBytes = 0;
  #waiting = [];

  constructor({
    brokerUrl, topics, clientId, username, password, tls, qos = 1, timeoutMs = 10_000, userDataOnly = false,
    reconnectPeriodMs = 1_000, queueCapacity = 256, maxQueueBytes = 16 * 1024 * 1024,
  } = {}) {
    super();
    const filters = [...new Set(Array.isArray(topics) ? topics : [topics])];
    if (!filters.length || !filters.every(isTopicFilter)) {
      throw new TypeError('topics must contain one or more valid MQTT topic filters');
    }
    validateTimer(reconnectPeriodMs, 'reconnectPeriodMs');
    if (!Number.isSafeInteger(queueCapacity) || queueCapacity <= 0) {
      throw new RangeError('queueCapacity must be a positive safe integer');
    }
    if (!Number.isSafeInteger(maxQueueBytes) || maxQueueBytes <= 0) {
      throw new RangeError('maxQueueBytes must be a positive safe integer');
    }
    if (typeof userDataOnly !== 'boolean') {
      throw new TypeError('userDataOnly must be a boolean');
    }

    this.#mqttOptions = {
      ...createMqttOptions({ brokerUrl, clientId, username, password, tls, qos, timeoutMs }),
      reconnectPeriod: reconnectPeriodMs,
      reconnectOnConnackError: true,
      resubscribe: false,
    };
    this.#topics = filters;
    this.#qos = qos;
    this.#timeoutMs = timeoutMs;
    this.#queueCapacity = queueCapacity;
    this.#maxQueueBytes = maxQueueBytes;
    this.#userDataOnly = userDataOnly;
  }

  connect() {
    if (this.#closing) {
      return Promise.reject(this.#failure ?? new Error('MQTT reader is closed'));
    }
    if (!this.#ready) {
      this.#ready = Promise.withResolvers();
      this.#initialTimer = setTimeout(() => {
        this.#stop(new Error('MQTT connection or subscription timed out'));
      }, this.#timeoutMs);
      try {
        const client = mqtt.connect(this.#mqttOptions);
        this.#client = client;
        client.on('connect', () => this.#subscribe(client));
        client.on('message', (topic, wire) => this.#receive(topic, wire));
        client.on('close', () => {
          this.#clearSubscription();
          if (!this.#subscribed) {
            this.#stop(new Error('MQTT connection closed before subscription'));
          }
        });
        client.on('error', error => {
          if (!this.#subscribed) {
            this.#stop(error);
          } else if (!this.#closing) {
            client.stream.destroy();
          }
        });
        client.connect();
      } catch (error) {
        this.#stop(error);
      }
    }
    return this.#ready.promise;
  }

  async read() {
    if (this.#failure) {
      throw this.#failure;
    }
    if (this.#closing) {
      return null;
    }
    if (!this.#subscribed) {
      throw new Error('Call and await connect() before reading');
    }

    const message = this.#queue.shift();
    if (message) {
      this.#queuedBytes -= message.payload.length;
      return message;
    }
    const waiter = Promise.withResolvers();
    this.#waiting.push(waiter);
    return waiter.promise;
  }

  close() {
    return this.#stop();
  }

  async #subscribe(client) {
    if (this.#closing) {
      return;
    }
    const subscription = client.subscribeAsync(this.#topics, { qos: this.#qos });
    this.#subscription = subscription;
    if (this.#subscribed) {
      this.#subscriptionTimer = setTimeout(() => client.stream.destroy(), this.#timeoutMs);
    }
    try {
      const grants = await subscription;
      if (this.#subscription !== subscription) {
        return;
      }
      if (grants.length !== this.#topics.length || grants.some(({ qos }) => ![0, 1, 2].includes(qos) || qos > this.#qos)) {
        throw new Error('MQTT broker returned invalid subscription grants');
      }
      this.#subscribed = true;
      clearTimeout(this.#initialTimer);
      this.#ready.resolve();
    } catch (error) {
      if (this.#subscription === subscription) {
        this.#stop(error);
      }
    } finally {
      if (this.#subscription === subscription) {
        this.#clearSubscription();
      }
    }
  }

  #clearSubscription() {
    this.#subscription = undefined;
    clearTimeout(this.#subscriptionTimer);
  }

  #receive(topic, wire) {
    if (this.#closing) {
      return;
    }
    let decoded;
    try {
      decoded = this.#userDataOnly ? { payload: Buffer.from(wire), timestampUs: null } : decode(wire);
    } catch (error) {
      this.emit('messageError', { topic, error });
      return;
    }
    const message = { topic, ...decoded };
    const waiter = this.#waiting.shift();
    if (waiter) {
      waiter.resolve(message);
    } else if (this.#queue.length >= this.#queueCapacity ||
               this.#queuedBytes + message.payload.length > this.#maxQueueBytes) {
      const error = Object.assign(new Error('MQTT receive queue is full'), { code: 'ERR_SINETSTREAM_QUEUE_FULL' });
      this.emit('messageError', { topic, error });
    } else {
      this.#queue.push(message);
      this.#queuedBytes += message.payload.length;
    }
  }

  #stop(error) {
    if (!this.#closing) {
      this.#failure = error;
      const client = this.#client;
      const force = Boolean(error || !this.#subscribed || this.#subscription);
      this.#client = undefined;
      this.#closing = Promise.resolve().then(() => endMqttClient(client, force, this.#timeoutMs));
      // A broker rejection can start cleanup before the caller awaits close().
      this.#closing.catch(() => {});
      clearTimeout(this.#initialTimer);
      this.#clearSubscription();
      this.#ready?.reject(error ?? new Error('MQTT reader is closed'));
      for (const waiter of this.#waiting) {
        if (error) {
          waiter.reject(error);
        } else {
          waiter.resolve(null);
        }
      }
      this.#waiting = [];
      this.#queue = [];
      this.#queuedBytes = 0;
    }
    return this.#closing;
  }
}

module.exports = { MessageReader };
