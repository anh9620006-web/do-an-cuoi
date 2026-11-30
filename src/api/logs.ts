import type { LogLevel, LogPage, LogSource, MonitoringAgentSummary } from '../types/monitor';
import { request } from './client';

export interface LogFilters {
  page: number;
  limit: number;
  agentId?: string;
  agentIds?: string[];
  level?: LogLevel | '';
  source?: LogSource | '';
  from?: string;
  to?: string;
}

export const logsApi = {
  agents: () => request<MonitoringAgentSummary[]>('/api/agents'),
  logs: (filters: LogFilters) => {
    const query = new URLSearchParams({
      page: String(filters.page),
      limit: String(filters.limit),
    });
    if (filters.agentId) query.set('agentId', filters.agentId);
    if (filters.agentIds) query.set('agentIds', filters.agentIds.join(','));
    if (filters.level) query.set('level', filters.level);
    if (filters.source) query.set('source', filters.source);
    if (filters.from) query.set('from', filters.from);
    if (filters.to) query.set('to', filters.to);
    return request<LogPage>(`/api/logs?${query.toString()}`);
  },
};
