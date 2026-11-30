import type {
  AgentMetricsResponse,
  CreateAgentInput,
  CreatedMonitoringAgent,
  MonitoringAgentSummary,
  UpdateAgentInput,
} from '../types/monitor';
import { request } from './client';

export const agentsApi = {
  createAgent: (data: CreateAgentInput) =>
    request<CreatedMonitoringAgent>('/api/agents', { method: 'POST', body: JSON.stringify(data) }),
  updateAgent: (id: string, data: UpdateAgentInput) =>
    request<MonitoringAgentSummary>(`/api/agents/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  setAgentLogMonitoring: (id: string, enabled: boolean) =>
    request<MonitoringAgentSummary>(`/api/agents/${encodeURIComponent(id)}/log-monitoring`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled }),
    }),
  agentMetrics: (id: string, range = '1d') =>
    request<AgentMetricsResponse>(`/api/agents/${encodeURIComponent(id)}/metrics?range=${encodeURIComponent(range)}`),
};
