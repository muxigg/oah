import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Clock3, DatabaseBackup, Download, LoaderCircle, RefreshCw, RotateCcw, ShieldCheck, Trash2 } from 'lucide-react';
import type { BackupInfo } from '../../shared/types';
import { api, errorMessage } from '../api';
import { useBackups, useDocumentTitle } from '../data';
import { useUi } from '../ui-context';

const KIND_LABEL: Record<BackupInfo['kind'], string> = {
  manual: '手动备份',
  auto: '每日自动',
  'pre-restore': '恢复前快照',
};

function displayTime(iso: string): string {
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso));
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export default function BackupsPage() {
  useDocumentTitle('备份与恢复');
  const query = useBackups();
  const queryClient = useQueryClient();
  const { toast } = useUi();
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState('');
  const report = query.data;
  const backups = report?.backups ?? [];

  async function refreshList() {
    setBusy('refresh');
    try {
      await query.refetch();
    } finally {
      setBusy(null);
    }
  }

  async function createSnapshot() {
    setBusy('create');
    setActionError('');
    try {
      const info = await api<BackupInfo>('POST', '/api/backups', {});
      await queryClient.invalidateQueries({ queryKey: ['backups'] });
      toast(`已创建备份 · ${displayTime(info.createdAt)}`);
    } catch (error) {
      const message = errorMessage(error);
      setActionError(message);
      toast(message, 'error');
    } finally {
      setBusy(null);
    }
  }

  async function restoreSnapshot(backup: BackupInfo) {
    if (!backup.valid) return;
    const confirmed = window.confirm(
      `从 ${displayTime(backup.createdAt)} 的快照恢复整个数据库？\n\n当前所有项目、同事、岗位、任务、运行记录和用量都会被替换。恢复前会自动留一份“恢复前快照”。\n\n如果有同事正在工作，恢复会被拒绝。`,
    );
    if (!confirmed) return;
    setBusy(`restore:${backup.name}`);
    setActionError('');
    try {
      await api<{ restored: BackupInfo; safetyBackup: BackupInfo }>(
        'POST',
        `/api/backups/${encodeURIComponent(backup.name)}/restore`,
        {},
      );
      await queryClient.invalidateQueries();
      toast('数据库已恢复；恢复前的状态已经另存为一份快照。');
    } catch (error) {
      const message = errorMessage(error);
      setActionError(message);
      toast(message, 'error');
    } finally {
      setBusy(null);
    }
  }

  async function deleteSnapshot(backup: BackupInfo) {
    const confirmed = window.confirm(`删除 ${displayTime(backup.createdAt)} 的这份备份？\n\n删除后不能再用它恢复，当前数据不会受影响。`);
    if (!confirmed) return;
    setBusy(`delete:${backup.name}`);
    setActionError('');
    try {
      await api('DELETE', `/api/backups/${encodeURIComponent(backup.name)}`);
      await queryClient.invalidateQueries({ queryKey: ['backups'] });
      toast('这份备份已经删除。');
    } catch (error) {
      const message = errorMessage(error);
      setActionError(message);
      toast(message, 'error');
    } finally {
      setBusy(null);
    }
  }

  const latestAuto = backups.find((backup) => backup.kind === 'auto');

  return (
    <div className="page backups-page">
      <header className="backups-header reveal">
        <div>
          <div className="eyebrow">BACKUPS · 数据与备份</div>
          <h1 className="page-title">
            把林地，<br />
            <em>妥帖收好。</em>
          </h1>
          <p className="page-lede">
            数据库里住着岗位、同事、任务、运行记录和用量。给它们留几份快照，回收误操作和意外时才有回头路。
          </p>
        </div>
        <button type="button" className="btn btn-primary backups-create" disabled={busy !== null} onClick={() => void createSnapshot()}>
          {busy === 'create' ? <LoaderCircle size={17} className="spin" /> : <DatabaseBackup size={17} />}
          {busy === 'create' ? '正在收好…' : '立即备份'}
        </button>
      </header>

      {actionError ? (
        <div className="task-action-error backups-error" role="alert">
          <AlertCircle size={17} />
          <div>
            <strong>这件事没有办成</strong>
            <p>{actionError}</p>
          </div>
        </div>
      ) : null}

      <section className="backup-facts reveal reveal-delay-1" aria-label="备份概况">
        <div>
          <span className="backup-fact-icon"><DatabaseBackup size={16} /></span>
          <span><small>备份范围</small><strong>SQLite 数据库</strong></span>
        </div>
        <div>
          <span className="backup-fact-icon"><Clock3 size={16} /></span>
          <span>
            <small>自动快照</small>
            <strong>{report?.autoEnabled === false ? '已关闭' : '每日一份'}</strong>
          </span>
        </div>
        <div>
          <span className="backup-fact-icon"><ShieldCheck size={16} /></span>
          <span>
            <small>保留策略</small>
            <strong>自动 {report?.autoRetention ?? 14} 份 · 恢复前 {report?.preRestoreRetention ?? 5} 份</strong>
          </span>
        </div>
        <div>
          <span className="backup-fact-icon"><Clock3 size={16} /></span>
          <span>
            <small>最近自动快照</small>
            <strong>{latestAuto ? displayTime(latestAuto.createdAt) : '今天还没有'}</strong>
          </span>
        </div>
      </section>

      <div className="backup-scope-note reveal reveal-delay-1">
        <ShieldCheck size={17} />
        <p>
          <strong>只备份数据库。</strong>
          不包含工作树里的未提交文件、仓库源码、runs 里的提示文件或工具缓存。恢复会覆盖当前的项目、岗位、同事、任务、运行记录和用量；恢复前会自动先留一份“恢复前快照”。
        </p>
      </div>

      <section className="paper-sheet backups-list-panel reveal reveal-delay-2">
        <div className="panel-heading">
          <div>
            <div className="eyebrow">SNAPSHOTS</div>
            <h2>已有备份</h2>
          </div>
          <button type="button" className="btn btn-quiet backup-refresh" disabled={busy !== null || query.isFetching} onClick={() => void refreshList()}>
            <RefreshCw size={14} className={busy === 'refresh' || query.isFetching ? 'spin' : ''} /> 刷新
          </button>
        </div>

        {query.isLoading ? (
          <div className="quiet-empty"><LoaderCircle size={24} className="spin" /><p>正在翻备份抽屉…</p></div>
        ) : query.isError ? (
          <div className="quiet-empty backups-query-error">
            <AlertCircle size={24} />
            <p>{errorMessage(query.error)}</p>
            <button type="button" className="btn btn-quiet" onClick={() => void query.refetch()}>再试一次</button>
          </div>
        ) : backups.length === 0 ? (
          <div className="quiet-empty">
            <DatabaseBackup size={26} strokeWidth={1.4} />
            <p>抽屉里还没有备份。点击「立即备份」收好第一份。</p>
          </div>
        ) : (
          <div className="backup-rows">
            {backups.map((backup) => (
              <article key={backup.name} className={`backup-row ${backup.valid ? '' : 'is-invalid'}`}>
                <span className={`backup-kind is-${backup.kind}`}>{KIND_LABEL[backup.kind]}</span>
                <div className="backup-info">
                  <strong className="backup-time">{displayTime(backup.createdAt)}</strong>
                  <p>
                    {backup.valid
                      ? `${backup.counts.projects} 个项目 · ${backup.counts.agents} 位同事 · ${backup.counts.tasks} 项任务 · ${backup.counts.runs} 轮运行`
                      : '文件损坏，或不是一份可以读取的林地备份'}
                  </p>
                  <small title={backup.name}>{backup.name} · {formatBytes(backup.sizeBytes)}</small>
                </div>
                <div className="backup-actions">
                  {backup.valid ? (
                    <a className="btn btn-quiet backup-action" href={`/api/backups/${encodeURIComponent(backup.name)}/download`} download={backup.name}>
                      <Download size={14} /> 下载
                    </a>
                  ) : null}
                  <button
                    type="button"
                    className="btn btn-quiet backup-action"
                    disabled={busy !== null || !backup.valid}
                    onClick={() => void restoreSnapshot(backup)}
                  >
                    {busy === `restore:${backup.name}` ? <LoaderCircle size={14} className="spin" /> : <RotateCcw size={14} />}
                    {busy === `restore:${backup.name}` ? '恢复中…' : '恢复'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-quiet backup-action backup-delete"
                    aria-label={`删除 ${displayTime(backup.createdAt)} 的备份`}
                    title="删除这份备份"
                    disabled={busy !== null}
                    onClick={() => void deleteSnapshot(backup)}
                  >
                    {busy === `delete:${backup.name}` ? <LoaderCircle size={14} className="spin" /> : <Trash2 size={14} />}
                    删除
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <p className="backup-footnote">
        <ShieldCheck size={14} />
        自动快照在服务运行期间每天补一次，同一自然日只留一份；服务当天没开着时，下次启动会补上。恢复前请确认没有同事正在工作。
      </p>
    </div>
  );
}
