import 'dotenv/config';

import { promises as dns } from 'node:dns';
import { isIP } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cron from 'node-cron';
import express from 'express';
import mongoose from 'mongoose';
import nodemailer from 'nodemailer';
import { collectEvidence } from './diagnosis.js';
import { analyzeIncidentWithAI, isAiDiagnosisEnabled, translateDiagnosisToEnglish } from './ai-diagnosis.js';
import { createAuthRouter } from './auth.js';
import { canViewMonitor, isAdmin, visibleMonitors } from './authorization.js';
import { getAcceptedRecipients, getPendingRecipients } from './email-delivery.js';
import { assertMonitorRedirectAllowed, isAllowedLocalIPv4, isLocalMonitorUrl } from './monitor-url-policy.js';
import { isMonitorAlertEnabled } from './notification-policy.js';
import {
  createAgentToken,
  getAgentStatus,
  hashAgentToken,
  validateAgentMetrics,
  validateAgentUpdate,
} from './monitoring-agent.js';
import { compareLogsByReceivedAtDescending, logReceivedAtSort } from './log-ordering.js';
import { buildSmtpTransportOptions } from './smtp-config.js';
import { startLogReceiver } from './log-receiver.js';
import { createTokenServiceFromEnv } from './token-service.js';

const app = express();
const port = Number(process.env.PORT || 4000);
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const memory = {
  monitors: [],
  checks: [],
  incidents: [],
  agents: [],
  agentMetrics: [],
  logs: [],
};
let storageMode = 'memory';
let mailer;
const activeChecks = new Map();
const deletingMonitors = new Set();
// Dem so lan SLOW lien tiep theo tung monitor (reset ve 0 khi site UP hoac DOWN)
const slowConsecutiveCounts = new Map();

const monitorSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 80 },
  url: { type: String, required: true, trim: true, maxlength: 2048 },
  enabled: { type: Boolean, default: true },
  intervalSeconds: { type: Number, default: 60 },
  slowThresholdMs: { type: Number, default: 1000 },
  ownerId: { type: String, default: '' },
  status: { type: String, enum: ['UP', 'DOWN', 'SLOW', 'UNKNOWN'], default: 'UNKNOWN' },
  lastCheckedAt: { type: Date, default: null },
  lastResponseTimeMs: { type: Number, default: null },
  lastHttpStatus: { type: Number, default: null },
  lastError: { type: String, default: '' },
}, { timestamps: true });

const checkSchema = new mongoose.Schema({
  monitorId: { type: String, required: true, index: true },
  status: { type: String, enum: ['UP', 'DOWN', 'SLOW'], required: true },
  responseTimeMs: { type: Number, default: null },
  httpStatus: { type: Number, default: null },
  error: { type: String, default: '' },
  diagnosis: { type: mongoose.Schema.Types.Mixed, default: null },
  checkedAt: { type: Date, default: Date.now, index: true },
});

const incidentSchema = new mongoose.Schema({
  monitorId: { type: String, required: true, index: true },
  monitorName: { type: String, required: true },
  monitorUrl: { type: String, required: true },
  startedAt: { type: Date, default: Date.now, index: true },
  resolvedAt: { type: Date, default: null },
  status: { type: String, enum: ['OPEN', 'RESOLVED'], default: 'OPEN' },
  durationMs: { type: Number, default: null },
  diagnosis: { type: mongoose.Schema.Types.Mixed, default: null },
});

const monitoringAgentSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 80 },
  agentId: { type: String, required: true, unique: true, index: true, maxlength: 128 },
  monitorId: { type: String, default: '' },
  tokenHash: { type: String, required: true, unique: true, select: false },
  logTokenHash: { type: String, default: '', select: false },
  authVersion: { type: Number, default: 0 },
  intervalSeconds: { type: Number, default: 30, min: 15, max: 300 },
  logMonitoringEnabled: { type: Boolean, default: false },
  lastSeenAt: { type: Date, default: null },
  hostname: { type: String, default: '', maxlength: 253 },
  version: { type: String, default: '', maxlength: 64 },
  isActive: { type: Boolean, default: true },
}, { timestamps: true });

const agentMetricSchema = new mongoose.Schema({
  agentId: { type: String, required: true, index: true },
  sampledAt: { type: Date, required: true, index: true, expires: 2592000 },
  metrics: { type: mongoose.Schema.Types.Mixed, required: true },
});
agentMetricSchema.index({ agentId: 1, sampledAt: -1 });

const logEventSchema = new mongoose.Schema({
  eventId: { type: String, required: true, unique: true, maxlength: 128 },
  agentId: { type: String, required: true, index: true, maxlength: 128 },
  hostname: { type: String, default: '', maxlength: 253 },
  timestamp: { type: Date, required: true },
  receivedAt: { type: Date, required: true, default: Date.now },
  source: { type: String, enum: ['system', 'application'], required: true, index: true },
  level: { type: String, enum: ['DEBUG', 'INFO', 'WARNING', 'ERROR', 'CRITICAL'], required: true, index: true },
  service: { type: String, default: '', maxlength: 128 },
  message: { type: String, required: true, maxlength: 64 * 1024 },
  rawData: { type: mongoose.Schema.Types.Mixed, default: null },
}, { timestamps: true });
logEventSchema.index({ agentId: 1, timestamp: -1 });
logEventSchema.index({ receivedAt: -1 });
logEventSchema.index({ agentId: 1, receivedAt: -1 });
logEventSchema.index({ timestamp: 1 }, { expireAfterSeconds: Number(process.env.LOG_RETENTION_DAYS || 30) * 24 * 60 * 60 });

const Monitor = mongoose.model('Monitor', monitorSchema);
const Check = mongoose.model('Check', checkSchema);
const Incident = mongoose.model('Incident', incidentSchema);
const MonitoringAgent = mongoose.model('MonitoringAgent', monitoringAgentSchema);
const AgentMetric = mongoose.model('AgentMetric', agentMetricSchema);
const LogEvent = mongoose.model('LogEvent', logEventSchema);

async function releaseUserMonitors(userId) {
  if (storageMode === 'mongodb') {
    await Monitor.updateMany({ ownerId: userId }, { $set: { ownerId: '' } });
    return;
  }
  for (const monitor of memory.monitors) {
    if (monitor.ownerId === userId) monitor.ownerId = '';
  }
}

const serialize = (value) => {
  const record = value?.toObject ? value.toObject() : value;
  return record ? { ...record, id: String(record._id ?? record.id), _id: undefined, __v: undefined } : null;
};

function serializeAgent(value) {
  const record = value?.toObject ? value.toObject() : value;
  if (!record) return null;
  const { tokenHash: _tokenHash, logTokenHash: _logTokenHash, _id, __v, ...agent } = record;
  return { ...agent, id: String(_id ?? record.id) };
}

async function listAgents() {
  return storageMode === 'mongodb'
    ? (await MonitoringAgent.find().sort({ createdAt: -1 })).map(serializeAgent)
    : [...memory.agents].sort((a, b) => b.createdAt - a.createdAt).map(serializeAgent);
}

async function getAgent(id) {
  if (storageMode === 'mongodb') {
    if (!mongoose.isValidObjectId(id)) return null;
    return serializeAgent(await MonitoringAgent.findById(id));
  }
  return serializeAgent(memory.agents.find((agent) => agent.id === id));
}

async function createAgent(data) {
  if (storageMode === 'mongodb') return serializeAgent(await MonitoringAgent.create(data));
  const now = new Date();
  const agent = {
    ...data,
    id: crypto.randomUUID(),
    lastSeenAt: null,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };
  memory.agents.push(agent);
  return serializeAgent(agent);
}

async function updateAgent(id, changes) {
  if (storageMode === 'mongodb') {
    if (!mongoose.isValidObjectId(id)) return null;
    return serializeAgent(await MonitoringAgent.findByIdAndUpdate(id, changes, {
      new: true,
      runValidators: true,
    }));
  }
  const agent = memory.agents.find((item) => item.id === id);
  if (!agent) return null;
  Object.assign(agent, changes, { updatedAt: new Date() });
  return serializeAgent(agent);
}

