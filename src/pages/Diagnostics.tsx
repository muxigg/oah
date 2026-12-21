import { useState } from 'react';
import { Activity, AlertCircle, CheckCircle2, Info, LoaderCircle, RefreshCw, TriangleAlert } from 'lucide-react';
import type { DiagnosticStatus } from '../../shared/types';
import { errorMessage } from '../api';
import { useDiagnostics, useDocumentTitle } from '../data';
import { useUi } from '../ui-context';

const STATUS_LABEL: Record<DiagnosticStatus, string> = {
  ok: '正常',
  warn: '留意',
  error: '需要处理',
  info: '信息',
};

function StatusMark({ status }: { status: DiagnosticStatus }) {
  if (status === 'ok') return <CheckCircle2 size={17} />;
  if (status === 'warn') return <TriangleAlert size={17} />;
  if (status === 'error') return <AlertCircle size={17} />;
  return <Info size={17} />;
}

export default function DiagnosticsPage() {
  useDocumentTitle('系统诊断');
  const query = useDiagnostics();
  const { toast } = useUi();
  const [refreshing, setRefreshing] = useState(false);
  const report = query.data;
  const counts = { ok: 0, warn: 0, error: 0, info: 0 };
  for (const check of report?.checks ?? []) counts[check.status] += 1;
  async function refresh() {
    setRefreshing(true);
    try {
      const result = await query.refetch();
      if (result.error) toast(errorMessage(result.error), 'error');
      else toast('系统诊断已重新检查。', 'success');
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <div className="page diagnostics-page">
      <header className="diagnostics-header reveal">
        <div>
          <div className="eyebrow">HEALTH CHECK · 系统诊断</div>
          <h1 className="page-title">
            给林地，<br />
            <em>做一次体检。</em>
          </h1>
          <p className="page-lede">
            集中看看 Node、运行方式、WSL 测试环境、数据库、备份和磁盘。这里只读取状态，不会修改任何设置；发现“留意”时按说明处理即可。
          </p>
        </div>
        <button type="button" className="btn btn-primary diagnostics-refresh" disabled={query.isFetching || refreshing} onClick={() => void refresh()}>
          {query.isFetching || refreshing ? <LoaderCircle size={16} className="spin" /> : <RefreshCw size={16} />}
          {query.isFetching || refreshing ? '正在检查…' : '重新检查'}
        </button>
      </header>

      {query.isLoading ? (
        <div className="quiet-empty diagnostics-loading"><LoaderCircle size={25} className="spin" /><p>正在逐项检查环境…</p></div>
      ) : query.isError || !report ? (
        <div className="paper-sheet quiet-empty diagnostics-loading">
          <AlertCircle size={25} />
          <p>{errorMessage(query.error)}</p>
          <button type="button" className="btn btn-quiet" onClick={() => void refresh()}>再试一次</button>
        </div>
      ) : (
        <>
          <section className={`diagnostics-summary ${counts.error > 0 ? 'has-error' : counts.warn > 0 ? 'has-warn' : ''} reveal reveal-delay-1`}>
            <div className="diagnostics-verdict">
              <span className="diagnostics-verdict-mark">
                {counts.error > 0 ? <AlertCircle size={24} /> : counts.warn > 0 ? <TriangleAlert size={24} /> : <CheckCircle2 size={24} />}
              </span>
              <strong>{counts.error > 0 ? `${counts.error} 项需要先处理` : counts.warn > 0 ? `${counts.warn} 项值得留意` : '一切看起来正常'}</strong>
            </div>
            <div className="diagnostics-counts">
              <span><b>{counts.ok}</b> 正常</span>
              <span><b>{counts.warn}</b> 留意</span>
              <span><b>{counts.error}</b> 需要处理</span>
              <span><b>{counts.info}</b> 信息</span>
            </div>
          </section>

          <div className="diagnostics-grid reveal reveal-delay-2">
            {report.checks.map((check) => (
              <article key={check.id} className={`diagnostic-card is-${check.status}`}>
                <div className="diagnostic-card-top">
                  <span className="diagnostic-card-icon"><StatusMark status={check.status} /></span>
                  <span className={`diagnostic-status is-${check.status}`}>{STATUS_LABEL[check.status]}</span>
                </div>
                <h2>{check.label}</h2>
                <p>{check.detail}</p>
              </article>
            ))}
          </div>

          <footer className="diagnostics-foot reveal reveal-delay-3">
            <Activity size={15} />
            <span>检查时间：{new Date(report.generatedAt).toLocaleString('zh-CN', { hour12: false })}</span>
            <span>林地 v{report.appVersion}</span>
            <span>Node {report.nodeVersion}</span>
            <span>平台 {report.platform}</span>
            <span title={report.dataDir}>数据目录 {report.dataDir}</span>
          </footer>
        </>
      )}
    </div>
  );
}
