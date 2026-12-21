import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  Archive,
  ArchiveRestore,
  ArrowLeft,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  CircleDot,
  Clock3,
  Copy,
  FileDiff,
  FilePenLine,
  FilePlus2,
  FileText,
  FileX2,
  Flag,
  GitBranch,
  GitCommitHorizontal,
  Info,
  LoaderCircle,
  MessageSquareText,
  PencilLine,
  Play,
  RotateCcw,
  Search,
  Square,
  Terminal,
  Wrench,
} from 'lucide-react';
import type { Agent, Project, ReviewComment, Role, Run, RunEvent, Task, TaskDetail, TaskDiff, TaskSummary } from '../../shared/types';
import { SPECIES } from '../../shared/species';
import { acceptanceItems } from '../../shared/checklist';
import { diffLineAnchor, parseUnifiedDiff, type DiffLineAnchor } from '../../shared/diff-view';
import { buildDeliverySummary } from '../../shared/delivery-summary';
import { diagnoseRunFailure } from '../../shared/run-diagnosis';
import { api, errorMessage } from '../api';
import { useBootstrap, useDocumentTitle, useProjectBundle, useTaskDetail } from '../data';
import { useUi } from '../ui-context';
import {
  PRIORITY,
  compactPath,
  formatCost,
  formatDateTime,
  formatDuration,
  splitLines,
  timeAgo,
} from '../lib/format';
import { AnimalPortrait } from '../components/AnimalPortrait';
import { Prose } from '../components/Prose';
import { StatusPill } from '../components/StatusPill';

interface AutoStartedTask {
  id: string;
  code: string;
  title: string;
  agentName: string;
  runId: string;
}

interface ApproveResponse {
  task: Task;
  started: AutoStartedTask[];
  autoStartErrors: Array<{ id: string; code: string; title: string; message: string }>;
}

/* ---------------------------------- diff ---------------------------------- */

const FILE_STATUS: Record<string, { label: string; short: string }> = {
  added: { label: '新增', short: 'A' },
  untracked: { label: '新增', short: 'A' },
  modified: { label: '修改', short: 'M' },
  deleted: { label: '删除', short: 'D' },
  renamed: { label: '改名', short: 'R' },
  changed: { label: '改动', short: 'M' },
};

interface ReviewCommentInput {
  filePath: string;
  side: 'new' | 'old';
  line: number;
  body: string;
}

function sameAnchor(a: DiffLineAnchor | null, b: DiffLineAnchor | null): boolean {
  return Boolean(a && b && a.filePath === b.filePath && a.side === b.side && a.line === b.line);
}

