const { domainToASCII } = require('node:url');

const MQTT_FIELD_LIMIT = 65_535;
const TIMER_LIMIT = 2_147_483_647;

function isMqttString(value) {
  return typeof value === 'string' && value.isWellFormed() &&
    !value.includes('\0') && Buffer.byteLength(value) <= MQTT_FIELD_LIMIT;
}

function validateTimer(value, name) {
  if (!Number.isInteger(value) || value <= 0 || value > TIMER_LIMIT) {
    throw new RangeError(`${name} must be a positive integer of at most ${TIMER_LIMIT}`);
  }
}

function createMqttOptions({ brokerUrl, clientId, username, password, tls, qos, timeoutMs }) {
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
  if (clientId !== undefined && (!isMqttString(clientId) || !clientId)) {
    throw new TypeError('clientId must be a nonempty MQTT string');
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
  validateTimer(timeoutMs, 'timeoutMs');

  return {
    protocol: endpoint.protocol.slice(0, -1),
    host: hostname.startsWith('[') ? hostname.slice(1, -1) : hostname,
    port: endpoint.port ? Number(endpoint.port) : undefined,
    clientId,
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

async function endMqttClient(client, force, timeoutMs) {
  if (!client?.stream) {
    return;
  }
  if (force || !client.connected) {
    await client.endAsync(true);
    return;
  }

  const timer = setTimeout(() => client.stream.destroy(), timeoutMs);
  try {
    await client.endAsync();
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { createMqttOptions, endMqttClient, isMqttString, validateTimer };
