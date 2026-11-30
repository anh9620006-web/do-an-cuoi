import test from 'node:test';
import assert from 'node:assert/strict';
import { authenticateAgent, collectMetrics, parseConfiguration, runAgent } from './monitoring-agent.js';

const validEnvironment = {
  MONITORING_API_URL: 'https://monitor.example.com',
  MONITORING_AGENT_ID: 'agent-id',
  MONITORING_AGENT_TOKEN: 'a'.repeat(64),
};

test('agent configuration requires HTTPS for the central backend', () => {
  assert.throws(() => parseConfiguration({
    ...validEnvironment,
    MONITORING_API_URL: 'http://monitor.example.com',
  }), /HTTPS/);
  const configuration = parseConfiguration(validEnvironment);
  assert.equal(configuration.apiUrl.href, 'https://monitor.example.com/api/agent/metrics');
  assert.equal(configuration.authUrl.href, 'https://monitor.example.com/api/agent/auth');
  assert.equal(configuration.intervalSeconds, 30);
  assert.equal(parseConfiguration({
    ...validEnvironment,
    MONITORING_API_URL: 'https://monitor.example.com/api/',
  }).apiUrl.href, 'https://monitor.example.com/api/agent/metrics');
});

test('agent collects host resources and explicitly marks unconfigured Traffic', async () => {
  let warning;
  const metrics = await collectMetrics({}, {
    systemInformation: {
      mem: async () => ({ used: 40, total: 100 }),
      currentLoad: async () => ({ currentLoad: 10 }),
      fsSize: async () => [{ mount: '/', used: 30, size: 100 }],
    },
    fetchTraffic: async () => ({ traffic: null, trafficSourceStatus: 'not_configured' }),
    warn: (message) => { warning = message; },
  });
  assert.equal(metrics.memory.usagePercent, 40);
  assert.equal(metrics.cpu.usagePercent, 10);
  assert.deepEqual(metrics.disks, [{ mount: '/', usedBytes: 30, totalBytes: 100, usagePercent: 30 }]);
  assert.equal(metrics.trafficSourceStatus, 'not_configured');
  assert.equal(warning, undefined);
});

test('agent reports Traffic source failures without dropping host resource metrics', async () => {
  const warnings = [];
  const metrics = await collectMetrics({}, {
    systemInformation: {
      mem: async () => ({ used: 1, total: 2 }),
      currentLoad: async () => ({ currentLoad: 5 }),
      fsSize: async () => [],
    },
    fetchTraffic: async () => { throw new Error('connection refused'); },
    warn: (message) => warnings.push(message),
  });
  assert.equal(metrics.traffic, null);
  assert.equal(metrics.trafficSourceStatus, 'unavailable');
  assert.match(warnings[0], /connection refused/);
});

test('agent exchanges its credential for a short-lived JWT before sending metrics', async () => {
  const configuration = {
    apiUrl: new URL('https://monitor.example.com/api/agent/metrics'),
    authUrl: new URL('https://monitor.example.com/api/agent/auth'),
    agentId: 'agent-id',
    token: 'a'.repeat(64),
    intervalSeconds: 30,
  };
  const sent = [];
  await runAgent(configuration, {
    collect: async () => ({ sampledAt: new Date().toISOString() }),
    send: async (url, options) => {
      sent.push({ url, options });
      if (url.pathname.endsWith('/auth')) {
        return {
          ok: true,
          json: async () => ({ access_token: 'signed-agent-jwt', expires_in: 3600 }),
        };
      }
      return { ok: true };
    },
    shouldStop: () => sent.some((request) => request.url.pathname.endsWith('/metrics')),
    log: () => {},
    errorLog: (message) => assert.fail(message),
  });
  assert.equal(sent.length, 2);
  assert.equal(sent[0].url.protocol, 'https:');
  assert.deepEqual(JSON.parse(sent[0].options.body), {
    agent_id: configuration.agentId,
    token: configuration.token,
    agent_type: 'monitoring-agent',
  });
  assert.equal(sent[1].options.headers.authorization, 'Bearer signed-agent-jwt');
  assert.equal(JSON.parse(sent[1].options.body).agentId, configuration.agentId);
});

test('Agent authentication rejects an invalid token response', async () => {
  const configuration = parseConfiguration(validEnvironment);
  await assert.rejects(() => authenticateAgent(configuration, async () => ({
    ok: true,
    json: async () => ({ access_token: '' }),
  })), /invalid Agent access token/i);
});
