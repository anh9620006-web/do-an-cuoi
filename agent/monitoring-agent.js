import os from 'node:os';
import path from 'node:path';
import si from 'systeminformation';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const metricPath = '/api/agent/metrics';

export function parseConfiguration(env = process.env) {
  if (!env.MONITORING_API_URL) {
    throw new Error('Cần cấu hình MONITORING_API_URL của backend HTTPS.');
  }
  const apiUrl = new URL(env.MONITORING_API_URL);
  if (apiUrl.protocol !== 'https:' || apiUrl.username || apiUrl.password) {
    throw new Error('MONITORING_API_URL phải là URL HTTPS hợp lệ, không chứa thông tin đăng nhập.');
  }
  const agentId = env.MONITORING_AGENT_ID || '';
  const token = env.MONITORING_AGENT_TOKEN || '';
  if (!agentId || agentId.length > 128 || !/^[a-f0-9]{64}$/i.test(token)) {
    throw new Error('Cần cấu hình MONITORING_AGENT_ID và token hợp lệ trong MONITORING_AGENT_TOKEN.');
  }
  const intervalSeconds = Number(env.MONITORING_INTERVAL_SECONDS || 30);
  if (!Number.isInteger(intervalSeconds) || intervalSeconds < 15 || intervalSeconds > 300) {
    throw new Error('MONITORING_INTERVAL_SECONDS phải là số nguyên từ 15 đến 300.');
  }

  const trafficUrl = env.MONITORING_TRAFFIC_URL ? new URL(env.MONITORING_TRAFFIC_URL) : null;
  const trafficToken = env.MONITORING_TRAFFIC_TOKEN || '';
  if (trafficUrl && (!['http:', 'https:'].includes(trafficUrl.protocol) ||
    !['localhost', '127.0.0.1', '::1'].includes(trafficUrl.hostname) ||
    trafficUrl.username || trafficUrl.password || !trafficToken)) {
    throw new Error('Nguồn Traffic phải là URL cục bộ và cần MONITORING_TRAFFIC_TOKEN.');
  }
  if (!trafficUrl && trafficToken) {
    throw new Error('Chỉ cấu hình MONITORING_TRAFFIC_TOKEN khi đã có MONITORING_TRAFFIC_URL.');
  }

  apiUrl.pathname = apiUrl.pathname.replace(/\/+$/, '') || metricPath;
  if (apiUrl.pathname.endsWith('/api')) {
    apiUrl.pathname = `${apiUrl.pathname}/agent/metrics`;
  } else if (!apiUrl.pathname.endsWith(metricPath)) {
    apiUrl.pathname = `${apiUrl.pathname}${metricPath}`;
  }
  const authUrl = new URL(apiUrl);
  authUrl.pathname = authUrl.pathname.replace(/\/api\/agent\/metrics\/?$/, '/api/agent/auth');
  return { apiUrl, authUrl, agentId, token, intervalSeconds, trafficUrl, trafficToken };
}

export async function authenticateAgent(configuration, send = fetch) {
  const response = await send(configuration.authUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      agent_id: configuration.agentId,
      token: configuration.token,
      agent_type: 'monitoring-agent',
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Agent authentication failed with HTTP ${response.status}${detail ? `: ${detail}` : ''}`);
  }
  const result = await response.json();
  if (typeof result.access_token !== 'string' || !Number.isInteger(result.expires_in)) {
    throw new Error('Backend returned an invalid Agent access token response.');
  }
  return {
    accessToken: result.access_token,
    expiresAt: Date.now() + result.expires_in * 1000,
  };
}

async function collectTraffic({ trafficUrl, trafficToken }) {
  if (!trafficUrl) return { traffic: null, trafficSourceStatus: 'not_configured' };
  const response = await fetch(trafficUrl, {
    headers: { authorization: `Bearer ${trafficToken}` },
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error(`Nguồn Traffic trả về HTTP ${response.status}.`);
  const traffic = await response.json();
  return { traffic, trafficSourceStatus: 'available' };
}

export async function collectMetrics(configuration, {
  systemInformation = si,
  fetchTraffic = collectTraffic,
  warn = console.warn,
} = {}) {
  const sampledAt = new Date().toISOString();
  const [memory, cpu, filesystems] = await Promise.all([
    systemInformation.mem(),
    systemInformation.currentLoad(),
    systemInformation.fsSize(),
  ]);
  let traffic;
  try {
    traffic = await fetchTraffic(configuration);
  } catch (error) {
    warn(`[agent] Không thể đọc nguồn Traffic: ${error.message}`);
    traffic = { traffic: null, trafficSourceStatus: 'unavailable' };
  }

  return {
    sampledAt,
    memory: {
      usedBytes: memory.used,
      totalBytes: memory.total,
      usagePercent: memory.total ? (memory.used / memory.total) * 100 : 0,
    },
    cpu: { usagePercent: cpu.currentLoad },
    disks: filesystems.map((filesystem) => ({
      mount: filesystem.mount,
      usedBytes: filesystem.used,
      totalBytes: filesystem.size,
      usagePercent: filesystem.size ? (filesystem.used / filesystem.size) * 100 : 0,
    })),
    ...traffic,
  };
}

export async function runAgent(configuration, {
  collect = collectMetrics,
  send = fetch,
  authenticate = authenticateAgent,
  log = console.info,
  errorLog = console.error,
  wait = delay,
  shouldStop = () => false,
} = {}) {
  const endpoint = configuration.apiUrl instanceof URL
    ? configuration.apiUrl
    : new URL(configuration.apiUrl);
  let accessToken = '';
  let accessTokenExpiresAt = 0;

  while (!shouldStop()) {
    try {
      if (!accessToken || accessTokenExpiresAt <= Date.now() + 30_000) {
        const credentials = await authenticate(configuration, send);
        accessToken = credentials.accessToken;
        accessTokenExpiresAt = credentials.expiresAt;
      }
      const metrics = await collect(configuration);
      const response = await send(endpoint, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${accessToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ agentId: configuration.agentId, metrics }),
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) {
        if (response.status === 401) {
          accessToken = '';
          accessTokenExpiresAt = 0;
        }
        const detail = await response.text();
        throw new Error(`Backend trả về HTTP ${response.status}${detail ? `: ${detail}` : ''}`);
      }
      log(`[agent] Đã gửi metrics lúc ${metrics.sampledAt}.`);
    } catch (error) {
      errorLog(`[agent] Gửi metrics thất bại: ${error.message}`);
    }
    if (!shouldStop()) await wait(configuration.intervalSeconds * 1000);
  }
}

async function main() {
  const configuration = parseConfiguration();
  console.info(`[agent] Bắt đầu giám sát máy chủ "${os.hostname()}".`);
  await runAgent(configuration);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`[agent] Không thể khởi động: ${error.message}`);
    process.exitCode = 1;
  });
}
