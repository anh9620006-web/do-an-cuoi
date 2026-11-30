import { useEffect, useState, type FormEvent } from 'react';
import { ChevronLeft, ChevronRight, Cpu, Filter, HardDrive, MemoryStick, Pencil, RotateCcw, Server, X } from 'lucide-react';
import { api } from '../api';
import { LoadingRow, PanelHeading } from '../components/dashboard-widgets';
import type {
  AgentMetricsResponse,
  LogEvent,
  LogLevel,
  LogSource,
  MonitoringAgentSummary,
  UpdateAgentInput,
} from '../types/monitor';
import { formatDate } from '../utils/format';
import { useLanguage } from '../i18n';
import { tw } from './tailwind';

const pageSize = 50;
const levels: LogLevel[] = ['DEBUG', 'INFO', 'WARNING', 'ERROR', 'CRITICAL'];
const sources: LogSource[] = ['system', 'application'];
const levelStyles: Record<LogLevel, string> = {
  DEBUG: 'log-level log-level-debug',
  INFO: 'log-level log-level-info',
  WARNING: 'log-level log-level-warning',
  ERROR: 'log-level log-level-error',
  CRITICAL: 'log-level log-level-critical',
};

interface FilterDraft {
  agentId: string;
  level: LogLevel | '';
  source: LogSource | '';
  from: string;
  to: string;
}

interface AgentEditDraft {
  name: string;
  agentId: string;
  intervalSeconds: string;
}

const emptyFilters: FilterDraft = {
  agentId: '',
  level: '',
  source: '',
  from: '',
  to: '',
};

