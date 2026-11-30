export type MonitorStatus = 'UP' | 'DOWN' | 'SLOW' | 'UNKNOWN';
export type UserRole = 'admin' | 'user';

export interface Account {
  id: string;
  username: string;
  email: string;
  role: UserRole;
  isActive: boolean;
  createdAt: string;
}

export interface Monitor {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  intervalSeconds: number;
  slowThresholdMs: number;
  ownerId: string;
  status: MonitorStatus;
  lastCheckedAt: string | null;
  lastResponseTimeMs: number | null;
  lastHttpStatus: number | null;
  lastError: string;
  createdAt: string;
}

export interface HealthCheck {
  id: string;
  monitorId: string;
  status: Exclude<MonitorStatus, 'UNKNOWN'>;
  responseTimeMs: number | null;
  httpStatus: number | null;
  error: string;
  diagnosis?: Diagnosis | null;
  checkedAt: string;
}

export interface Diagnosis {
  signal: Exclude<MonitorStatus, 'UNKNOWN'>;
  evidence: string[];
  possibleCauses: string[];
  recommendedActions: string[];
  confidenceNote: string;
  source?: 'ai' | 'ai-pending' | 'ai-unavailable' | 'rules';
}

export interface Incident {
  id: string;
  monitorId: string;
  monitorName: string;
  monitorUrl: string;
  startedAt: string;
  resolvedAt: string | null;
  status: 'OPEN' | 'RESOLVED';
  durationMs: number | null;
  diagnosis?: Diagnosis | null;
}

export interface ReportMonitor extends Monitor {
  uptimePercent: number | null;
  averageResponseTimeMs: number | null;
  checks: number;
  incidents: number;
}

export interface Report {
  summary: {
    totalMonitors: number;
    up: number;
    slow: number;
    down: number;
    uptimePercent: number | null;
    averageResponseTimeMs: number | null;
    totalChecks: number;
    incidentCount: number;
    meanRecoveryTimeMs: number | null;
  };
  series: { timestamp: string; averageResponseTimeMs: number | null }[];
  monitors: ReportMonitor[];
}

export interface ApiHealth {
  status: string;
  storage: 'mongodb' | 'memory';
  email: boolean;
  ai: boolean;
}

export type LogLevel = 'DEBUG' | 'INFO' | 'WARNING' | 'ERROR' | 'CRITICAL';
export type LogSource = 'system' | 'application';

export interface MonitoringAgentSummary {
  id: string;
  agentId: string;
  name: string;
  intervalSeconds: number;
  hostname: string;
  lastSeenAt: string | null;
  status: 'ONLINE' | 'OFFLINE';
  logMonitoringEnabled: boolean;
}

export interface UpdateAgentInput {
  name: string;
  agentId: string;
  intervalSeconds: number;
}

export interface CreateAgentInput {
  name: string;
  agentId: string;
  intervalSeconds: number;
}

export interface CreatedMonitoringAgent {
  id: string;
  agentId: string;
  name: string;
  status: 'ONLINE' | 'OFFLINE';
  credentials: {
    monitoring_token: string;
  };
}

export interface AgentMetrics {
  sampledAt: string;
  memory: { usedBytes: number; totalBytes: number; usagePercent: number };
  cpu: { usagePercent: number };
  disks: { mount: string; usedBytes: number; totalBytes: number; usagePercent: number }[];
}

export interface AgentMetricsSample {
  sampledAt: string;
  metrics: AgentMetrics;
}

export interface AgentMetricsResponse {
  agent: MonitoringAgentSummary;
  samples: AgentMetricsSample[];
}

export interface LogEvent {
  id: string;
  eventId: string;
  agentId: string;
  hostname: string;
  timestamp: string;
  receivedAt: string;
  source: LogSource;
  level: LogLevel;
  service: string;
  message: string;
}

export interface LogPage {
  page: number;
  limit: number;
  total: number;
  items: LogEvent[];
}

export type MonitorInput = Pick<
  Monitor,
  'name' | 'url' | 'enabled' | 'intervalSeconds' | 'slowThresholdMs' | 'ownerId'
>;