async function agentIdInUse(agentId, exceptId) {
  if (storageMode === 'mongodb') {
    return Boolean(await MonitoringAgent.exists({ agentId, _id: { $ne: exceptId } }));
  }
  return memory.agents.some((agent) => agent.id !== exceptId && agent.agentId === agentId);
}

async function migrateAgentIdentityData(previousAgentId, agentId) {
  if (storageMode === 'mongodb') {
    await Promise.all([
      LogEvent.updateMany({ agentId: previousAgentId }, { $set: { agentId } }),
      AgentMetric.updateMany({ agentId: previousAgentId }, { $set: { agentId } }),
    ]);
    return;
  }
  for (const log of memory.logs) {
    if (log.agentId === previousAgentId) log.agentId = agentId;
  }
  for (const metric of memory.agentMetrics) {
    if (metric.agentId === previousAgentId) metric.agentId = agentId;
  }
}

async function removeAgent(id) {
  if (storageMode === 'mongodb') {
    if (!mongoose.isValidObjectId(id)) return false;
    const deleted = await MonitoringAgent.findByIdAndDelete(id);
    if (!deleted) return false;
    await AgentMetric.deleteMany({ agentId: id });
    return true;
  }
  const exists = memory.agents.some((agent) => agent.id === id);
  memory.agents = memory.agents.filter((agent) => agent.id !== id);
  memory.agentMetrics = memory.agentMetrics.filter((metric) => metric.agentId !== id);
  return exists;
}

async function findAgentCredential(agentId, token, agentType) {
  const tokenHash = hashAgentToken(token);
  if (storageMode === 'mongodb') {
    const credentialField = agentType === 'monitoring-agent' ? 'tokenHash' : 'logTokenHash';
    const identity = { isActive: true };
    const credential = {
      $or: [
        { [credentialField]: tokenHash },
        ...(agentType === 'log-agent'
          ? [{ logTokenHash: '' }, { logTokenHash: { $exists: false } }]
          : []),
      ],
    };
    let agent = await MonitoringAgent.findOne({
      $and: [{ agentId }, identity, credential],
    }).select('+tokenHash +logTokenHash');
    if (!agent && mongoose.isValidObjectId(agentId)) {
      agent = await MonitoringAgent.findOne({
        $and: [{ _id: agentId }, identity, credential],
      }).select('+tokenHash +logTokenHash');
    }
    if (!agent) return null;
    if (agentType === 'log-agent' && agent.logTokenHash && agent.logTokenHash !== tokenHash) return null;
    if (agentType === 'log-agent' && !agent.logTokenHash && agent.tokenHash !== tokenHash) return null;
    return serializeAgent(agent);
  }
  const agent = memory.agents.find((item) => {
    if ((item.agentId !== agentId && item.id !== agentId) || !item.isActive) return false;
    if (agentType === 'monitoring-agent') return item.tokenHash === tokenHash;
    return item.logTokenHash ? item.logTokenHash === tokenHash : item.tokenHash === tokenHash;
  });
  return agent ? serializeAgent(agent) : null;
}

async function updateAgentLastSeen(id, lastSeenAt) {
  if (storageMode === 'mongodb') {
    await MonitoringAgent.updateOne({ _id: id }, { $set: { lastSeenAt } });
    return;
  }
  const agent = memory.agents.find((item) => item.id === id);
  if (agent) agent.lastSeenAt = lastSeenAt;
}

async function saveAgentMetric(agentId, metric) {
  const record = { agentId, sampledAt: metric.sampledAt, metrics: metric };
  if (storageMode === 'mongodb') return AgentMetric.create(record);
  memory.agentMetrics.push({ ...record, id: crypto.randomUUID() });
  const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
  memory.agentMetrics = memory.agentMetrics.filter((item) => new Date(item.sampledAt).getTime() >= cutoff);
  if (memory.agentMetrics.length > 10000) memory.agentMetrics.splice(0, memory.agentMetrics.length - 10000);
  return record;
}

async function agentMetricsFor(agentId, since) {
  if (storageMode === 'mongodb') {
    return AgentMetric.find({ agentId, sampledAt: { $gte: since } })
      .sort({ sampledAt: -1 })
      .limit(10000)
      .lean();
  }
  return memory.agentMetrics
    .filter((metric) => metric.agentId === agentId && new Date(metric.sampledAt).getTime() >= since.getTime())
    .sort((a, b) => new Date(b.sampledAt).getTime() - new Date(a.sampledAt).getTime())
    .slice(0, 10000);
}

async function findTcpAgent(agentId, token) {
  try {
    const claims = auth.tokenService.verifyAccessToken(token, { tokenAudience: 'log-agent' });
    if (claims.agent_type !== 'log-agent' || claims.agent_id !== agentId) return null;
    const agent = await getAgent(claims.sub);
    if (!agent?.isActive || agent.agentId !== agentId ||
      (agent.authVersion ?? 0) !== (claims.token_version ?? 0)) return null;
    return agent;
  } catch (error) {
    if (!['JsonWebTokenError', 'TokenExpiredError', 'NotBeforeError'].includes(error.name)) throw error;
  }

  const tokenHash = hashAgentToken(token);
  if (storageMode === 'mongodb') {
    const agent = await MonitoringAgent.findOne({
      agentId,
      tokenHash,
      $or: [{ logTokenHash: '' }, { logTokenHash: { $exists: false } }],
      isActive: true,
    }).select('+tokenHash +logTokenHash');
    return serializeAgent(agent);
  }
  const agent = memory.agents.find((item) => item.agentId === agentId &&
    item.tokenHash === tokenHash && !item.logTokenHash && item.isActive);
  return agent ? serializeAgent(agent) : null;
}

async function saveTcpLog(agent, event) {
  if (agent.logMonitoringEnabled !== true) return false;
  const allowedLevels = new Set(['DEBUG', 'INFO', 'WARNING', 'ERROR', 'CRITICAL']);
  const allowedSources = new Set(['system', 'application']);
  if (typeof event.event_id !== 'string' || event.event_id.length > 128 ||
    typeof event.message !== 'string' || event.message.length > 64 * 1024 ||
    !allowedLevels.has(String(event.level).toUpperCase()) ||
    !allowedSources.has(String(event.source).toLowerCase())) {
    throw new Error('Log event không hợp lệ.');
  }
  const timestamp = new Date(event.timestamp);
  if (!Number.isFinite(timestamp.getTime())) throw new Error('Timestamp log không hợp lệ.');

  const record = {
    eventId: event.event_id,
    agentId: agent.agentId,
    hostname: typeof event.hostname === 'string' ? event.hostname.slice(0, 253) : '',
    timestamp,
    receivedAt: new Date(),
    source: String(event.source).toLowerCase(),
    level: String(event.level).toUpperCase(),
    service: typeof event.service === 'string' ? event.service.slice(0, 128) : '',
    message: event.message,
    rawData: event.raw_data && typeof event.raw_data === 'object' ? event.raw_data : null,
  };

  if (storageMode === 'mongodb') {
    try {
      await LogEvent.create(record);
    } catch (error) {
      if (error?.code !== 11000) throw error;
    }
  } else {
    if (!memory.logs.some((item) => item.eventId === record.eventId)) {
      memory.logs.push({ ...record, id: crypto.randomUUID() });
      if (memory.logs.length > 10000) memory.logs.splice(0, memory.logs.length - 10000);
    }
  }
  await updateAgentLastSeen(agent.id, record.receivedAt);
  if (typeof agent.hostname !== 'undefined') {
    await mongooseUpdateAgentFields(agent.id, {
      hostname: record.hostname,
      lastSeenAt: record.receivedAt,
    });
  }
  return true;
}

async function mongooseUpdateAgentFields(id, changes) {
  if (storageMode !== 'mongodb') return;
  await MonitoringAgent.updateOne({ _id: id }, { $set: changes });
}


function isPrivateAddress(address) {
  const normalized = address.toLowerCase();
  if (isIP(normalized) === 4) {
    const octets = normalized.split('.').map(Number);
    const [a, b] = octets;
    return a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 0 || b === 168)) ||
      (a === 198 && (b === 18 || b === 19)) ||
      (a === 198 && b === 51 && octets[2] === 100) ||
      (a === 203 && b === 0 && octets[2] === 113);
  }
  return normalized === '::' || normalized === '::1' ||
    normalized.startsWith('fc') || normalized.startsWith('fd') ||
    normalized.startsWith('fe8') || normalized.startsWith('fe9') ||
    normalized.startsWith('fea') || normalized.startsWith('feb') ||
    normalized.startsWith('ff') || normalized.startsWith('::ffff:');
}

