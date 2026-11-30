import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createExpressMetricsMiddleware } from './express-metrics.js';

function createRequest(path = '/page', authorization = 'Bearer local-secret') {
  return {
    path,
    method: 'GET',
    socket: { remoteAddress: '127.0.0.1' },
    get: (name) => name === 'authorization' ? authorization : undefined,
  };
}

function createResponse(statusCode = 200) {
  const response = new EventEmitter();
  response.statusCode = statusCode;
  response.json = (value) => {
    response.body = value;
    return response;
  };
  response.status = (value) => {
    response.statusCode = value;
    return response;
  };
  return response;
}

test('Express middleware counts response traffic and excludes its own metrics endpoint', () => {
  const middleware = createExpressMetricsMiddleware({ token: 'local-secret' });
  const response = createResponse(500);
  middleware(createRequest(), response, () => response.emit('finish'));
  const metricsResponse = createResponse();
  middleware(createRequest('/__monitoring/metrics'), metricsResponse, () => {
    assert.fail('Metrics endpoint should not continue into the application');
  });

  assert.equal(metricsResponse.body.requestsPerSecond > 0, true);
  assert.equal(metricsResponse.body.concurrentRequests, 0);
  assert.equal(metricsResponse.body.http5xxRatePercent, 100);
  assert.equal(metricsResponse.body.p95ResponseTimeMs > 0, true);
});

test('Express metrics report no average or P95 when the window has no completed requests', () => {
  const middleware = createExpressMetricsMiddleware({ token: 'local-secret' });
  const response = createResponse();
  middleware(createRequest('/__monitoring/metrics'), response, () => {});
  assert.equal(response.body.requestsPerSecond, 0);
  assert.equal(response.body.averageResponseTimeMs, null);
  assert.equal(response.body.p95ResponseTimeMs, null);
});

test('Express metrics endpoint requires loopback and its bearer token', () => {
  const middleware = createExpressMetricsMiddleware({ token: 'local-secret' });
  const remoteResponse = createResponse();
  middleware({ ...createRequest('/__monitoring/metrics'), socket: { remoteAddress: '192.0.2.1' } }, remoteResponse, () => {});
  assert.equal(remoteResponse.statusCode, 403);

  const tokenResponse = createResponse();
  middleware(createRequest('/__monitoring/metrics', 'Bearer wrong'), tokenResponse, () => {});
  assert.equal(tokenResponse.statusCode, 401);
});
