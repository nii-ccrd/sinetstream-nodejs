const { once } = require('node:events');
const { createServer } = require('node:net');
const { promisify } = require('node:util');

async function startTestBroker(options) {
  const { Aedes } = await import('aedes');
  const broker = await Aedes.createBroker(options);
  const server = createServer(broker.handle);
  const sockets = new Set();
  server.on('connection', socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });

  let closing;
  function close() {
    if (!closing) {
      closing = Promise.all([
        server.listening && promisify(server.close).call(server),
        promisify(broker.close).call(broker),
      ]);
      for (const socket of sockets) {
        socket.destroy();
      }
    }
    return closing;
  }

  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
  } catch (error) {
    await close();
    throw error;
  }
  const { port } = server.address();
  return { broker, url: `mqtt://127.0.0.1:${port}`, port, close };
}

module.exports = { startTestBroker };
