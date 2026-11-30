import { createHash, randomBytes } from 'node:crypto';

const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const isPercent = (value) => isFiniteNumber(value) && value >= 0 && value <= 100;

export function createAgentToken() {
  return randomBytes(32).toString('hex');
}

export function hashAgentToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

export function validateAgentUpdate(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new Error('Thông tin máy LAN không hợp lệ.');
  }
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const agentId = typeof body.agentId === 'string' ? body.agentId.trim() : '';
  const intervalSeconds = body.intervalSeconds;
  if (!name || name.length > 80 || !agentId || agentId.length > 128 ||
    !/^[a-zA-Z0-9._-]+$/.test(agentId) ||
    !Number.isInteger(intervalSeconds) || intervalSeconds < 15 || intervalSeconds > 300) {
    throw new Error('Tên máy, Agent ID hoặc chu kỳ gửi chỉ số không hợp lệ.');
  }
  return { name, agentId, intervalSeconds };
}

function validateByteUsage(value, label) {
  if (!value || !isFiniteNumber(value.usedBytes) || !isFiniteNumber(value.totalBytes) ||
    value.usedBytes < 0 || value.totalBytes <= 0 || value.usedBytes > value.totalBytes ||
    !isPercent(value.usagePercent)) {
    throw new Error(`Chỉ số ${label} không hợp lệ.`);
  }
  return {
    usedBytes: value.usedBytes,
    totalBytes: value.totalBytes,
    usagePercent: value.usagePercent,
  };
}

export function validateAgentMetrics(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new Error('Dữ liệu metrics không hợp lệ.');
  }

  const sampledAt = new Date(body.sampledAt);
  if (typeof body.sampledAt !== 'string' || !Number.isFinite(sampledAt.getTime())) {
    throw new Error('Thời điểm thu thập metrics không hợp lệ.');
  }
  const memory = validateByteUsage(body.memory, 'RAM');
  if (!body.cpu || !isPercent(body.cpu.usagePercent)) {
    throw new Error('Chỉ số CPU không hợp lệ.');
  }
  if (!Array.isArray(body.disks) || body.disks.length > 64) {
    throw new Error('Danh sách Disk không hợp lệ.');
  }
  const disks = body.disks.map((disk) => {
    if (!disk || typeof disk.mount !== 'string' || disk.mount.length > 256) {
      throw new Error('Tên phân vùng Disk không hợp lệ.');
    }
    return { mount: disk.mount, ...validateByteUsage(disk, 'Disk') };
  });

  const trafficSourceStatus = body.trafficSourceStatus;
  if (!['available', 'unavailable', 'not_configured'].includes(trafficSourceStatus)) {
    throw new Error('Trạng thái nguồn Traffic không hợp lệ.');
  }
  let traffic = null;
  if (trafficSourceStatus === 'available') {
    const source = body.traffic;
    if (!source ||
      !isFiniteNumber(source.requestsPerSecond) || source.requestsPerSecond < 0 ||
      !Number.isInteger(source.concurrentRequests) || source.concurrentRequests < 0 ||
      !isPercent(source.http4xxRatePercent) || !isPercent(source.http5xxRatePercent) ||
      !(source.averageResponseTimeMs === null ||
        (isFiniteNumber(source.averageResponseTimeMs) && source.averageResponseTimeMs >= 0)) ||
      !(source.p95ResponseTimeMs === null ||
        (isFiniteNumber(source.p95ResponseTimeMs) && source.p95ResponseTimeMs >= 0)) ||
      !Number.isInteger(source.windowSeconds) || source.windowSeconds < 1 || source.windowSeconds > 3600) {
      throw new Error('Chỉ số Traffic không hợp lệ.');
    }
    traffic = {
      requestsPerSecond: source.requestsPerSecond,
      concurrentRequests: source.concurrentRequests,
      http4xxRatePercent: source.http4xxRatePercent,
      http5xxRatePercent: source.http5xxRatePercent,
      averageResponseTimeMs: source.averageResponseTimeMs,
      p95ResponseTimeMs: source.p95ResponseTimeMs,
      windowSeconds: source.windowSeconds,
    };
  } else if (body.traffic !== null) {
    throw new Error('Không được gửi chỉ số Traffic khi nguồn chưa sẵn sàng.');
  }

  return {
    sampledAt,
    memory,
    cpu: { usagePercent: body.cpu.usagePercent },
    disks,
    trafficSourceStatus,
    traffic,
  };
}

export function getAgentStatus(agent, now = Date.now()) {
  const lastSeenAt = agent.lastSeenAt ? new Date(agent.lastSeenAt).getTime() : 0;
  const intervalSeconds = Number.isFinite(agent.intervalSeconds) && agent.intervalSeconds > 0
    ? Math.max(agent.intervalSeconds, 30)
    : 30;
  return lastSeenAt && now - lastSeenAt <= intervalSeconds * 3000 ? 'ONLINE' : 'OFFLINE';
}
