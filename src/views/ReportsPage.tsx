import {
  Activity,
  AlertTriangle,
  BarChart3,
  Clock3,
  Download,
  ExternalLink,
  Search,
  ShieldCheck,
  ChevronDown,
  Wrench,
} from 'lucide-react';
import { DiagnosisPanel, LoadingRow, MetricCard, PanelHeading } from '../components/dashboard-widgets';
import { PerformanceChart, StatusBadge } from '../components/charts';
import { formatDate, formatDuration, formatMs, formatPercent } from '../utils/format';
import { rangeLabels } from '../utils/report';
import type { Incident } from '../types/monitor';
import type { ReportsPageProps } from './types';
import { tw } from './tailwind';
import { useLanguage } from '../i18n';

// Xem thống kê theo khoảng thời gian và xuất báo cáo CSV.
export default function ReportsPage({
  range,
  report,
  selectedReport,
  monitors,
  incidents,
  loading,
  monitorFilter,
  setMonitorFilter,
  exportCsv,
}: ReportsPageProps) {
  const { t, language } = useLanguage();
  const reportIncidents = incidents
    .filter((incident) => !monitorFilter || incident.monitorId === monitorFilter)
    .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime());

  return (
    <>
      <div className={tw('report-filter-row')}>
        <label className={tw('range-select')}>
          <Search size={15} />
          <select aria-label={t('Lọc website')} value={monitorFilter} onChange={(event) => setMonitorFilter(event.target.value)}>
            <option value="">{t('Tất cả website')}</option>
            {monitors.map((monitor) => <option key={monitor.id} value={monitor.id}>{monitor.name}</option>)}
          </select>
        </label>
        <button className={tw('button button-secondary')} onClick={exportCsv}><Download size={15} /> {t('Xuất báo cáo CSV')}</button>
      </div>

      <section className={tw('metric-grid report-metrics')}>
        <MetricCard icon={<ShieldCheck size={17} />} label={t('UPTIME')} value={formatPercent(report.summary.uptimePercent)} note={t(rangeLabels[range])} color="green" />
        <MetricCard icon={<Activity size={17} />} label={t('PHẢN HỒI TRUNG BÌNH')} value={formatMs(report.summary.averageResponseTimeMs)} note={`${report.summary.totalChecks.toLocaleString(language === 'vi' ? 'vi-VN' : 'en-US')} ${t('lượt kiểm tra')}`} color="blue" />
        <MetricCard icon={<AlertTriangle size={17} />} label={t('SỰ CỐ')} value={String(report.summary.incidentCount)} note={t('Trong khoảng đã chọn')} color="amber" />
        <MetricCard icon={<Clock3 size={17} />} label={t('THỜI GIAN KHÔI PHỤC TB')} value={formatDuration(report.summary.meanRecoveryTimeMs, language)} note={t('Các sự cố đã xử lý')} color="purple" />
      </section>

      <section className={tw('panel chart-panel report-chart')}>
        <div className={tw('panel-heading')}><div><h2>{t('Thời gian phản hồi theo thời gian')}</h2><p>{t('Chỉ tính các lượt kiểm tra phản hồi thành công')}</p></div></div>
        <PerformanceChart data={report.series} range={range} />
      </section>

      <section className={tw('panel incident-report-panel')}>
        <PanelHeading
          title={t('Nhật ký sự cố')}
          subtitle={`${reportIncidents.length} ${t('sự cố trong')} ${t(rangeLabels[range]).toLowerCase()} · ${t('Chọn một sự kiện để xem thời điểm và hướng khắc phục')}`}
        />
        {loading ? (
          <LoadingRow />
        ) : reportIncidents.length === 0 ? (
          <div className={tw('empty-state report-incidents-empty')}>
            <ShieldCheck size={27} />
            <h3>{t('Chưa ghi nhận sự cố')}</h3>
            <p>{t('Các website được theo dõi chưa ghi nhận sự cố trong khoảng thời gian này.')}</p>
          </div>
        ) : (
          <div className={tw('incident-report-list')}>
            {reportIncidents.map((incident) => (
              <IncidentReportItem key={incident.id} incident={incident} language={language} />
            ))}
          </div>
        )}
      </section>

      <section className={tw('panel table-panel')}>
        <PanelHeading title={t('Hiệu suất từng website')} subtitle={t('Thống kê uptime, độ trễ và sự cố')} />
        {selectedReport.monitors.length === 0 ? (
          <div className={tw('empty-state table-empty')}>
            <BarChart3 size={28} />
            <h3>{t('Chưa có dữ liệu báo cáo')}</h3>
            <p>{t('Thêm website và đợi các lượt kiểm tra để xem báo cáo.')}</p>
          </div>
        ) : (
          <div className={tw('table-scroll')}>
            <table>
              <thead><tr><th>{t('WEBSITE')}</th><th>UPTIME</th><th>{t('PHẢN HỒI TB')}</th><th>{t('TRẠNG THÁI')}</th><th>{t('KIỂM TRA')}</th><th>{t('SỰ CỐ')}</th></tr></thead>
              <tbody>
                {selectedReport.monitors.map((monitor) => (
                  <tr key={monitor.id}>
                    <td><strong>{monitor.name}</strong><a className={tw('monitor-url')} href={monitor.url} target="_blank" rel="noreferrer">{monitor.url}<ExternalLink size={11} /></a></td>
                    <td className={tw('uptime-cell')}>{formatPercent(monitor.uptimePercent)}</td>
                    <td className={tw('number-cell')}>{formatMs(monitor.averageResponseTimeMs)}</td>
                    <td><StatusBadge status={monitor.status} /></td>
                    <td>{monitor.checks.toLocaleString(language === 'vi' ? 'vi-VN' : 'en-US')}</td>
                    <td>{monitor.incidents}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

function IncidentReportItem({ incident, language }: { incident: Incident; language: 'vi' | 'en' }) {
  const { t } = useLanguage();
  const isOpen = incident.status === 'OPEN';
  const startedAt = new Date(incident.startedAt).getTime();
  const endedAt = incident.resolvedAt ? new Date(incident.resolvedAt).getTime() : Date.now();
  const durationMs = incident.durationMs ?? Math.max(0, endedAt - startedAt);
  const hasRecommendedActions = Boolean(incident.diagnosis?.recommendedActions.length);

  return (
    <details className={tw(`incident-report-item ${isOpen ? 'incident-report-open' : ''}`)}>
      <summary className={tw('incident-report-summary')}>
        <span className={tw(`incident-report-indicator ${isOpen ? 'report-indicator-open' : 'report-indicator-resolved'}`)} />
        <span className={tw('incident-report-name')}>
          <strong>{incident.monitorName}</strong>
          <small>{t('Bắt đầu')} · {formatDate(incident.startedAt, language)}</small>
        </span>
        <span className={tw(`incident-report-status ${isOpen ? 'report-status-open' : 'report-status-resolved'}`)}>
          {t(isOpen ? 'ĐANG DIỄN RA' : 'ĐÃ KHÔI PHỤC')}
        </span>
        <ChevronDown size={16} className={tw('incident-report-chevron')} aria-hidden="true" />
      </summary>
      <div className={tw('incident-report-details')}>
        <dl className={tw('incident-report-times')}>
          <div><dt>{t('Bắt đầu')}</dt><dd>{formatDate(incident.startedAt, language)}</dd></div>
          <div><dt>{t('Khôi phục')}</dt><dd>{incident.resolvedAt ? formatDate(incident.resolvedAt, language) : t('Chưa khôi phục')}</dd></div>
          <div><dt>{t('Thời gian gián đoạn')}</dt><dd>{formatDuration(durationMs, language)}</dd></div>
        </dl>
        <div className={tw('incident-report-remediation-heading')}><Wrench size={14} /><strong>{t('Hướng khắc phục')}</strong></div>
        <DiagnosisPanel diagnosis={incident.diagnosis} compact />
        {!hasRecommendedActions && (
          <p className={tw('incident-report-fallback')}>{t('Chưa có hướng khắc phục tự động cho sự cố này. Kiểm tra log máy chủ và kết nối, sau đó chạy kiểm tra lại.')}</p>
        )}
      </div>
    </details>
  );
}