async function validateMonitorUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('URL không hợp lệ.');
  }

  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Chỉ chấp nhận URL HTTP/HTTPS công khai, không chứa thông tin đăng nhập.');
  }

  const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!hostname) {
    throw new Error('URL không có tên máy chủ hợp lệ.');
  }

  if (hostname === 'localhost' || (isIP(hostname) === 4 && isAllowedLocalIPv4(hostname))) {
    return url;
  }
  if (hostname.endsWith('.localhost') || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    throw new Error('Địa chỉ local chỉ hỗ trợ localhost hoặc IP IPv4 riêng trực tiếp.');
  }

  const addresses = isIP(hostname) ? [{ address: hostname }] : await dns.lookup(hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address }) => isPrivateAddress(address))) {
    throw new Error('Tên miền phải phân giải đến địa chỉ IP công khai.');
  }
  return url;
}

async function listMonitors() {
  return storageMode === 'mongodb'
    ? (await Monitor.find().sort({ createdAt: -1 })).map(serialize)
    : [...memory.monitors].sort((a, b) => b.createdAt - a.createdAt);
}

async function getMonitor(id) {
  if (storageMode === 'mongodb') {
    if (!mongoose.isValidObjectId(id)) return null;
    return serialize(await Monitor.findById(id));
  }
  return memory.monitors.find((monitor) => monitor.id === id) ?? null;
}

async function createMonitor(data) {
  if (storageMode === 'mongodb') return serialize(await Monitor.create(data));
  const now = new Date();
  const monitor = {
    ...data,
    id: crypto.randomUUID(),
    status: 'UNKNOWN',
    lastCheckedAt: null,
    lastResponseTimeMs: null,
    lastHttpStatus: null,
    lastError: '',
    createdAt: now,
    updatedAt: now,
  };
  memory.monitors.push(monitor);
  return monitor;
}

async function updateMonitor(id, changes) {
  if (storageMode === 'mongodb') {
    if (!mongoose.isValidObjectId(id)) return null;
    return serialize(await Monitor.findByIdAndUpdate(id, changes, { new: true, runValidators: true }));
  }
  const monitor = memory.monitors.find((item) => item.id === id);
  if (!monitor) return null;
  Object.assign(monitor, changes, { updatedAt: new Date() });
  return monitor;
}

async function renameIncidentMonitor(monitorId, name) {
  if (storageMode === 'mongodb') {
    await Incident.updateMany({ monitorId }, { $set: { monitorName: name } });
    return;
  }
  for (const incident of memory.incidents) {
    if (incident.monitorId === monitorId) incident.monitorName = name;
  }
}

async function deleteMonitor(id) {
  if (deletingMonitors.has(id)) return false;
  deletingMonitors.add(id);
  try {
    const pendingCheck = activeChecks.get(id);
    if (pendingCheck) await pendingCheck;
    if (storageMode === 'mongodb') {
      if (!mongoose.isValidObjectId(id)) return false;
      const deleted = await Monitor.findByIdAndDelete(id);
      if (!deleted) return false;
      await Promise.all([
        Check.deleteMany({ monitorId: id }),
        Incident.deleteMany({ monitorId: id }),
        MonitoringAgent.updateMany({ monitorId: id }, { $set: { monitorId: '' } }),
      ]);
      return true;
    }
    const existing = memory.monitors.length;
    memory.monitors = memory.monitors.filter((item) => item.id !== id);
    memory.checks = memory.checks.filter((item) => item.monitorId !== id);
    memory.incidents = memory.incidents.filter((item) => item.monitorId !== id);
    for (const agent of memory.agents) {
      if (agent.monitorId === id) agent.monitorId = '';
    }
    return memory.monitors.length !== existing;
  } finally {
    deletingMonitors.delete(id);
  }
}

async function saveCheck(data) {
  if (storageMode === 'mongodb') return serialize(await Check.create(data));
  const check = { ...data, id: crypto.randomUUID() };
  memory.checks.push(check);
  return check;
}

async function updateCheckDiagnosis(check, diagnosis) {
  if (storageMode === 'mongodb') {
    await Check.findByIdAndUpdate(check.id, { diagnosis });
    return;
  }
  const savedCheck = memory.checks.find((item) => item.id === check.id);
  if (!savedCheck) throw new Error('Không tìm thấy lượt kiểm tra cần cập nhật chẩn đoán.');
  savedCheck.diagnosis = diagnosis;
}

async function checksFor({ monitorId, monitorIds, since, limit = 1000 } = {}) {
  if (storageMode === 'mongodb') {
    const filter = {};
    if (monitorId) filter.monitorId = monitorId;
    else if (monitorIds) filter.monitorId = { $in: monitorIds };
    if (since) filter.checkedAt = { $gte: since };
    const query = Check.find(filter).sort({ checkedAt: -1 });
    if (limit) query.limit(limit);
    return (await query).map(serialize);
  }
  const results = memory.checks
    .filter((item) => (!monitorId || item.monitorId === monitorId) &&
      (!monitorIds || monitorIds.includes(item.monitorId)) && (!since || item.checkedAt >= since))
    .sort((a, b) => b.checkedAt - a.checkedAt);
  return limit ? results.slice(0, limit) : results;
}

async function openIncidentFor(monitorId) {
  if (storageMode === 'mongodb') return serialize(await Incident.findOne({ monitorId, status: 'OPEN' }));
  return memory.incidents.find((item) => item.monitorId === monitorId && item.status === 'OPEN') ?? null;
}

async function startIncident(monitor, diagnosis, startedAt) {
  const incident = {
    monitorId: monitor.id,
    monitorName: monitor.name,
    monitorUrl: monitor.url,
    startedAt,
    resolvedAt: null,
    status: 'OPEN',
    durationMs: null,
    diagnosis,
  };
  if (storageMode === 'mongodb') return serialize(await Incident.create(incident));
  const stored = { ...incident, id: crypto.randomUUID() };
  memory.incidents.push(stored);
  return stored;
}

async function updateIncidentDiagnosis(incident, diagnosis) {
  if (storageMode === 'mongodb') {
    await Incident.findByIdAndUpdate(incident.id, { diagnosis });
    return;
  }
  incident.diagnosis = diagnosis;
}

async function resolveIncident(incident, resolvedAt) {
  const changes = {
    status: 'RESOLVED',
    resolvedAt,
    durationMs: resolvedAt.getTime() - new Date(incident.startedAt).getTime(),
  };
  if (storageMode === 'mongodb') {
    await Incident.findByIdAndUpdate(incident.id, changes);
    return;
  }
  Object.assign(incident, changes);
}

async function resolveOpenIncidentsFor(monitorId, resolvedAt) {
  const openIncidents = storageMode === 'mongodb'
    ? (await Incident.find({ monitorId, status: 'OPEN' })).map(serialize)
    : memory.incidents.filter((incident) => incident.monitorId === monitorId && incident.status === 'OPEN');
  await Promise.all(openIncidents.map((incident) => resolveIncident(incident, resolvedAt)));
  return openIncidents.length > 0;
}

async function incidentsFor({ monitorId, monitorIds, since, limit = 1000 } = {}) {
  let incidents;
  if (storageMode === 'mongodb') {
    const filter = {};
    if (monitorId) filter.monitorId = monitorId;
    else if (monitorIds) filter.monitorId = { $in: monitorIds };
    if (since) filter.$or = [{ startedAt: { $gte: since } }, { resolvedAt: { $gte: since } }, { status: 'OPEN' }];
    incidents = (await Incident.find(filter).sort({ startedAt: -1 }).limit(limit)).map(serialize);
  } else {
    incidents = memory.incidents
      .filter((item) => (!monitorId || item.monitorId === monitorId) &&
        (!monitorIds || monitorIds.includes(item.monitorId)) &&
        (!since || item.startedAt >= since || item.resolvedAt >= since || item.status === 'OPEN'))
      .sort((a, b) => b.startedAt - a.startedAt)
      .slice(0, limit);
  }
  return incidents.slice(0, limit);
}

