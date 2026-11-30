import net from 'node:net';

const MAX_MESSAGE_BYTES = 256 * 1024;

export function startLogReceiver({
  port = 5001,
  host = '0.0.0.0',
  authenticateAgent,
  saveLog,
  heartbeat,
  log = console.info,
  errorLog = console.error,
} = {}) {
  const server = net.createServer((socket) => {
    socket.setEncoding('utf8');
    socket.setTimeout(60_000);

    let buffer = '';
    let authenticatedAgent = null;
    let authenticatedCredential = '';
    let messageQueue = Promise.resolve();

    socket.on('data', (chunk) => {
      buffer += chunk;
      if (Buffer.byteLength(buffer, 'utf8') > MAX_MESSAGE_BYTES) {
        socket.write(JSON.stringify({ type: 'error', message: 'Message too large' }) + '\n');
        socket.end();
        return;
      }

      let newlineIndex;
      while ((newlineIndex = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newlineIndex).replace(/\r$/, '');
        buffer = buffer.slice(newlineIndex + 1);
        if (!line) continue;

        messageQueue = messageQueue.then(() => handleMessage(line)).catch((error) => {
          errorLog('[tcp] Không thể xử lý message:', error.message);
          if (!socket.destroyed) {
            socket.write(JSON.stringify({ type: 'error', message: 'Invalid message' }) + '\n');
          }
        });
      }
    });

    async function handleMessage(line) {
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        socket.write(JSON.stringify({ type: 'error', message: 'Invalid JSON' }) + '\n');
        return;
      }

      if (message.type === 'auth') {
        if (!message.agent_id || !message.token) {
          socket.write(JSON.stringify({ type: 'auth_failed', message: 'Missing credentials' }) + '\n');
          return;
        }
        const agent = await authenticateAgent(message.agent_id, message.token);
        if (!agent) {
          socket.write(JSON.stringify({ type: 'auth_failed', message: 'Invalid credentials' }) + '\n');
          socket.end();
          return;
        }
        authenticatedAgent = agent;
        authenticatedCredential = message.token;
        socket.write(JSON.stringify({ type: 'auth_ok' }) + '\n');
        return;
      }

      if (!authenticatedAgent) {
        socket.write(JSON.stringify({ type: 'error', message: 'Authentication required' }) + '\n');
        return;
      }
      const currentAgent = await authenticateAgent(authenticatedAgent.agentId, authenticatedCredential);
      if (!currentAgent || currentAgent.id !== authenticatedAgent.id) {
        authenticatedAgent = null;
        authenticatedCredential = '';
        socket.write(JSON.stringify({ type: 'auth_failed', message: 'Agent token expired or revoked' }) + '\n');
        socket.end();
        return;
      }
      authenticatedAgent = currentAgent;

      if (message.type === 'heartbeat') {
        const logMonitoringEnabled = await heartbeat(authenticatedAgent.id);
        socket.write(JSON.stringify({
          type: 'heartbeat_ok',
          log_monitoring_enabled: logMonitoringEnabled === true,
        }) + '\n');
        return;
      }

      if (message.type === 'log') {
        const event = message.event;
        if (!event || typeof event !== 'object') {
          socket.write(JSON.stringify({ type: 'error', message: 'Invalid log event' }) + '\n');
          return;
        }
        if (event.agent_id !== authenticatedAgent.agentId && event.agent_id !== authenticatedAgent.id) {
          socket.write(JSON.stringify({ type: 'error', message: 'Agent ID mismatch' }) + '\n');
          return;
        }
        const saved = currentAgent.logMonitoringEnabled === true
          ? await saveLog(authenticatedAgent, event)
          : false;
        socket.write(JSON.stringify({
          type: saved === false ? 'log_paused' : 'log_ok',
          event_id: event.event_id,
        }) + '\n');
        return;
      }

      socket.write(JSON.stringify({ type: 'error', message: 'Unknown message type' }) + '\n');
    }

    socket.on('timeout', () => socket.end());
    socket.on('error', (error) => errorLog('[tcp] Socket error:', error.message));
  });

  server.on('error', (error) => errorLog('[tcp] Server error:', error.message));
  server.listen(port, host, () => log(`[tcp] Log receiver ready at ${host}:${port}`));
  return server;
}