function DiffCode({
  patch,
  comments,
  canComment,
  busy,
  onAddComment,
  onDeleteComment,
}: {
  patch: string;
  comments: ReviewComment[];
  canComment: boolean;
  busy: boolean;
  onAddComment: (input: ReviewCommentInput) => Promise<boolean>;
  onDeleteComment: (id: string) => Promise<boolean>;
}) {
  const lines = useMemo(() => parseUnifiedDiff(patch), [patch]);
  const [draftAnchor, setDraftAnchor] = useState<DiffLineAnchor | null>(null);
  const [draftText, setDraftText] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setDraftAnchor(null);
    setDraftText('');
    setSubmitting(false);
  }, [patch, canComment]);

  async function submitDraft() {
    if (!draftAnchor || !draftText.trim() || busy || submitting) return;
    setSubmitting(true);
    const ok = await onAddComment({ ...draftAnchor, body: draftText.trim() });
    setSubmitting(false);
    if (ok) {
      setDraftAnchor(null);
      setDraftText('');
    }
  }

  return (
    <div className="diff-code" role="region" aria-label="代码差异" tabIndex={0}>
      {lines.map((line, index) => {
        const anchor = diffLineAnchor(line);
        const anchorComments = anchor
          ? comments.filter((comment) => comment.filePath === anchor.filePath && comment.side === anchor.side && comment.line === anchor.line)
          : [];
        const draftHere = sameAnchor(draftAnchor, anchor);
        let extra = '';
        if (line.kind === 'hunk') extra = ' diff-hunk-line';
        else if (line.kind === 'add') extra = ' diff-add-line';
        else if (line.kind === 'del') extra = ' diff-del-line';
        else if (line.kind === 'meta' && /^(diff --git|index |--- |\+\+\+ |new file mode|deleted file mode|similarity |rename )/.test(line.text)) {
          extra = ' diff-file-line';
        }
        return (
          <div className="diff-line-group" key={index}>
            <div className={`diff-line${extra}${anchor ? ' diff-line-reviewable' : ''}`}>
              <span className="diff-line-number" aria-hidden="true">{anchor?.line ?? ''}</span>
              <code className="diff-line-text">{line.text || ' '}</code>
              {anchor && canComment ? (
                <button
                  type="button"
                  className="diff-line-add"
                  aria-label={`为 ${anchor.filePath} 第 ${anchor.line} 行写意见`}
                  aria-expanded={draftHere}
                  disabled={busy || submitting}
                  onClick={() => {
                    if (draftHere) {
                      setDraftAnchor(null);
                      setDraftText('');
                    } else {
                      setDraftAnchor(anchor);
                      setDraftText('');
                    }
                  }}
                >
                  ＋
                </button>
              ) : null}
            </div>
            {anchorComments.length > 0 ? (
              <div className="diff-line-comments">
                {anchorComments.map((comment) => (
                  <div className="diff-comment-item" key={comment.id}>
                    <div className="diff-comment-copy">
                      <span className="diff-comment-mark">行内意见</span>
                      <p>{comment.body}</p>
                    </div>
                    {canComment ? (
                      <button
                        type="button"
                        className="text-button diff-comment-delete"
                        disabled={busy || submitting}
                        onClick={() => void onDeleteComment(comment.id)}
                      >
                        删除
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}
            {draftHere && draftAnchor ? (
              <form
                className="diff-comment-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void submitDraft();
                }}
              >
                <span className="diff-comment-target">{draftAnchor.filePath}:{draftAnchor.line}</span>
                <textarea
                  className="field-textarea diff-comment-textarea"
                  value={draftText}
                  onChange={(event) => setDraftText(event.target.value)}
                  placeholder="对这一行写点修改意见…"
                  rows={2}
                  autoFocus
                  maxLength={2000}
                  disabled={busy || submitting}
                />
                <div className="diff-comment-actions">
                  <button
                    type="button"
                    className="btn btn-quiet"
                    disabled={busy || submitting}
                    onClick={() => {
                      setDraftAnchor(null);
                      setDraftText('');
                    }}
                  >
                    取消
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={!draftText.trim() || busy || submitting}>
                    {submitting ? '正在添加…' : '添加行内意见'}
                  </button>
                </div>
              </form>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function DiffPanel({
  task,
  diff,
  reviewComments,
  canComment,
  busy,
  onAddComment,
  onDeleteComment,
  onDraftComments,
}: {
  task: Task;
  diff: TaskDiff;
  reviewComments: ReviewComment[];
  canComment: boolean;
  busy: boolean;
  onAddComment: (input: ReviewCommentInput) => Promise<boolean>;
  onDeleteComment: (id: string) => Promise<boolean>;
  onDraftComments: () => void;
}) {
  return (
    <section className="paper-sheet diff-panel">
      <div className="panel-heading">
        <div>
          <div className="eyebrow">DELIVERABLES</div>
          <h2>交付物</h2>
        </div>
        {diff.hasChanges ? (
          <div className="diff-stats" aria-label="差异统计">
            <span className="diff-add-stat">+{diff.additions}</span>
            <span className="diff-del-stat">−{diff.deletions}</span>
          </div>
        ) : null}
      </div>
      {diff.error ? (
        <div className="inline-alert">
          <AlertCircle size={16} /> 查看差异时遇到问题：{diff.error}
        </div>
      ) : !diff.exists ? (
        <div className="diff-empty">
          <span className="diff-empty-icon"><FileDiff size={26} strokeWidth={1.35} /></span>
          <h3>还没有动过的痕迹</h3>
          <p>
            {task.status === 'in_progress'
              ? '同事正在工作。等它写下第一笔，差异会出现在这里。'
              : task.status === 'done'
                ? '这项任务没有留下代码改动。'
                : '开工时会给这项任务准备一间独立的工作树。做过的改动都会摆在这里，等你验收。'}
          </p>
        </div>
      ) : !diff.hasChanges ? (
        <div className="diff-empty">
          <span className="diff-empty-icon"><FileText size={26} strokeWidth={1.35} /></span>
          <h3>这一轮没有改动文件</h3>
          <p>没有代码或文档差异。可以读左侧的交付说明，再决定是否验收。</p>
        </div>
      ) : (
        <>
          <ul className="diff-files">
            {diff.files.map((file) => {
              const status = FILE_STATUS[file.status] || FILE_STATUS.changed;
              return (
                <li key={file.path}>
                  <span className={`file-status file-status-${file.status}`}>{status.short}</span>
                  <code title={file.path}>{file.path}</code>
                  <span className="file-stat-add">+{file.additions}</span>
                  <span className="file-stat-del">−{file.deletions}</span>
                </li>
              );
            })}
          </ul>
          {diff.ahead > 0 ? (
            <div className="diff-commit-count">
              <GitCommitHorizontal size={14} /> 任务分支上有 {diff.ahead} 个提交
        {!task.archivedAt && task.status === 'awaiting_review' ? ' · 验收通过后会一起合入主分支' : ''}
            </div>
          ) : null}
          {reviewComments.length > 0 || canComment ? (
            <div className="diff-review-strip">
              <span>
                <MessageSquareText size={14} />
                {reviewComments.length > 0
                  ? `${reviewComments.length} 条行内意见`
                  : '点击差异行右侧的 ＋，可以对这一行写修改意见。'}
              </span>
              {reviewComments.length > 0 && canComment ? (
                <button type="button" className="text-button" onClick={onDraftComments}>把行内意见写进修改意见</button>
              ) : null}
            </div>
          ) : null}
          <div className="diff-scroll">
            <DiffCode
              patch={diff.diff}
              comments={reviewComments}
              canComment={canComment}
              busy={busy}
              onAddComment={onAddComment}
              onDeleteComment={onDeleteComment}
            />
          </div>
          {diff.truncated ? <p className="diff-truncated">差异比较长，这里只展示了开头的一部分。完整内容可以在任务工作区里查看。</p> : null}
        </>
      )}
    </section>
  );
}

function WorkspaceCard({ task, project }: { task: Task; project: Project }) {
  if (!task.branch && !task.worktreePath) {
    return (
      <section className="paper-sheet workspace-note">
        <div className="eyebrow">WORKTREE</div>
        <h2><GitBranch size={18} /> 独立工作区</h2>
        <p className="muted-note">这项任务还没有开工。开工时会自动从 <code>{project.baseBranch}</code> 创建一条任务分支和一间独立的工作树；改动不会直接落进主分支。</p>
      </section>
    );
  }
  return (
    <section className="paper-sheet workspace-note">
      <div className="eyebrow">WORKTREE</div>
      <h2><GitBranch size={18} /> 独立工作区</h2>
      <dl className="fact-list">
        <div><dt>任务分支</dt><dd><code>{task.branch}</code></dd></div>
        <div><dt>基础分支</dt><dd><code>{task.baseBranch || project.baseBranch}</code></dd></div>
        {task.worktreePath ? (
          <div><dt>工作树位置</dt><dd><code title={task.worktreePath}>{compactPath(task.worktreePath, 42)}</code></dd></div>
        ) : null}
        {task.mergeCommit ? <div><dt>合并提交</dt><dd><code>{task.mergeCommit.slice(0, 9)}</code></dd></div> : null}
      </dl>
    </section>
  );
}

/* -------------------------------- run log --------------------------------- */

function toolIcon(title: string): ReactNode {
  if (title.includes('命令')) return <Terminal size={13} />;
  if (title.includes('搜索') || title.includes('查找')) return <Search size={13} />;
  if (title.includes('写入')) return <FilePlus2 size={13} />;
  if (title.includes('修改')) return <FilePenLine size={13} />;
  if (title.includes('读')) return <FileText size={13} />;
  if (title.includes('删除')) return <FileX2 size={13} />;
  return <Wrench size={13} />;
}

function ProcessEvent({ event }: { event: RunEvent }) {
  if (event.kind === 'assistant') {
    return (
      <li className="process-event process-assistant">
        <Prose text={event.text} />
      </li>
    );
  }
  if (event.kind === 'tool') {
    const firstLine = event.text.split('\n')[0];
    const isLong = event.text.length > 160 || event.text.includes('\n');
    return (
      <li className="process-event process-tool">
        {isLong ? (
          <details>
            <summary>
              <span className="process-tool-icon">{toolIcon(event.title)}</span>
              <span className="process-tool-title">{event.title || '使用工具'}</span>
              <code className="process-tool-preview">{firstLine}</code>
              <ChevronDown size={13} className="process-tool-chevron" />
            </summary>
            <pre className="process-tool-text">{event.text}</pre>
          </details>
        ) : (
          <div className="process-tool-row">
            <span className="process-tool-icon">{toolIcon(event.title)}</span>
            <span className="process-tool-title">{event.title || '使用工具'}</span>
            <code className="process-tool-preview">{event.text}</code>
          </div>
        )}
      </li>
    );
  }
  if (event.kind === 'error') {
    return (
      <li className="process-event process-error">
        <AlertCircle size={14} />
        <div>
          {event.title ? <strong>{event.title}</strong> : null}
          <p>{event.text}</p>
        </div>
      </li>
    );
  }
  return (
    <li className="process-event process-system">
      <Info size={13} />
      <span>
        {event.title ? <strong>{event.title} · </strong> : null}
        {event.text}
      </span>
    </li>
  );
}

function RunCard({
  run,
  latest,
  role,
}: {
  run: Run & { events: RunEvent[] };
  latest: boolean;
  role: Role | null;
}) {
  const [expanded, setExpanded] = useState(latest);
  const [showProcess, setShowProcess] = useState(run.status === 'running' || run.status === 'failed');
  const [now, setNow] = useState(() => Date.now());
  const isLive = run.status === 'running' || run.status === 'queued';
  useEffect(() => {
    if (!isLive) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [isLive, run.id]);
  const processEvents = run.events.filter(
    (event) => !(event.kind === 'assistant' && run.summary.trim() && event.text.trim() === run.summary.trim()),
  );
  const species = role ? SPECIES[role.species] : null;
  const toolEvents = run.events.filter((event) => event.kind === 'tool');
  const assistantEvents = run.events.filter((event) => event.kind === 'assistant');
  const errorEvents = run.events.filter((event) => event.kind === 'error');
  const lastTool = toolEvents[toolEvents.length - 1];
  const lastToolPreview = lastTool ? (lastTool.text.split('\n')[0] || lastTool.title).slice(0, 82) : '';
  const liveElapsed =
    isLive && run.status === 'running' && run.startedAt ? Math.max(0, now - new Date(run.startedAt).getTime()) : null;
  const diagnosis = run.status === 'failed' ? diagnoseRunFailure(run.error) : null;
  return (
    <article className={`run-card run-card-${run.status} ${isLive ? 'run-card-live' : ''}`}>
      <header className="run-head">
        <button type="button" className="run-head-main" onClick={() => setExpanded((v) => !v)} aria-expanded={expanded}>
          <span className="run-number">第 {String(run.seq).padStart(2, '0')} 轮</span>
          <StatusPill status={run.status} kind="run" pulse={isLive} />
          {run.trigger === 'feedback' ? <span className="run-trigger">护林人退回</span> : null}
          {run.trigger === 'retry' ? <span className="run-trigger">再次开工</span> : null}
          <time className="run-when" dateTime={run.startedAt || run.createdAt}>
            {timeAgo(run.endedAt || run.startedAt || run.createdAt)}
          </time>
        </button>
        <div className="run-head-side">
          {liveElapsed !== null ? (
            <span className="run-live-elapsed">已进行 {formatDuration(liveElapsed)}</span>
          ) : run.durationMs ? (
            <span>{formatDuration(run.durationMs)}</span>
          ) : null}
          {run.costUsd !== null && run.costUsd !== undefined ? <span>{formatCost(run.costUsd)}</span> : null}
          <button
            type="button"
            className="run-fold"
            onClick={() => setExpanded((v) => !v)}
            aria-label={expanded ? '收起这一轮记录' : '展开这一轮记录'}
          >
            <ChevronDown size={16} className={expanded ? 'chevron-open' : ''} />
          </button>
        </div>
      </header>
      {expanded ? (
        <div className="run-body">
          {isLive ? (
            <div className="run-live-note">
              <span className="live-dot" />
              <span>{run.status === 'queued' ? '正在准备这一轮工作…' : '正在工作。新的记录会随着进展出现在这里。'}</span>
            </div>
          ) : null}
          {run.events.length > 0 ? (
            <div className="run-activity-strip">
              <span><Terminal size={12} /> {toolEvents.length} 次工具</span>
              <span><MessageSquareText size={12} /> {assistantEvents.length} 条发言</span>
              {errorEvents.length > 0 ? <span className="is-error"><AlertCircle size={12} /> {errorEvents.length} 个错误</span> : null}
              {isLive && lastTool ? (
                <span className="run-activity-last">最近动作：{lastTool.title || '工具'} · {lastToolPreview}</span>
              ) : null}
            </div>
          ) : null}
          {run.trigger === 'feedback' && run.feedback ? (
            <blockquote className="run-feedback">
              <span>护林人的意见</span>
              <p>{run.feedback}</p>
            </blockquote>
          ) : null}
          {run.status === 'failed' ? (
            <div className="run-error">
              <AlertCircle size={18} />
              <div>
                <strong>这一轮没有完成</strong>
                <p>{run.error || '进程没有返回更详细的原因。展开工作过程看看发生了什么。'}</p>
                {diagnosis ? (
                  <div className="run-diagnosis">
                    <Wrench size={14} />
                    <div>
                      <strong>{diagnosis.title}</strong>
                      <p>{diagnosis.detail}</p>
                      <ul>
                        {diagnosis.suggestions.map((suggestion) => <li key={suggestion}>{suggestion}</li>)}
                      </ul>
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}
          {run.status === 'cancelled' ? (
            <div className="run-cancelled-note">
              <Square size={13} /> 这一轮被叫停了，任务已回到待办。
            </div>
          ) : null}
          {run.summary ? (
            <div className="run-summary">
              <div className="run-section-label">
                {species ? (
                  <span className="run-author-portrait">
                    <AnimalPortrait species={species.id} size={28} />
                  </span>
                ) : null}
                <span>交付说明</span>
              </div>
              <Prose text={run.summary} />
            </div>
          ) : !isLive && run.status === 'succeeded' ? (
            <p className="muted-note">这一轮没有留下文字交付说明。</p>
          ) : null}
          {processEvents.length > 0 ? (
            <div className="run-process">
              <button
                type="button"
                className="run-process-toggle"
                onClick={() => setShowProcess((v) => !v)}
                aria-expanded={showProcess}
              >
                <Terminal size={14} />
                {showProcess ? '收起工作过程' : `查看工作过程 · ${processEvents.length} 条记录`}
                <ChevronDown size={14} className={showProcess ? 'chevron-open' : ''} />
              </button>
              {showProcess ? (
                <ol className="process-events">
                  {processEvents.map((event) => (
                    <ProcessEvent key={event.id} event={event} />
                  ))}
                  {isLive ? (
                    <li className="process-waiting">
                      <span className="typing-dots"><i /><i /><i /></span>
                      正在继续工作
                    </li>
                  ) : null}
                </ol>
              ) : null}
            </div>
          ) : null}
          <footer className="run-foot">
            <span>{formatDateTime(run.startedAt || run.createdAt)}</span>
            {run.numTurns ? <span>{run.numTurns} 个回合</span> : null}
            <span className="run-id">RUN · {run.id.slice(0, 8)}</span>
          </footer>
        </div>
      ) : null}
    </article>
  );
}

/* --------------------------------- actions -------------------------------- */

function Assigner({
  agents,
  roles,
  busy,
  onPick,
  onHire,
}: {
  agents: Agent[];
  roles: Role[];
  busy: string | null;
  onPick: (agentId: string) => void;
  onHire: () => void;
}) {
  return (
    <section className="paper-sheet assigner-panel">
      <div className="eyebrow">WHO WILL TAKE IT?</div>
      <h2>先给这件事找一位同事</h2>
        <p>选一位合适的同事，它会带着自己的天性、岗位说明和一间独立工作区开始工作。</p>
      {agents.length === 0 ? (
        <div className="assigner-empty">
          <p>林地里还没有在岗的同事。</p>
          <button type="button" className="btn btn-primary btn-inline" onClick={onHire}>去岗位图鉴招募</button>
        </div>
      ) : (
        <div className="assigner-grid">
          {agents.map((agent) => {
            const role = roles.find((r) => r.id === agent.roleId);
            if (!role) return null;
            return (
              <button
                key={agent.id}
                type="button"
                className="assigner-option"
                disabled={busy !== null}
                onClick={() => onPick(agent.id)}
              >
                <AnimalPortrait species={role.species} size={44} />
                <span>
                  <strong>{agent.name}</strong>
                  <small>{SPECIES[role.species].callName} · {role.title}</small>
                </span>
                {busy === `assign-${agent.id}` ? <LoaderCircle size={17} className="spin" /> : <Play size={16} />}
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

/* ---------------------------------- page ---------------------------------- */

export default function TaskDetailPage() {
  const { taskId } = useParams();
  const detailQuery = useTaskDetail(taskId);
  const bundleQuery = useProjectBundle(detailQuery.data?.task.projectId ?? null);
  const bootstrap = useBootstrap();
  const queryClient = useQueryClient();
  const { toast, openDialog } = useUi();
  const navigate = useNavigate();
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [autoStartNext, setAutoStartNext] = useState(false);
  const [summaryCopied, setSummaryCopied] = useState(false);

  const detail = detailQuery.data;
  useDocumentTitle(detail ? `${detail.task.code} · ${detail.task.title}` : '任务');

  useEffect(() => {
    setFeedbackOpen(false);
    setFeedback('');
    setActionError(null);
    setBusy(null);
  }, [taskId]);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem('woodland:auto-start-dependents') ?? window.localStorage.getItem('woodland-crew:auto-start-dependents');
      setAutoStartNext(saved === '1');
    } catch {
      /* localStorage may be unavailable */
    }
  }, []);

  async function refresh() {
    await queryClient.invalidateQueries();
  }

  async function act(key: string, fn: () => Promise<unknown>, success?: string): Promise<boolean> {
    setBusy(key);
    setActionError(null);
    try {
      await fn();
      await refresh();
      if (success) toast(success, 'success');
      return true;
    } catch (error) {
      const message = errorMessage(error);
      setActionError(message);
      toast(message, 'error');
      return false;
    } finally {
      setBusy(null);
    }
  }

  if (detailQuery.isLoading) {
    return (
      <div className="page task-page" aria-busy="true">
        <div className="skeleton skeleton-line w-20" />
        <div className="skeleton skeleton-title w-70" />
        <div className="task-grid">
          <div className="skeleton skeleton-panel" />
          <div className="skeleton skeleton-panel" />
        </div>
      </div>
    );
  }
  if (detailQuery.isError || !detail) {
    return (
      <div className="page simple-empty">
        <h1>这项任务找不到了。</h1>
        <p>它可能已经被收走，或者链接不太对。回到任务板看看别的吧。</p>
        <Link to="/tasks" className="btn btn-primary"><ArrowLeft size={16} /> 回到任务板</Link>
      </div>
    );
  }

  const { task, agent, role, runs, diff, project, reviewComments } = detail;
  const activeTasks: TaskSummary[] = bundleQuery.data?.tasks ?? [];
  const archivedTasks: TaskSummary[] = bundleQuery.data?.archivedTasks ?? [];
  const allTasks: TaskSummary[] = [...activeTasks, ...archivedTasks];
  const agents = bundleQuery.data?.agents ?? [];
  const assignableAgents = agents.filter((candidate) => !candidate.retiredAt);
  const roles = bootstrap.data?.roles ?? [];
  const species = role ? SPECIES[role.species] : null;
  const priority = PRIORITY[task.priority] || PRIORITY.normal;
  const latestRun = runs.length ? runs[runs.length - 1] : null;
  const hasActiveRun = task.status === 'in_progress';
  const dependencies = task.dependsOn
    .map((dependencyId) => allTasks.find((candidate) => candidate.id === dependencyId))
    .filter((candidate): candidate is TaskSummary => Boolean(candidate));
  const unmetDependencies = dependencies.filter((candidate) => candidate.status !== 'done');
  const hasUnmetDependencies = unmetDependencies.length > 0;
  const isArchived = Boolean(task.archivedAt);
  const acceptanceList = acceptanceItems(task.acceptance);
  const checkedAcceptance = new Set(
    task.acceptanceChecks.filter((index) => Number.isInteger(index) && index >= 0 && index < acceptanceList.length),
  );
  const uncheckedCriteria = acceptanceList
    .map((text, index) => ({ text, index }))
    .filter((item) => !checkedAcceptance.has(item.index));
  const autoStartCandidates =
    task.status === 'awaiting_review'
      ? activeTasks.filter(
          (candidate) =>
            candidate.id !== task.id &&
            candidate.status === 'todo' &&
            Boolean(candidate.assigneeAgentId) &&
            candidate.dependsOn.includes(task.id) &&
            candidate.dependsOn.every((dependencyId) => dependencyId === task.id || allTasks.find((item) => item.id === dependencyId)?.status === 'done'),
        )
      : [];

  async function handleStart() {
    await act('start', () => api('POST', `/api/tasks/${task.id}/start`, {}), `已把「${task.title}」交给 ${agent?.name || '同事'}，新一轮工作开始了。`);
  }
  async function handleRetry() {
    await act('retry', () => api('POST', `/api/tasks/${task.id}/start`, {}), `已让 ${agent?.name || '同事'} 重新开工。`);
  }
  async function handleCancel() {
    await act('cancel', () => api('POST', `/api/tasks/${task.id}/cancel`, {}), '已经叫停了这一轮，任务回到了待办。');
  }
  async function handleApprove() {
    setBusy('approve');
    setActionError(null);
    try {
      const result = await api<ApproveResponse>('POST', `/api/tasks/${task.id}/approve`, {
        autoStartDependents: autoStartNext && autoStartCandidates.length > 0,
      });
      await refresh();
      let message = diff.hasChanges ? `验收通过，改动已合入 ${task.baseBranch || project.baseBranch}。` : '验收通过，这项任务完成了。';
      if (result.started.length > 0) {
        message = `验收通过${diff.hasChanges ? '并合并' : ''}；已自动让 ${result.started.map((item) => `${item.agentName} 开始「${item.code}」`).join('、')}。`;
      }
      toast(message, 'success');
      if (result.autoStartErrors.length > 0) {
        const note = `验收通过，但自动接力没有启动：${result.autoStartErrors.map((item) => `${item.code}（${item.message}）`).join('；')}`;
        setActionError(note);
        toast(note, 'error');
      }
    } catch (error) {
      const message = errorMessage(error);
      setActionError(message);
      toast(message, 'error');
    } finally {
      setBusy(null);
    }
  }
  async function handleFeedback(event: React.FormEvent) {
    event.preventDefault();
    if (!feedback.trim()) return;
    await act(
      'feedback',
      async () => {
        await api('POST', `/api/tasks/${task.id}/feedback`, { message: feedback });
        setFeedback('');
        setFeedbackOpen(false);
      },
      `修改意见已经交给 ${agent?.name || '同事'}，新一轮工作开始了。`,
    );
  }
  async function handlePickAgent(pickedAgentId: string) {
    const picked = agents.find((a) => a.id === pickedAgentId);
    await act(
      `assign-${pickedAgentId}`,
      async () => {
        await api('PATCH', `/api/tasks/${task.id}`, { assigneeAgentId: pickedAgentId });
        await api('POST', `/api/tasks/${task.id}/start`, {});
      },
      `已把这项任务交给 ${picked?.name || '同事'}，开工了。`,
    );
  }

  async function handleCopySummary() {
    const markdown = buildDeliverySummary({ task, agent, role, project, runs, diff });
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(markdown);
      } else {
        const area = document.createElement('textarea');
        area.value = markdown;
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        const copied = document.execCommand('copy');
        area.remove();
        if (!copied) throw new Error('浏览器不允许写入剪贴板');
      }
      setSummaryCopied(true);
      toast('交付摘要已复制为 Markdown。', 'success');
      window.setTimeout(() => setSummaryCopied(false), 2200);
    } catch (error) {
      toast(`复制失败：${errorMessage(error)}`, 'error');
    }
  }

  async function toggleAcceptance(index: number) {
    if (busy !== null) return;
    const next = new Set(checkedAcceptance);
    if (next.has(index)) next.delete(index);
    else next.add(index);
    await act(
      'acceptance',
      () => api('PATCH', `/api/tasks/${task.id}/acceptance-checks`, { checked: [...next].sort((a, b) => a - b) }),
    );
  }

  function draftFeedbackFromUnchecked() {
    const additions = uncheckedCriteria.map((item) => `- 尚未满足：${item.text}`);
    if (additions.length === 0) return;
    setFeedback((current) => {
      const missing = additions.filter((line) => !current.includes(line));
      return [current.trim(), ...missing].filter(Boolean).join('\n');
    });
    setFeedbackOpen(true);
  }

  async function addReviewComment(input: ReviewCommentInput) {
    return act('review-comment', () => api('POST', `/api/tasks/${task.id}/review-comments`, input));
  }

  async function deleteReviewComment(id: string) {
    return act('review-comment', () => api('DELETE', `/api/review-comments/${id}`));
  }

  function draftInlineComments() {
    const additions = reviewComments.map(
      (comment) => `- 行内意见 ${comment.filePath}:${comment.line}（${comment.side === 'old' ? '旧行' : '新行'}）：${comment.body}`,
    );
    if (additions.length === 0) return;
    setFeedback((current) => {
      const missing = additions.filter((line) => !current.includes(line));
      return [current.trim(), ...missing].filter(Boolean).join('\n');
    });
    setFeedbackOpen(true);
  }
  async function handleArchive() {
    await act('archive', () => api('POST', `/api/tasks/${task.id}/archive`, {}), `已把「${task.code}」收进归档。`);
    navigate('/archive');
  }
  async function handleUnarchive() {
    await act('unarchive', () => api('POST', `/api/tasks/${task.id}/unarchive`, {}), `「${task.code}」已经恢复到任务板。`);
  }

  return (
    <div
      className="page task-page"
      style={species ? ({ '--task-role-accent': species.accent, '--task-role-soft': species.soft } as React.CSSProperties) : undefined}
    >
      <nav className="crumbs" aria-label="面包屑">
        <Link to="/tasks"><ArrowLeft size={14} /> 任务板</Link>
        <ChevronRight size={13} />
        <span>{project.name}</span>
        <ChevronRight size={13} />
        <span>{task.code}</span>
      </nav>

      <header className="task-hero">
        <div className="task-hero-copy">
          <div className="eyebrow">FIELD ASSIGNMENT · {task.code}</div>
          <h1 className="task-title">{task.title}</h1>
          <div className="task-meta">
            <StatusPill status={task.status} pulse={hasActiveRun} />
            {agent && role && species ? (
              <Link to={`/colleagues/${agent.id}`} className="task-owner">
                <AnimalPortrait species={role.species} size={34} />
                <span>
                  <strong>{agent.name}</strong>
                  <small>{species.callName} · {role.title}</small>
                </span>
              </Link>
            ) : (
              <span className="task-no-owner">还没有指定同事</span>
            )}
            <span className="task-meta-item"><CalendarDays size={14} /> {formatDateTime(task.createdAt)} 挂在任务板上</span>
            <span className={`task-meta-item task-priority priority-${task.priority}`}><Flag size={14} /> {priority.label}</span>
          </div>
        </div>

        <div className="task-actions">
          {isArchived ? (
            <div className="task-archived-state">
              <span><Archive size={16} /> 已归档{task.archivedAt ? ` · ${formatDateTime(task.archivedAt)}` : ''}</span>
              <button type="button" className="btn btn-primary" disabled={busy !== null} onClick={handleUnarchive}>
                {busy === 'unarchive' ? <LoaderCircle size={16} className="spin" /> : <ArchiveRestore size={16} />}
                恢复到任务板
              </button>
              <button type="button" className="btn btn-quiet task-copy-summary" disabled={busy !== null} onClick={() => void handleCopySummary()}>
                {summaryCopied ? <Check size={15} /> : <Copy size={15} />}
                {summaryCopied ? '已复制' : '复制交付摘要'}
              </button>
              <span className="task-actions-hint">归档不会删除交付说明、工作记录和 Git 分支。</span>
            </div>
          ) : null}
          {!isArchived && hasUnmetDependencies && (task.status === 'todo' || task.status === 'blocked') ? (
            <div className="task-waiting-deps">
              <Clock3 size={18} />
              <div>
                <strong>还在等前置任务</strong>
                <p>等 {unmetDependencies.map((dependency) => dependency.code).join('、')} 完成并验收后，才能开工。</p>
              </div>
            </div>
          ) : null}
          {!isArchived && task.status === 'todo' && agent && !hasUnmetDependencies ? (
            <>
              <button type="button" className="btn btn-primary btn-large" disabled={busy !== null} onClick={handleStart}>
                {busy === 'start' ? <LoaderCircle size={18} className="spin" /> : <Play size={18} />}
                {runs.length ? `再交给 ${agent.name} 开工` : `交给 ${agent.name} 开工`}
              </button>
              <span className="task-actions-hint">开工后会在独立工作树里进行，不直接改主分支。</span>
            </>
          ) : null}
          {!isArchived && task.status === 'blocked' && agent && !hasUnmetDependencies ? (
            <>
              <button type="button" className="btn btn-primary btn-large" disabled={busy !== null} onClick={handleRetry}>
                {busy === 'retry' ? <LoaderCircle size={18} className="spin" /> : <RotateCcw size={18} />}
                让 {agent.name} 再试一次
              </button>
              <span className="task-actions-hint">上一轮留下的工作区、记录和提交都会保留。</span>
            </>
          ) : null}
          {!isArchived && task.status === 'in_progress' ? (
            <>
              <span className="task-working-label"><span className="live-dot" /> 正在工作</span>
              <button type="button" className="btn btn-quiet btn-stop" disabled={busy !== null} onClick={handleCancel}>
                {busy === 'cancel' ? <LoaderCircle size={16} className="spin" /> : <Square size={15} />} 叫停这一轮
              </button>
              <span className="task-actions-hint">工作记录会实时出现在下方。</span>
            </>
          ) : null}
          {!isArchived && task.status === 'awaiting_review' ? (
            <>
              <button type="button" className="btn btn-primary btn-large" disabled={busy !== null} onClick={handleApprove}>
                {busy === 'approve' ? <LoaderCircle size={18} className="spin" /> : <Check size={18} />}
                {diff.hasChanges ? '验收通过并合并' : '验收通过'}
              </button>
              <button
                type="button"
                className="btn btn-quiet"
                disabled={busy !== null}
                onClick={() => setFeedbackOpen((v) => !v)}
                aria-expanded={feedbackOpen}
              >
                <MessageSquareText size={16} /> 退回修改
              </button>
              <span className="task-actions-hint">
                {diff.hasChanges
                  ? `验收通过后，会把任务分支合入 ${task.baseBranch || project.baseBranch}。`
                  : '这一轮没有文件改动；验收通过会直接标记完成。'}
              </span>
              {autoStartCandidates.length > 0 ? (
                <label className="auto-start-option">
                  <input
                    type="checkbox"
                    checked={autoStartNext}
                    disabled={busy !== null}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setAutoStartNext(checked);
                      try {
                        window.localStorage.setItem('woodland:auto-start-dependents', checked ? '1' : '0');
                        window.localStorage.removeItem('woodland-crew:auto-start-dependents');
                      } catch {
                        /* preference is optional */
                      }
                    }}
                  />
                  <span className="auto-start-copy">
                    <strong>验收后，自动让已就绪的后继任务开工</strong>
                    <small>
                      {autoStartCandidates
                        .map((candidate) => {
                          const assigned = agents.find((item) => item.id === candidate.assigneeAgentId);
                          return `${candidate.code} · ${assigned?.name || '同事'}`;
                        })
                        .join('、')}
                    </small>
                  </span>
                </label>
              ) : null}
            </>
          ) : null}
          {!isArchived && task.status === 'done' ? (
            <div className="task-done-note">
              <span className="task-done-stamp"><Check size={16} /> 已验收</span>
              <span>{task.completedAt ? `${formatDateTime(task.completedAt)} 完成` : '这项任务已经完成'}</span>
            </div>
          ) : null}
          {!isArchived && task.status !== 'in_progress' ? (
            <div className="task-maintenance">
              <button type="button" className="btn btn-quiet task-copy-summary" disabled={busy !== null} onClick={() => void handleCopySummary()}>
                {summaryCopied ? <Check size={15} /> : <Copy size={15} />}
                {summaryCopied ? '已复制' : '复制交付摘要'}
              </button>
              {task.status === 'todo' || task.status === 'blocked' ? (
                <button type="button" className="btn btn-quiet" disabled={busy !== null} onClick={() => openDialog({ type: 'edit-task', taskId: task.id })}>
                  <PencilLine size={15} /> 编辑任务
                </button>
              ) : null}
              <button type="button" className="btn btn-quiet" disabled={busy !== null} onClick={handleArchive}>
                {busy === 'archive' ? <LoaderCircle size={15} className="spin" /> : <Archive size={15} />} 归档
              </button>
            </div>
          ) : null}
        </div>
      </header>

      {actionError ? (
        <div className="task-action-error" role="alert">
          <AlertCircle size={17} />
          <div>
            <strong>这一步没有走通</strong>
            <p>{actionError}</p>
          </div>
          <button type="button" className="text-button" onClick={() => setActionError(null)}>知道了</button>
        </div>
      ) : null}

      {!isArchived && feedbackOpen && task.status === 'awaiting_review' ? (
        <form className="feedback-form" onSubmit={handleFeedback}>
          <div className="feedback-form-heading">
            <div>
              <div className="eyebrow">A NOTE FROM THE KEEPER</div>
              <h2>给 {agent?.name || '同事'} 写一张修改便签</h2>
            </div>
            <button type="button" className="text-button" onClick={() => setFeedbackOpen(false)}>收起</button>
          </div>
          {uncheckedCriteria.length > 0 ? (
            <div className="feedback-draft-row">
              <span>还有 {uncheckedCriteria.length} 项验收标准没有勾选。</span>
              <button type="button" className="text-button" onClick={draftFeedbackFromUnchecked}>写进修改意见</button>
            </div>
          ) : null}
          <textarea
            className="field-textarea feedback-textarea"
            value={feedback}
            onChange={(event) => setFeedback(event.target.value)}
            placeholder="哪里需要再想一想？哪里还缺验收标准？写清楚，它会带着你上一轮的交付继续修改。"
            rows={4}
            autoFocus
          />
          <div className="feedback-form-foot">
            <span>你的意见会和这一轮的交付一起交给 {agent?.name || '同事'}。</span>
            <button type="submit" className="btn btn-primary" disabled={busy !== null || !feedback.trim()}>
              {busy === 'feedback' ? <LoaderCircle size={16} className="spin" /> : <RotateCcw size={16} />}
              交回修改
            </button>
          </div>
        </form>
      ) : null}

      <div className="task-grid">
        <div className="task-content">
          {dependencies.length > 0 ? (
            <section className="paper-sheet dependency-panel">
              <div className="eyebrow">WAITING ON</div>
              <h2>前置任务</h2>
              <p className="dependency-intro">这些任务完成并验收后，「{task.title}」才能开工。</p>
              <ul className="dependency-list">
                {dependencies.map((dependency) => (
                  <li key={dependency.id}>
                    <Link to={`/tasks/${dependency.id}`} className="dependency-link">
                      <span className="dependency-code">{dependency.code}</span>
                      <span className="dependency-title">{dependency.title}</span>
                      <StatusPill status={dependency.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          <section className="paper-sheet task-description">
            <div className="panel-heading">
              <div>
                <div className="eyebrow">THE BRIEF</div>
                <h2>任务说明</h2>
              </div>
              <span className="sheet-number">01</span>
            </div>
            {task.brief.trim() ? <Prose text={task.brief} /> : <p className="muted-note">护林人没有留下额外说明。按标题与验收标准把它做好即可。</p>}
            <div className="acceptance-block">
              <div className="acceptance-heading">
                <h3><CircleDot size={15} /> 验收标准</h3>
                <span>做到这些，才算完成</span>
              </div>
              {task.acceptance.trim() ? (
                task.status === 'awaiting_review' && !isArchived ? (
                  <div className="acceptance-checklist-wrap">
                    <div className="acceptance-progress">
                      已勾选 {checkedAcceptance.size} / {acceptanceList.length} 项
                    </div>
                    <div className="acceptance-checklist" role="group" aria-label="验收清单">
                      {acceptanceList.map((criterion, index) => (
                        <label key={index} className={`acceptance-check ${checkedAcceptance.has(index) ? 'is-checked' : ''}`}>
                          <input
                            type="checkbox"
                            className="acceptance-check-input"
                            checked={checkedAcceptance.has(index)}
                            disabled={busy !== null}
                            onChange={() => void toggleAcceptance(index)}
                          />
                          <span>{criterion}</span>
                        </label>
                      ))}
                    </div>
                    {uncheckedCriteria.length > 0 ? (
                      <button type="button" className="text-button acceptance-draft-button" onClick={draftFeedbackFromUnchecked}>
                        把未勾选的 {uncheckedCriteria.length} 项写进修改意见
                      </button>
                    ) : (
                      <p className="acceptance-all-checked">全部验收标准都已勾选。</p>
                    )}
                  </div>
                ) : task.status === 'done' && checkedAcceptance.size > 0 ? (
                  <ul className="acceptance-readonly" aria-label="验收记录">
                    {acceptanceList.map((criterion, index) => (
                      <li key={index} className={checkedAcceptance.has(index) ? 'is-checked' : ''}>
                        <span className="acceptance-readonly-mark">{checkedAcceptance.has(index) ? <Check size={13} /> : null}</span>
                        <span>{criterion}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <Prose text={task.acceptance} />
                )
              ) : (
                <p className="muted-note">还没有写验收标准。交付时请说明验证依据；你也可以先验收交付说明。</p>
              )}
            </div>
          </section>

          {!isArchived && task.status === 'todo' && !agent ? (
            <Assigner
              agents={assignableAgents}
              roles={roles}
              busy={busy}
              onPick={handlePickAgent}
              onHire={() => openDialog({ type: 'hire' })}
            />
          ) : null}

          <section className="runs-section">
            <div className="panel-heading panel-heading-plain">
              <div>
                <div className="eyebrow">FIELD NOTES · 过程留痕</div>
                <h2>野外记录</h2>
              </div>
              <span className="runs-count">{runs.length ? `${runs.length} 轮工作` : '还没有人动身'}</span>
            </div>
            {runs.length === 0 ? (
              <div className="quiet-empty quiet-empty-large runs-empty">
                <Clock3 size={23} strokeWidth={1.4} />
                <p>开工以后，每一轮工作、每一次思考与动手，都会留在这里。</p>
              </div>
            ) : (
              <div className="runs-stack">
                {[...runs].reverse().map((run, index) => (
                  <RunCard key={run.id} run={run} latest={index === 0} role={role} />
                ))}
              </div>
            )}
          </section>
        </div>

        <aside className="task-aside">
        <DiffPanel
          task={task}
          diff={diff}
          reviewComments={reviewComments}
          canComment={!isArchived && task.status === 'awaiting_review'}
          busy={busy !== null}
          onAddComment={addReviewComment}
          onDeleteComment={deleteReviewComment}
          onDraftComments={draftInlineComments}
        />
          <WorkspaceCard task={task} project={project} />
          {!isArchived && task.status === 'awaiting_review' ? (
            <div className="aside-review-cue">
              <span className="aside-review-mark">验收</span>
              <p>看左边的交付说明，再看右边的差异。没问题就点标题旁的<strong>“验收通过”</strong>；有想法就<strong>退回修改</strong>。</p>
            </div>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