function validateMonitorInput(body, current = {}) {
  const name = typeof body.name === 'string' ? body.name.trim() : current.name;
  const url = typeof body.url === 'string' ? body.url.trim() : current.url;
  const ownerId = typeof body.ownerId === 'string' ? body.ownerId.trim() : current.ownerId ?? '';
  const intervalSeconds = body.intervalSeconds ?? current.intervalSeconds ?? 60;
  const slowThresholdMs = body.slowThresholdMs ?? current.slowThresholdMs ?? 1000;
  const enabled = body.enabled ?? current.enabled ?? true;

  if (!name || name.length > 80) throw Object.assign(new Error('Tên website bắt buộc và tối đa 80 ký tự.'), { status: 400 });
  if (!url || url.length > 2048) throw Object.assign(new Error('URL website bắt buộc và tối đa 2048 ký tự.'), { status: 400 });
  if (![60, 300, 900].includes(Number(intervalSeconds))) throw Object.assign(new Error('Chu kỳ kiểm tra phải là 1, 5 hoặc 15 phút.'), { status: 400 });
  if (!Number.isInteger(Number(slowThresholdMs)) || Number(slowThresholdMs) < 100 || Number(slowThresholdMs) > 30000) {
    throw Object.assign(new Error('Ngưỡng SLOW phải từ 100 đến 30000 ms.'), { status: 400 });
  }
  if (typeof enabled !== 'boolean') throw Object.assign(new Error('Trạng thái giám sát không hợp lệ.'), { status: 400 });
  if (ownerId && !mongoose.isValidObjectId(ownerId)) {
    throw Object.assign(new Error('Tài khoản được gán không hợp lệ.'), { status: 400 });
  }
  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch {
    throw Object.assign(new Error('URL không hợp lệ.'), { status: 400 });
  }
  if (!['http:', 'https:'].includes(parsedUrl.protocol) || parsedUrl.username || parsedUrl.password) {
    throw Object.assign(new Error('Chỉ chấp nhận URL HTTP/HTTPS, không chứa thông tin đăng nhập.'), { status: 400 });
  }
  return {
    name,
    url: parsedUrl.toString(),
    intervalSeconds: Number(intervalSeconds),
    slowThresholdMs: Number(slowThresholdMs),
    ownerId,
    enabled,
  };
}

/**
 * Gửi email cảnh báo.
 * type: 'down'       - Website xuống lần này (gửi mỗi lần DOWN)
 *       'slow'       - SLOW liên tiếp đủ ngưỡng (count = số lần đầy)
 *       'recovered'  - Đã khôi phục từ DOWN
 */
async function sendAlertEmail(monitor, type, checkedAt, {
  diagnosis = null,
  responseTimeMs = null,
  slowCount = 0,
  recipientsOverride = null,
} = {}) {
  let subject, headerLines;
  if (type === 'down') {
    subject = `[Sự cố] ${monitor.name} đang DOWN`;
    headerLines = [
      `Website: ${monitor.name}`,
      `URL: ${monitor.url}`,
      `Trạng thái: DOWN`,
      `Thời điểm: ${new Date(checkedAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}`,
    ];
  } else if (type === 'slow') {
    subject = `[Cảnh báo chậm] ${monitor.name} phản hồi chậm ${slowCount} lần liên tiếp`;
    headerLines = [
      `Website: ${monitor.name}`,
      `URL: ${monitor.url}`,
      `Trạng thái: SLOW (chậm) - ${slowCount} lần liên tiếp`,
      `Thời điểm: ${new Date(checkedAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}`,
      ...(responseTimeMs !== null ? [`Thời gian phản hồi: ${responseTimeMs} ms (ngưỡng: ${monitor.slowThresholdMs} ms)`] : []),
    ];
  } else {
    subject = `[Đã khôi phục] ${monitor.name} đang hoạt động`;
    headerLines = [
      `Website: ${monitor.name}`,
      `URL: ${monitor.url}`,
      `Trạng thái: ĐÃ KHÔI PHỤC`,
      `Thời điểm: ${new Date(checkedAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}`,
    ];
  }

  const diagLines = diagnosis ? [
    '',
    'Dấu hiệu đã ghi nhận:',
    ...diagnosis.evidence.map((item) => `- ${item}`),
    ...(diagnosis.source === 'ai-unavailable'
      ? ['', 'AI không trả về kết quả phân tích hợp lệ; không sử dụng chẩn đoán theo quy tắc.']
      : []),
    ...(diagnosis.possibleCauses.length
      ? ['', 'Nguyên nhân có thể:', ...diagnosis.possibleCauses.map((item) => `- ${item}`)]
      : []),
    ...(diagnosis.recommendedActions.length
      ? ['', 'Hướng kiểm tra/khắc phục:', ...diagnosis.recommendedActions.map((item, index) => `${index + 1}. ${item}`)]
      : []),
    ...(diagnosis.confidenceNote ? ['', diagnosis.confidenceNote] : []),
  ] : [];

  const text = [...headerLines, ...diagLines].join('\n');
  try {
    const currentMonitor = await getMonitor(monitor.id);
    if (!isMonitorAlertEnabled(currentMonitor)) {
      console.info(`[alert] Bỏ qua email (${type}) cho website đang tạm dừng "${monitor.name}".`);
      return [];
    }
    const recipients = getPendingRecipients(recipientsOverride ?? await auth.notificationRecipients(monitor.ownerId));
    if (!recipients.length) {
      if (!recipientsOverride) {
        console.warn(`[alert] Chưa có email cấu hình cho Admin hoặc User được gán website "${monitor.name}".`);
      }
      return [];
    }
    if (!mailer) {
      console.warn(`[alert] Chưa cấu hình SMTP; không gửi được email cho "${monitor.name}".`);
      return [];
    }
    const result = await mailer.sendMail({ from: process.env.SMTP_FROM || process.env.SMTP_USER, to: recipients, subject, text });
    const acceptedRecipients = getAcceptedRecipients(result, recipients);
    if (acceptedRecipients.length) {
      console.info(`[alert] SMTP chấp nhận email (${type}) cho "${monitor.name}" (${acceptedRecipients.length}/${recipients.length} người nhận).`);
    }
    if (acceptedRecipients.length !== recipients.length) {
      console.warn(`[alert] SMTP chỉ chấp nhận ${acceptedRecipients.length}/${recipients.length} email (${type}) cho "${monitor.name}".`);
    }
    return acceptedRecipients;
  } catch (error) {
    console.error(`[alert] Gửi email cho "${monitor.name}" thất bại.`, {
      code: error.code,
      command: error.command,
      responseCode: error.responseCode,
    });
    return [];
  }
}

