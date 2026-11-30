import { isIP } from 'node:net';
import { performance } from 'node:perf_hooks';

function isLoopbackAddress(address = '') {
  const normalized = address.toLowerCase().replace(/^::ffff:/, '');
  return normalized === '::1' || (isIP(normalized) === 4 && normalized.startsWith('127.'));
}

export function createExpressMetricsMiddleware({
  token = process.env.MONITORING_TRAFFIC_TOKEN,
  path = '/__monitoring/metrics',
  windowSeconds = 60,
} = {}) {
  if (!token || typeof token !== 'string') {
    throw new Error('Cần cấu hình MONITORING_TRAFFIC_TOKEN để bật endpoint metrics nội bộ.');
  }
  if (!path.startsWith('/') || !Number.isInteger(windowSeconds) || windowSeconds < 1 || windowSeconds > 3600) {
    throw new Error('Cấu hình Express metrics không hợp lệ.');
  }

  const requests = [];
  const activeRequests = new Set();
  const windowMs = windowSeconds * 1000;
  const startedAt = Date.now();

  function prune(now) {
    while (requests.length && requests[0].completedAt < now - windowMs) requests.shift();
  }

  function snapshot() {
    const now = Date.now();
    prune(now);
    const elapsedSeconds = Math.min(windowSeconds, Math.max(1, (now - startedAt) / 1000));
    const responseTimes = requests.map((request) => request.responseTimeMs).sort((a, b) => a - b);
    const error4xx = requests.filter((request) => request.statusCode >= 400 && request.statusCode < 500).length;
    const error5xx = requests.filter((request) => request.statusCode >= 500).length;

    return {
      windowSeconds,
      requestsPerSecond: requests.length / elapsedSeconds,
      concurrentRequests: activeRequests.size,
      http4xxRatePercent: requests.length ? (error4xx / requests.length) * 100 : 0,
      http5xxRatePercent: requests.length ? (error5xx / requests.length) * 100 : 0,
      averageResponseTimeMs: responseTimes.length
        ? responseTimes.reduce((total, value) => total + value, 0) / responseTimes.length
        : null,
      p95ResponseTimeMs: responseTimes.length
        ? responseTimes[Math.ceil(responseTimes.length * 0.95) - 1]
        : null,
    };
  }

  return function expressMetricsMiddleware(req, res, next) {
    if (req.path === path && req.method === 'GET') {
      if (!isLoopbackAddress(req.socket.remoteAddress)) {
        return res.status(403).json({ error: 'Metrics chỉ được truy cập từ máy chủ cục bộ.' });
      }
      if (req.get('authorization') !== `Bearer ${token}`) {
        return res.status(401).json({ error: 'Token Traffic không hợp lệ.' });
      }
      return res.json(snapshot());
    }

    const request = Symbol();
    const startedAt = performance.now();
    activeRequests.add(request);
    let completed = false;
    const finish = () => {
      if (completed) return;
      completed = true;
      activeRequests.delete(request);
      requests.push({
        completedAt: Date.now(),
        responseTimeMs: Math.max(0, performance.now() - startedAt),
        statusCode: res.statusCode,
      });
      prune(Date.now());
    };
    res.once('finish', finish);
    res.once('close', finish);
    next();
  };
}
