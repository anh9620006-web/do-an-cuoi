import assert from 'node:assert/strict';
import test from 'node:test';
import net from 'node:net';
import { startLogReceiver } from './log-receiver.js';

test('TCP receiver splits JSON Lines and saves an authenticated log', async () => {
  const received = [];
  const server = startLogReceiver({
    port: 0,
    authenticateAgent: async (agentId, token) =>
      agentId === 'ubuntu-agent-001' && token === 'secret'
        ? { id: 'agent-id', agentId: 'ubuntu-agent-001', logMonitoringEnabled: true }
        : null,
    saveLog: async (_agent, event) => { received.push(event); },
    heartbeat: async () => {},
  });
  await new Promise((resolve) => server.once('listening', resolve));
  const port = server.address().port;
  const socket = net.createConnection({ host: '127.0.0.1', port });
  await new Promise((resolve) => socket.once('connect', resolve));

  const responses = [];
  socket.on('data', (chunk) => responses.push(chunk.toString()));
  socket.write('{"type":"auth","agent_id":"ubuntu-agent-001","token":"secret"}\n');
  await new Promise((resolve) => setTimeout(resolve, 20));
  socket.write('{"type":"log","event":{"event_id":"test-1","agent_id":"ubuntu-agent-001",');
  socket.write('"hostname":"ubuntu","timestamp":"2026-11-20T09:30:00Z","source":"system","level":"ERROR","service":"system","message":"failed"}}\n');
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.equal(received.length, 1);
  assert.match(responses.join(''), /"type":"auth_ok"/);
  assert.match(responses.join(''), /"type":"log_ok"/);
  socket.end();
  await new Promise((resolve) => server.close(resolve));
});

test('TCP receiver rechecks the Agent credential for every message', async () => {
  let authenticationChecks = 0;
  let savedLogs = 0;
  const server = startLogReceiver({
    port: 0,
    authenticateAgent: async () => {
      authenticationChecks += 1;
      return authenticationChecks === 1
        ? { id: 'agent-id', agentId: 'ubuntu-agent-001', logMonitoringEnabled: true }
        : null;
    },
    saveLog: async () => { savedLogs += 1; },
    heartbeat: async () => {},
  });
  await new Promise((resolve) => server.once('listening', resolve));
  const socket = net.createConnection({ host: '127.0.0.1', port: server.address().port });
  await new Promise((resolve) => socket.once('connect', resolve));
  let response = '';
  socket.on('data', (chunk) => { response += chunk.toString(); });
  socket.write('{"type":"auth","agent_id":"ubuntu-agent-001","token":"signed-token"}\n');
  await new Promise((resolve) => setTimeout(resolve, 20));
  socket.write('{"type":"log","event":{"event_id":"test-2","agent_id":"ubuntu-agent-001"}}\n');
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.equal(authenticationChecks, 2);
  assert.equal(savedLogs, 0);
  assert.match(response, /"type":"auth_ok"/);
  assert.match(response, /"type":"auth_failed"/);
  socket.destroy();
  await new Promise((resolve) => server.close(resolve));
});

test('TCP heartbeat does not use a virtual machine timestamp', async () => {
  const heartbeats = [];
  const server = startLogReceiver({
    port: 0,
    authenticateAgent: async () => ({
      id: 'agent-id',
      agentId: 'ubuntu-agent-001',
      logMonitoringEnabled: true,
    }),
    saveLog: async () => {},
    heartbeat: async (...args) => {
      heartbeats.push(args);
      return true;
    },
  });
  await new Promise((resolve) => server.once('listening', resolve));
  const socket = net.createConnection({ host: '127.0.0.1', port: server.address().port });
  await new Promise((resolve) => socket.once('connect', resolve));
  let response = '';
  socket.on('data', (chunk) => { response += chunk.toString(); });
  socket.write('{"type":"auth","agent_id":"ubuntu-agent-001","token":"signed-token"}\n');
  await new Promise((resolve) => setTimeout(resolve, 20));
  socket.write('{"type":"heartbeat","timestamp":"2000-01-01T00:00:00.000Z"}\n');
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.deepEqual(heartbeats, [['agent-id']]);
  assert.match(response, /"type":"heartbeat_ok"/);
  assert.match(response, /"log_monitoring_enabled":true/);
  socket.end();
  await new Promise((resolve) => server.close(resolve));
});

test('TCP receiver pauses log delivery without acknowledging queued events', async () => {
  let savedLogs = 0;
  const server = startLogReceiver({
    port: 0,
    authenticateAgent: async () => ({
      id: 'agent-id',
      agentId: 'ubuntu-agent-001',
      logMonitoringEnabled: false,
    }),
    saveLog: async () => { savedLogs += 1; return false; },
    heartbeat: async () => false,
  });
  await new Promise((resolve) => server.once('listening', resolve));
  const socket = net.createConnection({ host: '127.0.0.1', port: server.address().port });
  await new Promise((resolve) => socket.once('connect', resolve));
  let response = '';
  socket.on('data', (chunk) => { response += chunk.toString(); });
  socket.write('{"type":"auth","agent_id":"ubuntu-agent-001","token":"signed-token"}\n');
  await new Promise((resolve) => setTimeout(resolve, 20));
  socket.write('{"type":"log","event":{"event_id":"queued-1","agent_id":"ubuntu-agent-001"}}\n');
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.equal(savedLogs, 0);
  assert.match(response, /"type":"log_paused","event_id":"queued-1"/);
  socket.end();
  await new Promise((resolve) => server.close(resolve));
});