export default function LogsPage() {
  const { t, language } = useLanguage();
  const [agents, setAgents] = useState<MonitoringAgentSummary[]>([]);
  const [selectedAgentId, setSelectedAgentId] = useState('');
  const [agentSelectionOpen, setAgentSelectionOpen] = useState(false);
  const [agentMetrics, setAgentMetrics] = useState<AgentMetricsResponse | null>(null);
  const [agentMetricsLoading, setAgentMetricsLoading] = useState(false);
  const [agentMetricsError, setAgentMetricsError] = useState('');
  const [agentLogMonitoringError, setAgentLogMonitoringError] = useState('');
  const [updatingAgentLogMonitoring, setUpdatingAgentLogMonitoring] = useState(false);
  const [editingAgent, setEditingAgent] = useState<MonitoringAgentSummary | null>(null);
  const [agentEditDraft, setAgentEditDraft] = useState<AgentEditDraft>({ name: '', agentId: '', intervalSeconds: '30' });
  const [agentEditError, setAgentEditError] = useState('');
  const [savingAgentEdit, setSavingAgentEdit] = useState(false);
  const [draft, setDraft] = useState<FilterDraft>(emptyFilters);
  const [filters, setFilters] = useState<FilterDraft>(emptyFilters);
  const [items, setItems] = useState<LogEvent[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [logsError, setLogsError] = useState('');
  const [agentsError, setAgentsError] = useState('');
  const [filterError, setFilterError] = useState('');

  useEffect(() => {
    let active = true;
    api.agents()
      .then((result) => {
        if (!active) return;
        setAgents(result);
        setAgentsError('');
        setSelectedAgentId((current) => (
          result.find((agent) => agent.id === current && agent.logMonitoringEnabled)?.id
          ?? result.find((agent) => agent.logMonitoringEnabled)?.id
          ?? ''
        ));
      })
      .catch(() => { if (active) setAgentsError(t('Không thể tải danh sách Agent.')); });
    return () => { active = false; };
  }, [reloadKey, t]);

  useEffect(() => {
    if (!selectedAgentId) {
      setAgentMetrics(null);
      setAgentMetricsError('');
      return;
    }
    let active = true;
    setAgentMetricsLoading(true);
    setAgentMetricsError('');
    api.agentMetrics(selectedAgentId)
      .then((result) => { if (active) setAgentMetrics(result); })
      .catch((error: unknown) => {
        if (active) setAgentMetricsError(error instanceof Error ? error.message : t('Không thể tải chỉ số Agent.'));
      })
      .finally(() => { if (active) setAgentMetricsLoading(false); });
    return () => { active = false; };
  }, [selectedAgentId, reloadKey, t]);

  useEffect(() => {
    const timer = window.setInterval(() => setReloadKey((value) => value + 1), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLogsError('');
    api.logs({
      page,
      limit: pageSize,
      agentId: filters.agentId || undefined,
      agentIds: filters.agentId ? undefined : agents.filter((agent) => agent.logMonitoringEnabled).map((agent) => agent.agentId),
      level: filters.level || undefined,
      source: filters.source || undefined,
      from: filters.from || undefined,
      to: filters.to || undefined,
    })
      .then((result) => {
        if (!active) return;
        setItems(result.items);
        setTotal(result.total);
      })
      .catch((error: unknown) => {
        if (active) setLogsError(error instanceof Error ? error.message : t('Không thể tải Log.'));
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [agents, filters, page, reloadKey, t]);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const agentNames = new Map(agents.map((agent) => [agent.agentId, agent.name]));
  const monitoredAgents = agents.filter((agent) => agent.logMonitoringEnabled);
  const selectedAgent = monitoredAgents.find((agent) => agent.id === selectedAgentId);
  const latestMetrics = agentMetrics?.samples[0]?.metrics;

  async function toggleAgentLogMonitoring(agent: MonitoringAgentSummary, enabled: boolean) {
    setUpdatingAgentLogMonitoring(true);
    setAgentLogMonitoringError('');
    try {
      const updatedAgent = await api.setAgentLogMonitoring(agent.id, enabled);
      setAgents((current) => current.map((item) => item.id === updatedAgent.id ? updatedAgent : item));
      if (enabled && !selectedAgentId) setSelectedAgentId(agent.id);
      if (!enabled && selectedAgentId === agent.id) {
        setSelectedAgentId(agents.find((item) => item.id !== agent.id && item.logMonitoringEnabled)?.id ?? '');
      }
      if (!enabled && filters.agentId === agent.agentId) {
        setDraft((current) => ({ ...current, agentId: '' }));
        setFilters((current) => ({ ...current, agentId: '' }));
        setPage(1);
      }
      setReloadKey((value) => value + 1);
    } catch (error) {
      setAgentLogMonitoringError(error instanceof Error ? error.message : t('Không thể cập nhật chọn máy giám sát Log.'));
    } finally {
      setUpdatingAgentLogMonitoring(false);
    }
  }

  function openAgentEditor(agent: MonitoringAgentSummary) {
    setAgentEditDraft({
      name: agent.name,
      agentId: agent.agentId,
      intervalSeconds: String(agent.intervalSeconds),
    });
    setAgentEditError('');
    setAgentSelectionOpen(false);
    setEditingAgent(agent);
  }

  async function saveAgentEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingAgent) return;
    setSavingAgentEdit(true);
    setAgentEditError('');
    const changes: UpdateAgentInput = {
      name: agentEditDraft.name.trim(),
      agentId: agentEditDraft.agentId.trim(),
      intervalSeconds: Number(agentEditDraft.intervalSeconds),
    };
    try {
      const updatedAgent = await api.updateAgent(editingAgent.id, changes);
      setAgents((current) => current.map((item) => item.id === updatedAgent.id ? updatedAgent : item));
      if (editingAgent.agentId !== updatedAgent.agentId) {
        setDraft((current) => current.agentId === editingAgent.agentId
          ? { ...current, agentId: updatedAgent.agentId }
          : current);
        setFilters((current) => current.agentId === editingAgent.agentId
          ? { ...current, agentId: updatedAgent.agentId }
          : current);
        setPage(1);
      }
      setEditingAgent(null);
      setReloadKey((value) => value + 1);
    } catch (error) {
      setAgentEditError(error instanceof Error ? t(error.message) : t('Không thể cập nhật máy LAN.'));
    } finally {
      setSavingAgentEdit(false);
    }
  }

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFilterError('');
    const from = draft.from ? new Date(draft.from) : null;
    const to = draft.to ? new Date(draft.to) : null;
    if (from && !Number.isFinite(from.getTime())) {
      setFilterError(t('Ngày bắt đầu không hợp lệ.'));
      return;
    }
    if (to && !Number.isFinite(to.getTime())) {
      setFilterError(t('Ngày kết thúc không hợp lệ.'));
      return;
    }
    if (from && to && from > to) {
      setFilterError(t('Thời điểm bắt đầu phải trước thời điểm kết thúc.'));
      return;
    }

    setFilters({
      ...draft,
      from: from?.toISOString() ?? '',
      to: to?.toISOString() ?? '',
    });
    setPage(1);
    setReloadKey((value) => value + 1);
  }

  function clearFilters() {
    setDraft(emptyFilters);
    setFilters(emptyFilters);
    setFilterError('');
    setPage(1);
    setReloadKey((value) => value + 1);
  }

  return (
    <>
      <section className={tw('panel table-panel')}>
        <PanelHeading
          title={t('Máy chủ đã thêm')}
          subtitle={t('Chỉ số mới nhất từ máy đã thêm')}
          action={(
            <button
              className={tw('button button-secondary agent-selection-trigger')}
              type="button"
              disabled={agents.length === 0 || updatingAgentLogMonitoring}
              onClick={() => setAgentSelectionOpen(true)}
            >
              <Server size={14} /> {t('Chọn máy giám sát Log')} <span>{monitoredAgents.length}</span>
            </button>
          )}
        />
        {agentsError ? (
          <div className={tw('inline-error')} role="alert">{agentsError}</div>
        ) : agents.length === 0 ? (
          <p className={tw('agent-empty')}>{t('Chưa có máy Agent. Thêm máy bằng nút Thêm website → Máy LAN.')}</p>
        ) : (
          <div className={tw('agent-metrics-content')}>
            <div className={tw('agent-monitored-list')}>
              <div className={tw('agent-monitored-heading')}>
                <strong>{t('Máy đang giám sát')}</strong>
                <small>{monitoredAgents.length}</small>
              </div>
              {monitoredAgents.map((agent) => (
                <div key={agent.id} className={tw('agent-monitored-row')}>
                  <button
                    type="button"
                    className={tw(`agent-monitored-option${agent.id === selectedAgentId ? ' agent-monitored-option-active' : ''}`)}
                    aria-pressed={agent.id === selectedAgentId}
                    onClick={() => setSelectedAgentId(agent.id)}
                  >
                    <span>
                      <strong>{agent.name}</strong>
                      <small>{agent.hostname || agent.agentId} · {agent.agentId}</small>
                    </span>
                    <small>{t('Lần gửi cuối')}: {formatDate(agent.lastSeenAt, language)}</small>
                  </button>
                  <button
                    type="button"
                    className={tw('button button-secondary agent-edit-button')}
                    aria-label={`${t('Chỉnh sửa')} ${agent.name}`}
                    disabled={updatingAgentLogMonitoring}
                    onClick={() => openAgentEditor(agent)}
                  >
                    <Pencil size={14} />
                  </button>
                </div>
              ))}
              {monitoredAgents.length === 0 && (
                <p className={tw('agent-monitored-empty')}>{t('Chưa chọn máy nào giám sát Log.')}</p>
              )}
            </div>
            {selectedAgent && <strong className={tw('agent-metrics-title')}>{t('Chỉ số máy')}: {selectedAgent.name}</strong>}
            {agentMetricsError && <p role="alert" className={tw('filter-error')}>{agentMetricsError}</p>}
            {agentMetricsLoading ? <LoadingRow /> : latestMetrics ? (
              <>
                <small className={tw('agent-sampled-at')}>{t('Mẫu lúc')} {formatDate(latestMetrics.sampledAt, language)}</small>
                <div className={tw('agent-resource-grid')}>
                  <div><Cpu size={15} /><span>CPU</span><strong>{latestMetrics.cpu.usagePercent.toFixed(1)}%</strong></div>
                  <div><MemoryStick size={15} /><span>{t('RAM')}</span><strong>{latestMetrics.memory.usagePercent.toFixed(1)}%</strong></div>
                  <div className={tw('agent-disk-metrics')}><HardDrive size={15} /><span>{t('Disk')}</span>
                    {latestMetrics.disks.length
                      ? latestMetrics.disks.map((disk) => <strong key={disk.mount}>{disk.mount}: {disk.usagePercent.toFixed(1)}%</strong>)
                      : <strong>—</strong>}
                  </div>
                </div>
              </>
            ) : !agentMetricsError ? (
              selectedAgent
                ? <p className={tw('agent-empty')}><Server size={15} /> {t('Chưa nhận dữ liệu. Cài và chạy Agent trên máy đã đăng ký.')}</p>
                : null
            ) : null}
          </div>
        )}
      </section>
      {agentSelectionOpen && (
        <div
          className={tw('assignment-backdrop')}
          onMouseDown={(event) => event.target === event.currentTarget && !updatingAgentLogMonitoring && setAgentSelectionOpen(false)}
        >
          <section className={tw('assignment-dialog')} role="dialog" aria-modal="true" aria-labelledby="agent-selection-title">
            <div className={tw('assignment-heading')}>
              <div>
                <h2 id="agent-selection-title">{t('Chọn máy giám sát Log')}</h2>
                <p>{t('Chỉ máy được tích mới gửi Log lên server. Máy bỏ tích giữ Log cục bộ và gửi bù khi được bật lại; Log đã lưu trên server vẫn được giữ.')}</p>
              </div>
              <button
                type="button"
                className={tw('assignment-close')}
                aria-label={t('Đóng')}
                disabled={updatingAgentLogMonitoring}
                onClick={() => setAgentSelectionOpen(false)}
              >
                <X size={18} />
              </button>
            </div>
            <div className={tw('assignment-list')}>
              {agents.map((agent) => (
                <div key={agent.id} className={tw('agent-selection-row')}>
                  <label className={tw('assignment-option agent-selection-option')}>
                    <input
                      type="checkbox"
                      checked={agent.logMonitoringEnabled}
                      disabled={updatingAgentLogMonitoring}
                      onChange={(event) => void toggleAgentLogMonitoring(agent, event.target.checked)}
                    />
                    <span>
                      <strong>{agent.name}</strong>
                      <small>{agent.hostname || agent.agentId} · {agent.agentId}</small>
                    </span>
                  </label>
                  <button
                    type="button"
                    className={tw('button button-secondary agent-edit-button')}
                    aria-label={`${t('Chỉnh sửa')} ${agent.name}`}
                    disabled={updatingAgentLogMonitoring}
                    onClick={() => openAgentEditor(agent)}
                  >
                    <Pencil size={14} />
                  </button>
                </div>
              ))}
              {agentLogMonitoringError && <p role="alert" className={tw('filter-error')}>{agentLogMonitoringError}</p>}
            </div>
            <div className={tw('assignment-actions')}>
              <button
                type="button"
                className={tw('button button-secondary')}
                disabled={updatingAgentLogMonitoring}
                onClick={() => setAgentSelectionOpen(false)}
              >
                {t('Đóng')}
              </button>
            </div>
          </section>
        </div>
      )}
      {editingAgent && (
        <div
          className={tw('assignment-backdrop')}
          onMouseDown={(event) => event.target === event.currentTarget && !savingAgentEdit && setEditingAgent(null)}
        >
          <section className={tw('assignment-dialog')} role="dialog" aria-modal="true" aria-labelledby="agent-edit-title">
            <div className={tw('assignment-heading')}>
              <div>
                <h2 id="agent-edit-title">{t('Chỉnh sửa máy LAN')}</h2>
                <p>{t('Cập nhật thông tin máy đã đăng ký.')}</p>
              </div>
              <button
                type="button"
                className={tw('assignment-close')}
                aria-label={t('Đóng')}
                disabled={savingAgentEdit}
                onClick={() => setEditingAgent(null)}
              >
                <X size={18} />
              </button>
            </div>
            <form className={tw('monitor-form agent-edit-form')} onSubmit={(event) => void saveAgentEdit(event)}>
              <label>
                {t('Tên máy')}
                <input
                  autoFocus
                  required
                  maxLength={80}
                  value={agentEditDraft.name}
                  onChange={(event) => setAgentEditDraft((current) => ({ ...current, name: event.target.value }))}
                />
              </label>
              <label>
                {t('IPv4 hoặc mã Agent')}
                <input
                  required
                  maxLength={128}
                  pattern="[a-zA-Z0-9._-]+"
                  value={agentEditDraft.agentId}
                  onChange={(event) => setAgentEditDraft((current) => ({ ...current, agentId: event.target.value }))}
                />
                <small>{t('Nếu đổi Agent ID, hãy cập nhật agent_id trong cấu hình trên VM rồi khởi động lại Agent.')}</small>
              </label>
              <label>
                {t('Tần suất gửi chỉ số')}
                <select
                  value={agentEditDraft.intervalSeconds}
                  onChange={(event) => setAgentEditDraft((current) => ({ ...current, intervalSeconds: event.target.value }))}
                >
                  <option value="15">{t('Mỗi 15 giây')}</option>
                  <option value="30">{t('Mỗi 30 giây')}</option>
                  <option value="60">{t('Mỗi 1 phút')}</option>
                  <option value="300">{t('Mỗi 5 phút')}</option>
                </select>
                <small>{t('Đổi chu kỳ cần cập nhật MONITORING_INTERVAL_SECONDS trên VM và khởi động lại Agent.')}</small>
              </label>
              {agentEditError && <p role="alert" className={tw('filter-error')}>{agentEditError}</p>}
              <div className={tw('assignment-actions')}>
                <button
                  type="button"
                  className={tw('button button-secondary')}
                  disabled={savingAgentEdit}
                  onClick={() => setEditingAgent(null)}
                >
                  {t('Hủy')}
                </button>
                <button type="submit" className={tw('button button-primary')} disabled={savingAgentEdit}>
                  <Pencil size={14} /> {t(savingAgentEdit ? 'Đang lưu…' : 'Lưu thay đổi')}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
      <section className={tw('panel table-panel')}>
        <form className={tw('log-filter-row')} onSubmit={applyFilters}>
          <label className={tw('log-filter')}>
            {t('Từ Agent')}
            <select
              value={draft.agentId}
              onChange={(event) => setDraft({ ...draft, agentId: event.target.value })}
            >
              <option value="">{t('Mọi Agent')}</option>
              {agents.filter((agent) => agent.logMonitoringEnabled).map((agent) => (
                <option key={agent.agentId} value={agent.agentId}>
                  {agent.name} ({agent.agentId})
                </option>
              ))}
            </select>
          </label>
          <label className={tw('log-filter')}>
            {t('Mức độ')}
            <select
              value={draft.level}
              onChange={(event) => setDraft({ ...draft, level: event.target.value as LogLevel | '' })}
            >
              <option value="">{t('Mọi mức độ')}</option>
              {levels.map((level) => <option key={level} value={level}>{level}</option>)}
            </select>
          </label>
          <label className={tw('log-filter')}>
            {t('Nguồn Log')}
            <select
              value={draft.source}
              onChange={(event) => setDraft({ ...draft, source: event.target.value as LogSource | '' })}
            >
              <option value="">{t('Mọi nguồn')}</option>
              {sources.map((source) => (
                <option key={source} value={source}>
                  {t(source === 'system' ? 'Hệ thống' : 'Ứng dụng')}
                </option>
              ))}
            </select>
          </label>
          <label className={tw('log-filter')}>
            {t('Từ thời điểm')}
            <input
              type="datetime-local"
              value={draft.from}
              onChange={(event) => setDraft({ ...draft, from: event.target.value })}
            />
          </label>
          <label className={tw('log-filter')}>
            {t('Đến thời điểm')}
            <input
              type="datetime-local"
              value={draft.to}
              onChange={(event) => setDraft({ ...draft, to: event.target.value })}
            />
          </label>
          <div className={tw('log-filter-actions')}>
            <button className={tw('button button-primary')} type="submit">
              <Filter size={14} /> {t('Áp dụng bộ lọc')}
            </button>
            <button className={tw('button button-secondary')} type="button" onClick={clearFilters}>
              <RotateCcw size={14} /> {t('Xóa bộ lọc')}
            </button>
          </div>
        </form>
        {(filterError || agentsError) && (
          <div className={tw('log-filter-messages')}>
            {filterError && <p role="alert" className={tw('filter-error')}>{filterError}</p>}
            {agentsError && <p role="alert" className={tw('filter-error')}>{agentsError}</p>}
          </div>
        )}
      </section>

      <section className={tw('panel table-panel')}>
        <PanelHeading
          title={t('Nhật ký Log')}
          subtitle={`${total.toLocaleString(language === 'vi' ? 'vi-VN' : 'en-US')} ${t('bản ghi')}`}
        />
        {logsError ? (
          <div className={tw('inline-error')} role="alert">{logsError}</div>
        ) : loading ? (
          <LoadingRow />
        ) : items.length === 0 ? (
          <div className={tw('empty-state table-empty')}>
            <h3>{t('Không có Log phù hợp')}</h3>
            <p>{t('Thử thay đổi bộ lọc hoặc chờ Agent gửi Log mới.')}</p>
          </div>
        ) : (
          <>
            <div className={tw('table-scroll')}>
              <table>
                <thead>
                  <tr>
                    <th>{t('THỜI ĐIỂM NHẬN')}</th>
                    <th>{t('AGENT')}</th>
                    <th>{t('MÁY CHỦ')}</th>
                    <th>{t('NGUỒN')}</th>
                    <th>{t('MỨC ĐỘ')}</th>
                    <th>{t('DỊCH VỤ')}</th>
                    <th>{t('NỘI DUNG')}</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr key={item.eventId}>
                      <td className={tw('log-timestamp')}>
                        {formatDate(item.receivedAt, language)}
                        <small className={tw('log-event-time')}>{t('Thời điểm máy ghi')}: {formatDate(item.timestamp, language)}</small>
                      </td>
                      <td>
                        <strong>{agentNames.get(item.agentId) ?? item.agentId}</strong>
                        <small className={tw('log-agent-id')}>{item.agentId}</small>
                      </td>
                      <td>{item.hostname || '—'}</td>
                      <td>{t(item.source === 'system' ? 'Hệ thống' : 'Ứng dụng')}</td>
                      <td><span className={tw(levelStyles[item.level])}>{item.level}</span></td>
                      <td>{item.service || '—'}</td>
                      <td className={tw('log-message')}>{item.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className={tw('log-pagination')}>
              <span>
                {t('Trang')} {page} {t('trên')} {totalPages} · {total.toLocaleString(language === 'vi' ? 'vi-VN' : 'en-US')} {t('bản ghi')}
              </span>
              <div className={tw('log-filter-actions')}>
                <button
                  className={tw('button button-secondary')}
                  type="button"
                  aria-label={t('Trang trước')}
                  disabled={page <= 1 || loading}
                  onClick={() => setPage((value) => Math.max(1, value - 1))}
                >
                  <ChevronLeft size={14} /> {t('Trang trước')}
                </button>
                <button
                  className={tw('button button-secondary')}
                  type="button"
                  aria-label={t('Trang sau')}
                  disabled={page >= totalPages || loading}
                  onClick={() => setPage((value) => Math.min(totalPages, value + 1))}
                >
                  {t('Trang sau')} <ChevronRight size={14} />
                </button>
              </div>
            </div>
          </>
        )}
      </section>
    </>
  );
}