async function performCheck(id) {
  if (deletingMonitors.has(id)) throw Object.assign(new Error('Không tìm thấy website.'), { status: 404 });
  if (activeChecks.has(id)) return activeChecks.get(id);
  const operation = (async () => {
    const monitor = await getMonitor(id);
    if (!monitor) throw Object.assign(new Error('Không tìm thấy website.'), { status: 404 });

    const startedAt = Date.now();
    let httpStatus = null;
    let errorMessage = '';
    let responseTimeMs = null;
    let status = 'DOWN';
    try {
      let target = await validateMonitorUrl(monitor.url);
      const initialTarget = target;
      let response;
      for (let redirectCount = 0; redirectCount <= 5; redirectCount += 1) {
        response = await fetch(target, {
          method: 'GET',
          redirect: 'manual',
          signal: AbortSignal.timeout(10000),
          headers: { 'user-agent': 'WebsiteReliabilityDashboard/1.0', range: 'bytes=0-0' },
        });
        if (response.status < 300 || response.status >= 400 || !response.headers.get('location')) break;
        if (redirectCount === 5) throw new Error('Website chuyển hướng quá 5 lần.');
        const nextTarget = await validateMonitorUrl(new URL(response.headers.get('location'), target).toString());
        assertMonitorRedirectAllowed(initialTarget, nextTarget);
        await response.body?.cancel();
        target = nextTarget;
      }
      responseTimeMs = Date.now() - startedAt;
      httpStatus = response.status;
      status = httpStatus >= 400 ? 'DOWN' : responseTimeMs > monitor.slowThresholdMs ? 'SLOW' : 'UP';
      await response.body?.cancel();
    } catch (error) {
      responseTimeMs = Date.now() - startedAt;
      errorMessage = error.name === 'TimeoutError' || error.name === 'AbortError'
        ? 'Hết thời gian chờ (10 giây).'
        : error.message || 'Không thể kết nối website.';
      status = 'DOWN';
    }

    const checkedAt = new Date();
    const previousStatus = monitor.status;
    const recentChecks = await checksFor({ monitorId: id, limit: 4 });
    const checkData = { monitorId: id, status, responseTimeMs, httpStatus, error: errorMessage, checkedAt };
    let diagnosis = status === 'UP' ? null : {
      signal: status,
      evidence: collectEvidence(checkData, [checkData, ...recentChecks], monitor.slowThresholdMs),
      possibleCauses: [],
      recommendedActions: [],
      confidenceNote: 'Đang chờ AI phân tích.',
      source: 'ai-pending',
    };
    let incident = null;
    if (status === 'DOWN') {
      slowConsecutiveCounts.set(id, 0);
      incident = await startIncident(monitor, diagnosis, checkedAt);
    }

    const updated = await updateMonitor(id, {
      status,
      lastCheckedAt: checkedAt,
      lastResponseTimeMs: responseTimeMs,
      lastHttpStatus: httpStatus,
      lastError: errorMessage,
    });
    const check = await saveCheck({ ...checkData, diagnosis });

    // --- Xữ lý cảnh báo & quản lý sự cố ---
    if (status === 'DOWN') {
      const aiDiagnosis = await analyzeIncidentWithAI({
        monitor: updated,
        check: checkData,
        recentChecks: [checkData, ...recentChecks],
      });
      if (aiDiagnosis) {
        diagnosis = { ...diagnosis, ...aiDiagnosis, evidence: diagnosis.evidence };
      } else {
        diagnosis = {
          ...diagnosis,
          source: 'ai-unavailable',
          confidenceNote: 'AI không trả về kết quả phân tích hợp lệ. Không thay thế bằng chẩn đoán theo quy tắc.',
        };
      }
      if (incident) await updateIncidentDiagnosis(incident, diagnosis);
      await updateCheckDiagnosis(check, diagnosis);
      await sendAlertEmail(updated, 'down', checkedAt, { diagnosis });
    } else if (status === 'SLOW') {
      // Đếm số lần SLOW liên tiếp
      const prev = slowConsecutiveCounts.get(id) ?? 0;
      const next = prev + 1;
      slowConsecutiveCounts.set(id, next);
      if (next >= 3 && next % 3 === 0) {
        // Phân tích AI và gửi cảnh báo sau mỗi 3 lượt SLOW liên tiếp.
        const aiDiagnosis = await analyzeIncidentWithAI({
          monitor: updated,
          check: checkData,
          recentChecks: [checkData, ...recentChecks],
        });
        if (aiDiagnosis) {
          diagnosis = { ...diagnosis, ...aiDiagnosis, evidence: diagnosis.evidence };
        } else {
          diagnosis = {
            ...diagnosis,
            source: 'ai-unavailable',
            confidenceNote: 'AI không trả về kết quả phân tích hợp lệ. Không thay thế bằng chẩn đoán theo quy tắc.',
          };
        }
        await updateCheckDiagnosis(check, diagnosis);
        await sendAlertEmail(updated, 'slow', checkedAt, { diagnosis, responseTimeMs, slowCount: next });
      }
      // Nếu trước đó đang DOWN, đóng sự cố và gửi email khôi phục
      if (previousStatus === 'DOWN') {
        await resolveOpenIncidentsFor(id, checkedAt);
        await sendAlertEmail(updated, 'recovered', checkedAt);
      }
    } else {
      // UP: reset bộ đếm SLOW
      slowConsecutiveCounts.set(id, 0);
      // Nếu trước đó đang DOWN, đóng sự cố và gửi email khôi phục
      if (previousStatus === 'DOWN') {
        await resolveOpenIncidentsFor(id, checkedAt);
        await sendAlertEmail(updated, 'recovered', checkedAt);
      }
    }
    return { monitor: updated, check };
  })();
  activeChecks.set(id, operation);
  try {
    return await operation;
  } finally {
    activeChecks.delete(id);
  }
}


async function retryOpenIncidentAlerts() {
  const openIncidents = storageMode === 'mongodb'
    ? (await Incident.find({ status: 'OPEN' }).select('monitorId')).map((incident) => incident.monitorId)
    : memory.incidents.filter((incident) => incident.status === 'OPEN').map((incident) => incident.monitorId);
  const monitorIds = [...new Set(openIncidents)];
  const activeMonitors = (await Promise.all(monitorIds.map(getMonitor)))
    .filter(isMonitorAlertEnabled);
  await Promise.allSettled(activeMonitors.map(async (monitor) => {
    try {
      await performCheck(monitor.id);
    } catch (error) {
      console.error(`[alert] Không thể thử lại cảnh báo sự cố đang mở cho website ${monitor.id}:`, error);
    }
  }));
}

function rangeStart(value) {
  const days = value === '30d' ? 30 : value === '7d' ? 7 : 1;
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

app.disable('x-powered-by');
app.use(express.json({ limit: '20kb' }));
const auth = createAuthRouter({
  isMongoConnected: () => storageMode === 'mongodb',
  onUserDeleted: releaseUserMonitors,
  getMailer: () => mailer,
  tokenService: createTokenServiceFromEnv(),
});
app.use('/api/auth', auth.router);

app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    storage: storageMode,
    email: Boolean(mailer),
    ai: isAiDiagnosisEnabled(),
  });
});

app.post('/api/agent/auth', async (req, res, next) => {
  try {
    const agentId = typeof req.body?.agent_id === 'string' ? req.body.agent_id.trim() : '';
    const credential = typeof req.body?.token === 'string' ? req.body.token : '';
    const agentType = req.body?.agent_type;
    if (!agentId || agentId.length > 128 || !['monitoring-agent', 'log-agent'].includes(agentType) ||
      !/^[a-f0-9]{64}$/i.test(credential)) {
      return res.status(401).json({ error: 'Thông tin xác thực Agent không hợp lệ.' });
    }
    const agent = await findAgentCredential(agentId, credential, agentType);
    if (!agent?.isActive) {
      return res.status(401).json({ error: 'Thông tin xác thực Agent không hợp lệ.' });
    }
    res.json({
      access_token: auth.issueAgentAccessToken(agent, agentType),
      expires_in: auth.tokenService.accessTokenSeconds,
      token_type: 'Bearer',
    });
  } catch (error) {
    next(error);
  }
});

const authenticateMonitoringAgent = auth.authenticateAgent('monitoring-agent', getAgent);
const authenticateLogAgent = auth.authenticateAgent('log-agent', getAgent);

