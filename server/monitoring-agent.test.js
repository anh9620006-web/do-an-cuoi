import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createAgentToken,
  getAgentStatus,
  hashAgentToken,
  validateAgentUpdate,
  validateAgentMetrics,
} from './monitoring-agent.js';

const metrics = {
  sampledAt: '2026-11-16T03:00:00.000Z',
  memory: { usedBytes: 40, totalBytes: 100, usagePercent: 40 },
  cpu: { usagePercent: 15 },
  disks: [{ mount: '/', usedBytes: 20, totalBytes: 100, usagePercent: 20 }],
  trafficSourceStatus: 'available',
  traffic: {
    requestsPerSecond: 2,
    concurrentRequests: 3,
    http4xxRatePercent: 1,
    http5xxRatePercent: 0,
    averageResponseTimeMs: 40,
    p95ResponseTimeMs: 90,
    windowSeconds: 60,
  },
};

test('agent tokens are random and stored as one-way hashes', () => {
  const first = createAgentToken();
  const second = createAgentToken();
  assert.match(first, /^[a-f0-9]{64}$/);
  assert.notEqual(first, second);
  assert.equal(hashAgentToken(first), hashAgentToken(first));
  assert.notEqual(hashAgentToken(first), first);
});

test('metrics are normalized and retain unavailable traffic as an explicit state', () => {
  const result = validateAgentMetrics(metrics);
  assert.equal(result.sampledAt.toISOString(), metrics.sampledAt);
  assert.deepEqual(result.traffic, metrics.traffic);
  assert.equal(validateAgentMetrics({
    ...metrics,
    traffic: null,
    trafficSourceStatus: 'not_configured',
  }).traffic, null);
});

test('metrics validation rejects invalid resource and traffic measurements', () => {
  assert.throws(() => validateAgentMetrics({
    ...metrics,
    memory: { usedBytes: 120, totalBytes: 100, usagePercent: 120 },
  }), /RAM/);
  assert.throws(() => validateAgentMetrics({
    ...metrics,
    traffic: { ...metrics.traffic, http5xxRatePercent: 101 },
  }), /Traffic/);
  assert.throws(() => validateAgentMetrics({
    ...metrics,
    traffic: null,
    trafficSourceStatus: 'available',
  }), /Traffic/);
});

test('Agent OFFLINE is based on heartbeat age, independently of website status', () => {
  const now = Date.parse('2026-11-16T03:00:00.000Z');
  const agent = { intervalSeconds: 30, lastSeenAt: new Date(now - 90000) };
  assert.equal(getAgentStatus(agent, now), 'ONLINE');
  assert.equal(getAgentStatus({ ...agent, lastSeenAt: new Date(now - 90001) }, now), 'OFFLINE');
  assert.equal(getAgentStatus({ ...agent, lastSeenAt: null }, now), 'OFFLINE');
  assert.equal(getAgentStatus({ intervalSeconds: 15, lastSeenAt: new Date(now - 80000) }, now), 'ONLINE');
  assert.equal(getAgentStatus({ lastSeenAt: new Date(now - 80000) }, now), 'ONLINE');
});

test('agent updates trim editable values and validate the interval and identity', () => {
  assert.deepEqual(validateAgentUpdate({
    name: '  VM kế toán  ',
    agentId: '  192.168.1.25  ',
    intervalSeconds: 60,
  }), {
    name: 'VM kế toán',
    agentId: '192.168.1.25',
    intervalSeconds: 60,
  });
  assert.throws(() => validateAgentUpdate({
    name: ' ',
    agentId: 'server-1',
    intervalSeconds: 30,
  }), /Tên máy/);
  assert.throws(() => validateAgentUpdate({
    name: 'Server',
    agentId: 'server 1',
    intervalSeconds: 30,
  }), /Tên máy/);
  assert.throws(() => validateAgentUpdate({
    name: 'Server',
    agentId: 'server-1',
    intervalSeconds: 301,
  }), /Tên máy/);
});
