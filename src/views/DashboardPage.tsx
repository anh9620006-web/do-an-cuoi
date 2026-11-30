import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Clock3,
  Gauge,
  HeartPulse,
  ShieldCheck,
} from 'lucide-react';
import { LoadingRow, PanelHeading, MetricCard } from '../components/dashboard-widgets';
import { IncidentLogPanel, UptimeChart } from '../components/charts';
import { MonitorTable } from '../components/monitor-management';
import { formatDuration, formatMs, formatPercent } from '../utils/format';
import { rangeLabels } from '../utils/report';
import { useLanguage } from '../i18n';
import type { DashboardPageProps } from './types';
import { tw } from './tailwind';

// Tổng quan uptime, hiệu suất, trạng thái website và sự cố gần đây.
export default function DashboardPage({
  range,
  report,
  monitors,
  incidents,
  loading,
  checkingId,
  setPage,
  openEditDialog,
  deleteMonitor,
  toggleMonitor,
  checkMonitor,
  setHistoryMonitor,
  onOutageSelect,
  isAdmin,
}: DashboardPageProps) {
  const { t, language } = useLanguage();
  const enabledMonitorIds = new Set(monitors.filter((monitor) => monitor.enabled).map((monitor) => monitor.id));
  const monitoredIncidents = incidents.filter((incident) => enabledMonitorIds.has(incident.monitorId));
  const seenOngoingMonitorIds = new Set<string>();
  const ongoingIncidents = monitoredIncidents
    .filter((incident) => incident.status === 'OPEN')
    .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime())
    .filter((incident) => {
      if (seenOngoingMonitorIds.has(incident.monitorId)) return false;
      seenOngoingMonitorIds.add(incident.monitorId);
      return true;
    });
  const earlyWarnings = monitors.filter((monitor) =>
    monitor.enabled && (monitor.status === 'SLOW' || monitor.status === 'DOWN'));

  return (
    <>
      <section className={tw('metric-grid')}>
        <MetricCard icon={<ShieldCheck size={17} />} label={t('UPTIME')} value={formatPercent(report.summary.uptimePercent)} note={`${report.summary.totalChecks.toLocaleString(language === 'vi' ? 'vi-VN' : 'en-US')} ${t('lượt kiểm tra')}`} color="green" />
        <MetricCard icon={<Activity size={17} />} label={t('PHẢN HỒI TRUNG BÌNH')} value={formatMs(report.summary.averageResponseTimeMs)} note={`${t('Trong')} ${t(rangeLabels[range])}`} color="blue" />
        <MetricCard icon={<AlertTriangle size={17} />} label={t('SỰ CỐ ĐANG DIỄN RA')} value={String(ongoingIncidents.length)} note={t('Website đang gặp sự cố')} color="amber" />
        <MetricCard icon={<Clock3 size={17} />} label={t('THỜI GIAN KHÔI PHỤC TB')} value={formatDuration(report.summary.meanRecoveryTimeMs, language)} note={t('Các sự cố đã xử lý')} color="purple" />
      </section>

      <section className={tw('panel early-warning-panel')} aria-labelledby="early-warning-title">
        <div className={tw('panel-heading')}>
          <div>
            <h2 id="early-warning-title">{t('Cảnh báo sớm')}</h2>
            <p>{t('Phát hiện dựa trên trạng thái website và thời gian phản hồi mới nhất.')}</p>
          </div>
          <span className={tw('panel-icon warning-icon')}><Gauge size={17} /></span>
        </div>
        {earlyWarnings.length === 0 ? (
          <div className={tw('early-warning-empty')}>
            <ShieldCheck size={16} />
            <span>{t('Chưa phát hiện website chậm hoặc mất kết nối.')}</span>
          </div>
        ) : (
          <div className={tw('early-warning-list')}>
            {earlyWarnings.map((monitor) => {
              const isDown = monitor.status === 'DOWN';
              return (
                <article key={monitor.id} className={tw(`early-warning-item ${isDown ? 'warning-down' : 'warning-slow'}`)}>
                  <span className={tw('warning-status-dot')} />
                  <div className={tw('early-warning-content')}>
                    <strong>{monitor.name}</strong>
                    <span>{t(isDown ? 'Website đang mất kết nối.' : 'Thời gian phản hồi vượt ngưỡng cảnh báo.')}</span>
                    {monitor.lastError && <small>{monitor.lastError}</small>}
                  </div>
                  <div className={tw('early-warning-metric')}>
                    <strong>{formatMs(monitor.lastResponseTimeMs)}</strong>
                    {!isDown && <small>{t('Ngưỡng')} {formatMs(monitor.slowThresholdMs)}</small>}
                  </div>
                  <button type="button" className={tw('text-button')} onClick={() => setPage('incidents')}>
                    {t('Xem sự cố')} <ArrowRight size={14} />
                  </button>
                </article>
              );
            })}
          </div>
        )}
        <p className={tw('early-warning-note')}>{t('Chưa thu thập chỉ số RAM hoặc lượng đăng nhập/lưu lượng truy cập; cần tích hợp giám sát máy chủ và ứng dụng để cảnh báo các ngưỡng này.')}</p>
      </section>

      <section className={tw('monitor-status-strip')} aria-label={t('Số lượng website theo trạng thái')}>
        <div><span className={tw('strip-total')}>{monitors.filter((monitor) => monitor.enabled).length}</span><span>{t('website theo dõi')}</span></div>
        <div><i className={tw('legend-dot legend-green')} /> <b>{report.summary.up}</b> UP</div>
        <div><i className={tw('legend-dot legend-amber')} /> <b>{report.summary.slow}</b> SLOW</div>
        <div><i className={tw('legend-dot legend-red')} /> <b>{report.summary.down}</b> DOWN</div>
        <div className={tw('strip-paused')}>{monitors.filter((monitor) => !monitor.enabled).length} {t('Đã tạm dừng')}</div>
      </section>

      <section className={tw('chart-grid')}>
        <article className={tw('panel chart-panel')}>
          <div className={tw('panel-heading')}><div><h2>{t('Sự cố đang diễn ra')}</h2><p>{ongoingIncidents.length} {t('website đang gặp sự cố · tự cập nhật mỗi 30 giây')}</p></div><span className={tw('panel-icon')}><AlertTriangle size={17} /></span></div>
          <IncidentLogPanel incidents={ongoingIncidents} onSelect={onOutageSelect} />
        </article>
        <article className={tw('panel chart-panel uptime-panel')}>
          <div className={tw('panel-heading')}><div><h2>{t('Phân bố trạng thái')}</h2><p>{t('Tình trạng kiểm tra mới nhất')}</p></div><span className={tw('panel-icon green-icon')}><HeartPulse size={17} /></span></div>
          <UptimeChart percent={report.summary.uptimePercent} up={report.summary.up} slow={report.summary.slow} down={report.summary.down} />
        </article>
      </section>

      <section className={tw('panel table-panel')}>
        <PanelHeading title={t('Hiệu suất website')} subtitle={t('Trạng thái hiện tại và số liệu của khoảng thời gian đã chọn')} action={<button className={tw('text-button')} onClick={() => setPage('monitors')}>{t('Tất cả website')} <ArrowRight size={15} /></button>} />
        {loading ? <LoadingRow /> : (
          <MonitorTable
            monitors={monitors}
            reportRows={report.monitors}
            onEdit={openEditDialog}
            onDelete={deleteMonitor}
            onToggle={toggleMonitor}
            onCheck={checkMonitor}
            onHistory={setHistoryMonitor}
            checkingId={checkingId}
            compact
            readOnly={!isAdmin}
          />
        )}
      </section>

    </>
  );
}