async function receiveMonitoringMetrics(req, res, next) {
  try {
    const bodyAgentId = req.body?.agentId;
    if (bodyAgentId !== undefined && bodyAgentId !== req.agent.agentId && bodyAgentId !== req.agent.id) {
      return res.status(401).json({ error: 'Agent ID không khớp với access token.' });
    }
    let metrics;
    try {
      metrics = validateAgentMetrics(req.body?.metrics);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    const receivedAt = new Date();
    if (Math.abs(receivedAt.getTime() - metrics.sampledAt.getTime()) > 5 * 60 * 1000) {
      return res.status(400).json({ error: 'Thời điểm metrics lệch quá 5 phút so với máy chủ.' });
    }

    await saveAgentMetric(req.agent.id, metrics);
    await updateAgentLastSeen(req.agent.id, receivedAt);
    res.status(202).json({ receivedAt: receivedAt.toISOString() });
  } catch (error) {
    next(error);
  }
}

app.post('/api/agent/metrics', authenticateMonitoringAgent, receiveMonitoringMetrics);
app.post('/api/monitoring/heartbeat', authenticateMonitoringAgent, receiveMonitoringMetrics);

app.post('/api/logs/ingest', authenticateLogAgent, async (req, res, next) => {
  try {
    if (req.agent.logMonitoringEnabled !== true) {
      return res.status(423).json({ error: 'Theo dõi Log đang tắt cho Agent này.' });
    }
    const events = Array.isArray(req.body?.events)
      ? req.body.events
      : req.body?.event ? [req.body.event] : [];
    if (!events.length || events.length > 100) {
      return res.status(400).json({ error: 'Yêu cầu cần có từ 1 đến 100 log events.' });
    }
    for (const event of events) {
      if (event.agent_id !== undefined &&
        event.agent_id !== req.agent.agentId && event.agent_id !== req.agent.id) {
        return res.status(400).json({ error: 'Agent ID trong Log không khớp với access token.' });
      }
      await saveTcpLog(req.agent, { ...event, agent_id: req.agent.agentId });
    }
    res.status(202).json({ accepted: events.length });
  } catch (error) {
    next(error);
  }
});

app.use('/api', auth.authenticate);

app.get('/api/agents', auth.requireAdmin, async (_req, res, next) => {
  try {
    const [agents, monitors] = await Promise.all([listAgents(), listMonitors()]);
    const monitorById = new Map(monitors.map((monitor) => [monitor.id, monitor]));
    res.json(agents.map((agent) => ({
      ...agent,
      logMonitoringEnabled: agent.logMonitoringEnabled === true,
      status: getAgentStatus(agent),
      monitor: agent.monitorId ? monitorById.get(agent.monitorId) ?? null : null,
    })));
  } catch (error) {
    next(error);
  }
});

app.patch('/api/agents/:id', auth.requireAdmin, async (req, res, next) => {
  try {
    let changes;
    try {
      changes = validateAgentUpdate(req.body);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }

    const agent = await getAgent(req.params.id);
    if (!agent) return res.status(404).json({ error: 'Không tìm thấy Agent.' });
    if (await agentIdInUse(changes.agentId, agent.id)) {
      return res.status(409).json({ error: 'Agent ID này đã được sử dụng.' });
    }

    if (agent.agentId !== changes.agentId) {
      await migrateAgentIdentityData(agent.agentId, changes.agentId);
    }

    let updatedAgent;
    try {
      updatedAgent = await updateAgent(agent.id, changes);
    } catch (error) {
      if (error?.code === 11000) {
        return res.status(409).json({ error: 'Agent ID này đã được sử dụng.' });
      }
      throw error;
    }
    if (!updatedAgent) return res.status(404).json({ error: 'Không tìm thấy Agent.' });
    res.json({
      ...updatedAgent,
      logMonitoringEnabled: updatedAgent.logMonitoringEnabled === true,
      status: getAgentStatus(updatedAgent),
    });
  } catch (error) {
    next(error);
  }
});

app.patch('/api/agents/:id/log-monitoring', auth.requireAdmin, async (req, res, next) => {
  try {
    if (typeof req.body?.enabled !== 'boolean') {
      return res.status(400).json({ error: 'Trạng thái theo dõi Log không hợp lệ.' });
    }
    const agent = await getAgent(req.params.id);
    if (!agent) return res.status(404).json({ error: 'Không tìm thấy Agent.' });

    if (storageMode === 'mongodb') {
      await MonitoringAgent.updateOne(
        { _id: agent.id },
        { $set: { logMonitoringEnabled: req.body.enabled } },
      );
    } else {
      const currentAgent = memory.agents.find((item) => item.id === agent.id);
      if (!currentAgent) return res.status(404).json({ error: 'Không tìm thấy Agent.' });
      currentAgent.logMonitoringEnabled = req.body.enabled;
    }
    const updatedAgent = await getAgent(agent.id);
    if (!updatedAgent) return res.status(404).json({ error: 'Không tìm thấy Agent.' });
    res.json({
      ...updatedAgent,
      logMonitoringEnabled: updatedAgent.logMonitoringEnabled === true,
      status: getAgentStatus(updatedAgent),
    });
  } catch (error) {
    next(error);
  }
});

app.post('/api/agents', auth.requireAdmin, async (req, res, next) => {
  try {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const agentId = typeof req.body?.agentId === 'string' ? req.body.agentId.trim() : '';
    const intervalSeconds = req.body?.intervalSeconds === undefined ? 30 : req.body.intervalSeconds;
    const monitorId = req.body?.monitorId || '';
    if (!name || name.length > 80 || !agentId || agentId.length > 128 ||
      !/^[a-zA-Z0-9._-]+$/.test(agentId) ||
      !Number.isInteger(intervalSeconds) || intervalSeconds < 15 || intervalSeconds > 300 ||
      (monitorId && typeof monitorId !== 'string')) {
      return res.status(400).json({ error: 'Agent ID, tên, chu kỳ hoặc website liên kết không hợp lệ.' });
    }
    if (monitorId && !await getMonitor(monitorId)) {
      return res.status(400).json({ error: 'Không tìm thấy website cần liên kết với Agent.' });
    }

    const monitoringToken = createAgentToken();
    const logToken = createAgentToken();
    const agent = await createAgent({
      name,
      agentId,
      monitorId,
      intervalSeconds,
      tokenHash: hashAgentToken(monitoringToken),
      logTokenHash: hashAgentToken(logToken),
      logMonitoringEnabled: false,
    });
    res.status(201).json({
      ...agent,
      status: 'OFFLINE',
      credentials: {
        monitoring_token: monitoringToken,
        log_token: logToken,
      },
    });
  } catch (error) {
    next(error);
  }
});

app.post('/api/agents/:id/credentials/rotate', auth.requireAdmin, async (req, res, next) => {
  try {
    const agent = await getAgent(req.params.id);
    if (!agent) return res.status(404).json({ error: 'Không tìm thấy Agent.' });

    const monitoringToken = createAgentToken();
    const logToken = createAgentToken();
    const credentialUpdate = {
      tokenHash: hashAgentToken(monitoringToken),
      logTokenHash: hashAgentToken(logToken),
    };
    if (storageMode === 'mongodb') {
      await MonitoringAgent.updateOne(
        { _id: agent.id },
        { $set: credentialUpdate, $inc: { authVersion: 1 } },
      );
    } else {
      Object.assign(memory.agents.find((item) => item.id === agent.id), credentialUpdate);
      const currentAgent = memory.agents.find((item) => item.id === agent.id);
      currentAgent.authVersion = (currentAgent.authVersion ?? 0) + 1;
    }
    res.json({
      agentId: agent.agentId,
      credentials: { monitoring_token: monitoringToken, log_token: logToken },
    });
  } catch (error) {
    next(error);
  }
});

app.delete('/api/agents/:id', auth.requireAdmin, async (req, res, next) => {
  try {
    if (!await removeAgent(req.params.id)) return res.status(404).json({ error: 'Không tìm thấy Agent.' });
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

app.get('/api/agents/:id/metrics', auth.requireAdmin, async (req, res, next) => {
  try {
    const agent = await getAgent(req.params.id);
    if (!agent) return res.status(404).json({ error: 'Không tìm thấy Agent.' });
    res.json({
      agent: {
        ...agent,
        logMonitoringEnabled: agent.logMonitoringEnabled === true,
        status: getAgentStatus(agent),
      },
      samples: await agentMetricsFor(agent.id, rangeStart(req.query.range)),
    });
  } catch (error) {
    next(error);
  }
});

app.get('/api/logs', auth.requireAdmin, async (req, res, next) => {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(500, Math.max(1, Number.parseInt(req.query.limit, 10) || 50));
    const filter = {};
    if (req.query.agentId) filter.agentId = String(req.query.agentId);
    else if (Object.prototype.hasOwnProperty.call(req.query, 'agentIds')) {
      const agentIds = String(req.query.agentIds || '').split(',').filter(Boolean);
      if (agentIds.length > 500) return res.status(400).json({ error: 'Chỉ được lọc tối đa 500 Agent.' });
      filter.agentId = { $in: agentIds };
    }
    if (req.query.level && ['DEBUG', 'INFO', 'WARNING', 'ERROR', 'CRITICAL'].includes(String(req.query.level).toUpperCase())) {
      filter.level = String(req.query.level).toUpperCase();
    }
    if (req.query.source && ['system', 'application'].includes(String(req.query.source).toLowerCase())) {
      filter.source = String(req.query.source).toLowerCase();
    }
    if (req.query.search) filter.message = { $regex: String(req.query.search).slice(0, 256), $options: 'i' };
    if (req.query.from || req.query.to) {
      filter.timestamp = {};
      if (req.query.from && Number.isFinite(new Date(req.query.from).getTime())) {
        filter.timestamp.$gte = new Date(req.query.from);
      }
      if (req.query.to && Number.isFinite(new Date(req.query.to).getTime())) {
        filter.timestamp.$lte = new Date(req.query.to);
      }
    }

    let records;
    let total;
    if (storageMode === 'mongodb') {
      total = await LogEvent.countDocuments(filter);
      records = await LogEvent.find(filter).sort(logReceivedAtSort).skip((page - 1) * limit).limit(limit).lean();
      records = records.map((record) => ({
        ...serialize(record),
        id: String(record._id),
        eventId: record.eventId,
      }));
    } else {
      const levels = filter.level ? [filter.level] : null;
      const agentId = typeof filter.agentId === 'string' ? filter.agentId : null;
      const agentIds = Array.isArray(filter.agentId?.$in) ? filter.agentId.$in : null;
      const from = filter.timestamp?.$gte?.getTime();
      const to = filter.timestamp?.$lte?.getTime();
      records = memory.logs.filter((record) =>
        (!agentId || record.agentId === agentId) &&
        (!agentIds || agentIds.includes(record.agentId)) &&
        (!levels || levels.includes(record.level)) &&
        (!filter.source || record.source === filter.source) &&
        (!Number.isFinite(from) || new Date(record.timestamp).getTime() >= from) &&
        (!Number.isFinite(to) || new Date(record.timestamp).getTime() <= to) &&
        (!filter.message || record.message.toLowerCase().includes(String(req.query.search).toLowerCase())))
        .sort(compareLogsByReceivedAtDescending);
      total = records.length;
      records = records.slice((page - 1) * limit, page * limit);
    }
    res.json({ page, limit, total, items: records });
  } catch (error) {
    next(error);
  }
});

app.get('/api/logs/:id', auth.requireAdmin, async (req, res, next) => {
  try {
    let record;
    if (storageMode === 'mongodb') {
      record = await LogEvent.findOne({
        $or: [{ eventId: req.params.id }, ...(mongoose.isValidObjectId(req.params.id) ? [{ _id: req.params.id }] : [])],
      }).lean();
      if (record) record = { ...serialize(record), id: String(record._id), eventId: record.eventId };
    } else {
      record = memory.logs.find((item) => item.id === req.params.id || item.eventId === req.params.id) ?? null;
    }
    if (!record) return res.status(404).json({ error: 'Không tìm thấy log.' });
    res.json(record);
  } catch (error) {
    next(error);
  }
});

app.get('/api/dashboard/summary', auth.requireAdmin, async (_req, res, next) => {
  try {
    const [agents, monitors, logs, incidents] = await Promise.all([
      listAgents(),
      listMonitors(),
      storageMode === 'mongodb'
        ? LogEvent.find().sort({ timestamp: -1 }).limit(10000).lean()
        : memory.logs.slice(-10000),
      storageMode === 'mongodb'
        ? Incident.find().lean()
        : memory.incidents,
    ]);
    const counts = { INFO: 0, WARNING: 0, ERROR: 0, CRITICAL: 0 };
    for (const log of logs) if (counts[log.level] !== undefined) counts[log.level]++;
    res.json({
      totalAgents: agents.length,
      onlineAgents: agents.filter((agent) => getAgentStatus(agent) === 'ONLINE').length,
      offlineAgents: agents.filter((agent) => getAgentStatus(agent) === 'OFFLINE').length,
      totalLogs: storageMode === 'mongodb' ? await LogEvent.countDocuments() : memory.logs.length,
      ...counts,
      activeIncidents: incidents.filter((incident) => incident.status === 'OPEN').length,
      totalMonitors: monitors.length,
    });
  } catch (error) {
    next(error);
  }
});


app.post('/api/diagnosis/translate', async (req, res, next) => {
  try {
    if (!isAiDiagnosisEnabled()) {
      return res.status(503).json({ error: 'Dịch AI chưa được cấu hình.' });
    }

    const body = req.body;
    const fields = ['evidence', 'possibleCauses', 'recommendedActions'];
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
      typeof body.confidenceNote !== 'string' || body.confidenceNote.length > 1000 ||
      fields.some((field) => !Array.isArray(body[field]) ||
        body[field].length > (field === 'evidence' ? 6 : field === 'possibleCauses' ? 5 : 6) ||
        body[field].some((item) => typeof item !== 'string' || item.length > 1000))) {
      return res.status(400).json({ error: 'Nội dung phân tích cần dịch không hợp lệ.' });
    }

    const totalLength = body.confidenceNote.length +
      fields.reduce((total, field) => total + body[field].reduce((length, item) => length + item.length, 0), 0);
    if (totalLength > 5000) {
      return res.status(400).json({ error: 'Nội dung phân tích cần dịch quá dài.' });
    }

    res.json(await translateDiagnosisToEnglish(body));
  } catch (error) {
    next(error);
  }
});

app.get('/api/monitors', async (req, res, next) => {
  try {
    const monitors = await listMonitors();
    res.json(visibleMonitors(req.user, monitors));
  } catch (error) {
    next(error);
  }
});

app.post('/api/monitors', auth.requireAdmin, async (req, res, next) => {
  try {
    const data = validateMonitorInput(req.body);
    if (data.ownerId && !await auth.isAssignableOwner(data.ownerId)) {
      return res.status(400).json({ error: 'Chỉ có thể gán website cho tài khoản User đang hoạt động.' });
    }
    await validateMonitorUrl(data.url);
    const monitor = await createMonitor(data);
    res.status(201).json(monitor);
    void performCheck(monitor.id).catch((error) => console.error('[monitor] Kiểm tra lần đầu thất bại:', error));
  } catch (error) {
    if (error.message?.includes('URL') || error.message?.includes('địa chỉ') || error.message?.includes('Tên miền')) {
      return res.status(400).json({ error: error.message });
    }
    next(error);
  }
});

app.patch('/api/monitors/:id', auth.requireAdmin, async (req, res, next) => {
  try {
    const current = await getMonitor(req.params.id);
    if (!current) return res.status(404).json({ error: 'Không tìm thấy website.' });
    const changes = validateMonitorInput(req.body, current);
    if (changes.ownerId && !await auth.isAssignableOwner(changes.ownerId)) {
      return res.status(400).json({ error: 'Chỉ có thể gán website cho tài khoản User đang hoạt động.' });
    }
    if (changes.url !== current.url) await validateMonitorUrl(changes.url);
    const monitor = await updateMonitor(req.params.id, changes);
    if (changes.name !== current.name) await renameIncidentMonitor(monitor.id, changes.name);
    res.json(monitor);
    if (changes.ownerId && changes.ownerId !== current.ownerId && current.status === 'DOWN') {
      void (async () => {
        const incident = await openIncidentFor(monitor.id);
        if (!incident) return;
        const recipients = await auth.notificationRecipients(changes.ownerId, {
          includeAdmins: false,
          includeDefault: false,
        });
        if (recipients.length) {
          await sendAlertEmail(monitor, 'down', current.lastCheckedAt ?? new Date(), {
            diagnosis: incident.diagnosis,
            recipientsOverride: recipients,
          });
        }
      })().catch((error) => console.error(`[alert] Không thể gửi thông báo cho User mới được gán vào "${monitor.name}":`, error));
    }
    if (monitor.enabled && (!current.enabled || changes.url !== current.url)) {
      void performCheck(monitor.id).catch((error) => console.error('[monitor] Kiểm tra website thất bại:', error));
    }
  } catch (error) {
    if (error.message?.includes('URL') || error.message?.includes('địa chỉ') || error.message?.includes('Tên miền')) {
      return res.status(400).json({ error: error.message });
    }
    next(error);
  }
});

app.delete('/api/monitors/:id', auth.requireAdmin, async (req, res, next) => {
  try {
    if (!await deleteMonitor(req.params.id)) return res.status(404).json({ error: 'Không tìm thấy website.' });
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

app.post('/api/monitors/:id/check', auth.requireAdmin, async (req, res, next) => {
  try {
    res.json(await performCheck(req.params.id));
  } catch (error) {
    next(error);
  }
});

app.get('/api/monitors/:id/checks', async (req, res, next) => {
  try {
    const monitor = await getMonitor(req.params.id);
    if (!canViewMonitor(req.user, monitor)) {
      return res.status(404).json({ error: 'Không tìm thấy website.' });
    }
    res.json(await checksFor({ monitorId: req.params.id, since: rangeStart(req.query.range), limit: 1000 }));
  } catch (error) {
    next(error);
  }
});

app.get('/api/incidents', async (req, res, next) => {
  try {
    const monitorId = req.query.monitorId || undefined;
    if (monitorId && !isAdmin(req.user)) {
      const monitor = await getMonitor(monitorId);
      if (!canViewMonitor(req.user, monitor)) {
        return res.status(404).json({ error: 'Không tìm thấy website.' });
      }
    }
    const monitorIds = isAdmin(req.user)
      ? undefined
      : (await listMonitors()).filter((monitor) => monitor.ownerId === req.user.id).map((monitor) => monitor.id);
    res.json(await incidentsFor({ monitorId, monitorIds, since: rangeStart(req.query.range) }));
  } catch (error) {
    next(error);
  }
});

app.get('/api/reports', async (req, res, next) => {
  try {
    const since = rangeStart(req.query.range);
    const monitorId = req.query.monitorId || undefined;
    const userMonitors = visibleMonitors(req.user, await listMonitors());
    if (monitorId && !userMonitors.some((monitor) => monitor.id === monitorId)) {
      return res.status(404).json({ error: 'Không tìm thấy website.' });
    }
    const monitorIds = isAdmin(req.user) ? undefined : userMonitors.map((monitor) => monitor.id);
    const [monitors, checks, incidents] = await Promise.all([
      Promise.resolve(userMonitors),
      checksFor({ monitorId, monitorIds, since, limit: null }),
      incidentsFor({ monitorId, monitorIds, since, limit: 1000 }),
    ]);
    const selectedMonitors = monitors.filter((monitor) => !monitorId || monitor.id === monitorId);
    const buckets = new Map();
    const bucketSize = req.query.range === '30d' || req.query.range === '7d' ? 60 * 60 * 1000 : 15 * 60 * 1000;
    for (const check of [...checks].reverse()) {
      const date = new Date(check.checkedAt);
      const key = new Date(Math.floor(date.getTime() / bucketSize) * bucketSize).toISOString();
      const bucket = buckets.get(key) ?? { timestamp: key, total: 0, responseTotal: 0, responseCount: 0 };
      bucket.total += 1;
      if (check.responseTimeMs !== null && check.responseTimeMs !== undefined && check.status !== 'DOWN') {
        bucket.responseTotal += check.responseTimeMs;
        bucket.responseCount += 1;
      }
      buckets.set(key, bucket);
    }
    const responseTimes = checks
      .filter((check) => check.status !== 'DOWN' && check.responseTimeMs !== null)
      .map((check) => check.responseTimeMs);
    const total = checks.length;
    const up = checks.filter((check) => check.status !== 'DOWN').length;

    res.json({
      summary: {
        totalMonitors: selectedMonitors.filter((monitor) => monitor.enabled).length,
        up: selectedMonitors.filter((monitor) => monitor.enabled && monitor.status === 'UP').length,
        slow: selectedMonitors.filter((monitor) => monitor.enabled && monitor.status === 'SLOW').length,
        down: selectedMonitors.filter((monitor) => monitor.enabled && monitor.status === 'DOWN').length,
        uptimePercent: total ? (up / total) * 100 : null,
        averageResponseTimeMs: responseTimes.length
          ? responseTimes.reduce((sum, value) => sum + value, 0) / responseTimes.length
          : null,
        totalChecks: total,
        incidentCount: incidents.length,
        meanRecoveryTimeMs: (() => {
          const recovered = incidents.filter((incident) => incident.durationMs !== null);
          return recovered.length
            ? recovered.reduce((sum, incident) => sum + incident.durationMs, 0) / recovered.length
            : null;
        })(),
      },
      series: [...buckets.values()].map((bucket) => ({
        timestamp: bucket.timestamp,
        averageResponseTimeMs: bucket.responseCount ? bucket.responseTotal / bucket.responseCount : null,
      })),
      monitors: await Promise.all(selectedMonitors.map(async (monitor) => {
        const monitorChecks = checks.filter((check) => check.monitorId === monitor.id);
        const available = monitorChecks.filter((check) => check.status !== 'DOWN');
        const latencies = available.filter((check) => check.responseTimeMs !== null).map((check) => check.responseTimeMs);
        const monitorIncidents = incidents.filter((incident) => incident.monitorId === monitor.id);
        return {
          ...monitor,
          uptimePercent: monitorChecks.length ? (available.length / monitorChecks.length) * 100 : null,
          averageResponseTimeMs: latencies.length
            ? latencies.reduce((sum, value) => sum + value, 0) / latencies.length
            : null,
          checks: monitorChecks.length,
          incidents: monitorIncidents.length,
        };
      })),
    });
  } catch (error) {
    next(error);
  }
});

const distDir = path.join(rootDir, 'dist');
app.use(express.static(distDir));
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  res.sendFile(path.join(distDir, 'index.html'), (error) => {
    if (error) next(error);
  });
});

app.use((error, _req, res, _next) => {
  console.error('[api] Lỗi xử lý yêu cầu:', error);
  if (res.headersSent) return;
  res.status(error.status || (error.name === 'ValidationError' ? 400 : 500)).json({
    error: error.status && error.status < 500 ? error.message : 'Có lỗi máy chủ. Kiểm tra nhật ký backend để biết chi tiết.',
  });
});

async function runScheduledChecks() {
  const due = (await listMonitors()).filter((monitor) =>
    monitor.enabled &&
    (!monitor.lastCheckedAt || Date.now() - new Date(monitor.lastCheckedAt).getTime() >= monitor.intervalSeconds * 1000));
  await Promise.allSettled(due.map((monitor) =>
    performCheck(monitor.id).catch((error) => console.error(`[monitor] Kiểm tra "${monitor.name}" thất bại:`, error))));
}

async function start() {
  if (process.env.MONGODB_URI) {
    try {
      await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
      storageMode = 'mongodb';
      console.info('[storage] Đã kết nối MongoDB.');
    } catch (error) {
      console.error('[storage] Không thể kết nối MongoDB; đang chạy chế độ RAM, dữ liệu sẽ mất khi khởi động lại:', error.message);
    }
  } else {
    console.warn('[storage] Chưa cấu hình MONGODB_URI; đang chạy chế độ RAM, dữ liệu sẽ mất khi khởi động lại.');
  }

  if (storageMode === 'mongodb') await auth.bootstrapAdmin();

  if (process.env.SMTP_HOST) {
    mailer = nodemailer.createTransport(buildSmtpTransportOptions(process.env));
  } else {
    console.warn('[alert] Chưa cấu hình SMTP_HOST; email cảnh báo đang tắt.');
  }

  app.listen(port, '0.0.0.0', () => console.info(`[server] API sẵn sàng tại http://localhost:${port}`));
  startLogReceiver({
    port: Number(process.env.TCP_LOG_PORT || 5001),
    host: process.env.TCP_LOG_HOST || '0.0.0.0',
    authenticateAgent: findTcpAgent,
    saveLog: saveTcpLog,
    heartbeat: async (agentId) => {
      const agent = storageMode === 'mongodb'
        ? await MonitoringAgent.findById(agentId)
        : memory.agents.find((item) => item.id === agentId);
      if (!agent) return false;
      const heartbeatAt = new Date();
      await updateAgentLastSeen(agentId, heartbeatAt);
      return agent.logMonitoringEnabled === true;
    },
  });
  void retryOpenIncidentAlerts().catch((error) => console.error('[alert] Không thể thử lại các cảnh báo đang mở:', error));
  cron.schedule('* * * * *', () => {
    void runScheduledChecks().catch((error) => console.error('[monitor] Lịch kiểm tra thất bại:', error));
  });
  void runScheduledChecks().catch((error) => console.error('[monitor] Kiểm tra khởi động thất bại:', error));
}

start().catch(async (error) => {
  console.error('[server] Không thể khởi động máy chủ:', error);
  await mongoose.disconnect();
  process.exitCode = 1;
});
