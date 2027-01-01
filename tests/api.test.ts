import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { diffLineAnchor, parseUnifiedDiff } from '../shared/diff-view';

const root = path.resolve(import.meta.dirname, '..');
let tmp = '';
let repo = '';
let dataDir = '';
let port = 0;
let base = '';
let server: ChildProcess;
let logs = '';
const PLUGIN_TEST_SECRET = 'plugin-env-token-42';

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const address = s.address();
      const p = typeof address === 'object' && address ? address.port : 0;
      s.close(() => resolve(p));
    });
  });
}

async function waitFor<T>(label: string, check: () => Promise<T | null | undefined | false>, ms = 15_000): Promise<T> {
  const started = Date.now();
  let lastError = '';
  while (Date.now() - started < ms) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((r) => setTimeout(r, 60));
  }
  throw new Error(`等待超时：${label}${lastError ? `（${lastError}）` : ''}\n--- server logs ---\n${logs}`);
}

async function api(method: string, url: string, body?: unknown, expected = 200): Promise<any> {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data: any = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  assert.equal(res.status, expected, `${method} ${url} -> ${res.status}: ${text}`);
  return data;
}

function git(args: string[], cwd = repo) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr || r.stdout}`);
  return (r.stdout || '').trim();
}

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'woodland-test-'));
  repo = path.join(tmp, 'repo');
  dataDir = path.join(tmp, 'data');
  fs.cpSync(path.join(root, 'examples', 'forest-notes'), repo, { recursive: true });
  const adaptersDir = path.join(tmp, 'adapters');
  fs.mkdirSync(adaptersDir, { recursive: true });
  fs.writeFileSync(path.join(adaptersDir, 'integration-echo.mjs'), [
    "import crypto from 'node:crypto';",
    'export default {',
    "  descriptor: { id: 'integration-echo-test', label: 'Integration Echo', description: 'test plugin', supportsModel: false, supportsResume: false, capabilities: ['测试'], permissionNote: '仅用于外部适配器集成测试。' },",
    '  probe: (descriptor) => ({ ...descriptor, installed: true, available: true, statusLabel: "测试可用", detail: "integration" }),',
    "  normalizeSettings: (input) => { const prefix = String(input?.prefix ?? '').trim(); if (!prefix) throw new Error('prefix 必填'); return { prefix }; },",
    `  start: (ctx) => ({ cancel() {}, promise: Promise.resolve({ status: "succeeded", exitCode: 0, summary: \`\${ctx.profileSettings?.prefix}:\${crypto.createHash('sha256').update(ctx.profileCredentials?.env?.PLUGIN_TEST_TOKEN || '').digest('hex') === '${createHash('sha256').update(PLUGIN_TEST_SECRET).digest('hex')}' ? 'token-ok' : 'token-bad'}\` }) }),`,
    '};',
  ].join('\n'));
  git(['init', '-q', '-b', 'main'], repo);
  git(['config', 'user.email', 'test@woodland.local'], repo);
  git(['config', 'user.name', 'Woodland Test'], repo);
  git(['add', '.'], repo);
  git(['commit', '-q', '-m', 'init'], repo);
  port = await freePort();
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    cwd: root,
    env: {
      ...process.env,
      OAH_PORT: String(port),
      OAH_DATA_DIR: dataDir,
      OAH_SEED_DEMO: '0',
      OAH_DEMO_DELAY_MS: '25',
      OAH_RUN_TIMEOUT_MS: '20000',
      OAH_BACKUP_AUTO: '0',
      OAH_SCHEDULER_INTERVAL_MS: '1000',
      OAH_ADAPTERS_DIR: adaptersDir,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  server.stdout?.on('data', (chunk) => (logs += chunk.toString()));
  server.stderr?.on('data', (chunk) => (logs += chunk.toString()));
  await waitFor('服务启动', async () => {
    const res = await fetch(`${base}/api/health`);
    return res.ok;
  });
});

after(async () => {
  if (server && !server.killed) {
    server.kill();
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        try {
          server.kill('SIGKILL');
        } catch {}
        resolve();
      }, 2000);
      server.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {}
});

test('首次启动有空数据库、八张岗位卡与运行方式探测', async () => {
  const boot = await api('GET', '/api/bootstrap');
  assert.equal(boot.projects.length, 0);
  assert.equal(boot.roles.length, 8);
  assert.deepEqual(
    boot.roles.map((r: any) => r.species).sort(),
    ['beaver', 'bee', 'bowerbird', 'crow', 'goose', 'owl', 'squirrel', 'woodpecker'],
  );
  assert.ok(boot.runtimes.some((r: any) => r.id === 'demo' && r.available));
  assert.ok(boot.runtimes.some((r: any) => r.id === 'claude'));
  const dsh = boot.runtimes.find((r: any) => r.id === 'dsh');
  assert.equal(dsh.available, true);
  assert.equal(dsh.defaultModel, 'deepseek-flash');
  assert.equal(dsh.supportsModel, true);
  assert.equal(dsh.supportsResume, true);
  assert.ok(dsh.modelOptions.some((o: any) => o.id === 'deepseek-flash' && o.label === 'DeepSeek-V4.1-Flash'));
  assert.equal(boot.app.port, port);
});

test('可以连接 Git 仓库、招募同事、创建任务并走完一次彩排交付与验收合并', async () => {
  const project = await api('POST', '/api/projects', { name: '测试栖息地', repoPath: repo }, 201);
  assert.equal(project.baseBranch, 'main');
  const pausedForManualTests = await api('PATCH', `/api/projects/${project.id}/scheduling-config`, { schedulerPaused: true });
  assert.equal(pausedForManualTests.config.schedulerPaused, true);
  assert.equal('autoDispatchEnabled' in pausedForManualTests.config, false, 'auto-dispatch is always on; there is no toggle');
  const roles = (await api('GET', '/api/roles')) as any[];
  const beaver = roles.find((r) => r.id === 'beaver');
  assert.ok(beaver);
  await api('POST', '/api/projects', { name: '重复的仓库', repoPath: repo }, 409);
  const bad = await api('POST', '/api/projects', { name: '空名字', repoPath: '' }, 400);
  assert.match(bad.error, /Git 仓库路径/);
});

test('完整任务流', async () => {
  const boot = await api('GET', '/api/bootstrap');
  const project = boot.projects[0];
  const beaver = boot.roles.find((r: any) => r.id === 'beaver');
  const agent = await api('POST', `/api/projects/${project.id}/agents`, {
    roleId: beaver.id,
    name: '阿堤',
    runtime: 'demo',
  }, 201);
  assert.equal(agent.runtime, 'demo');

  const task = await api('POST', `/api/projects/${project.id}/tasks`, {
    title: '给林间便签写下第一份交付记录',
    brief: '走通彩排流程。',
    acceptance: '交付记录进入 docs/crew-notes/T-001.md。',
    assigneeAgentId: agent.id,
    priority: 'high',
  }, 201);
  assert.equal(task.code, 'T-001');
  assert.equal(task.status, 'todo');

  const started = await api('POST', `/api/tasks/${task.id}/start`, {}, 202);
  assert.equal(started.seq, 1);
  assert.equal(started.status, 'queued');
  const chatAfterStart = await api('GET', `/api/projects/${project.id}/group-chat`);
  const startNote = chatAfterStart.messages.filter((message: any) => message.kind === 'task_update' && message.taskId === task.id).at(-1);
  assert.ok(startNote, 'the assignee should speak in the group when accepting the task');
  assert.equal(startNote.authorAgentId, agent.id);
  assert.equal(startNote.authorName, '阿堤');
  assert.equal(startNote.authorRoleTitle, '开发工程师');
  assert.match(startNote.body, /我接下了 T-001/);

  const finished = await waitFor('彩排交付完成', async () => {
    const detail = await api('GET', `/api/tasks/${task.id}`);
    return detail.task.status === 'awaiting_review' ? detail : null;
  });
  assert.equal(finished.runs.length, 1);
  assert.equal(finished.runs[0].status, 'succeeded');
  assert.equal(finished.runs[0].runtime, 'demo');
  assert.equal(finished.runs[0].executionSnapshot.profile.id, null, 'an unbound legacy-style agent still gets a run snapshot');
  assert.equal(finished.runs[0].executionSnapshot.profile.adapterId, 'demo');
  assert.equal(finished.runs[0].executionSnapshot.permissions.roleId, beaver.id);
  assert.deepEqual(finished.runs[0].executionSnapshot.permissions.allowedTools, beaver.allowedTools);
  assert.match(finished.runs[0].executionSnapshot.permissions.adapterPolicy, /彩排模式/);
  assert.match(finished.runs[0].summary, /彩排交付完成/);
  assert.ok(finished.runs[0].events.length >= 3);
  assert.ok(finished.runs[0].events.some((e: any) => e.kind === 'tool'));
  assert.equal(finished.diff.files[0].path, 'docs/crew-notes/T-001.md');
  assert.equal(finished.diff.files[0].status, 'added');
  assert.ok(finished.diff.diff.includes('+++ b/docs/crew-notes/T-001.md'));
  assert.ok(finished.diff.additions > 5);
  assert.ok(finished.task.branch.startsWith('oah/t-001-'));
  assert.ok(fs.existsSync(finished.task.worktreePath));
  assert.ok(!fs.existsSync(path.join(repo, 'docs', 'crew-notes', 'T-001.md')), '验收前主分支不应出现交付文件');
  const chatAfterFinish = await api('GET', `/api/projects/${project.id}/group-chat`);
  const finishNote = chatAfterFinish.messages.filter((message: any) => message.kind === 'task_update' && message.taskId === task.id).at(-1);
  assert.equal(finishNote.authorAgentId, agent.id);
  assert.match(finishNote.body, /我完成了 T-001/);
  assert.match(finishNote.body, /彩排交付完成/);

  const feedback = await api('POST', `/api/tasks/${task.id}/feedback`, { message: '请再确认一下记录里的分支信息。' }, 202);
  assert.equal(feedback.seq, 2);
  assert.equal(feedback.trigger, 'feedback');
  const chatAfterFeedback = await api('GET', `/api/projects/${project.id}/group-chat`);
  const feedbackNote = chatAfterFeedback.messages.filter((message: any) => message.kind === 'task_update' && message.taskId === task.id).at(-1);
  assert.equal(feedbackNote.authorAgentId, agent.id);
  assert.match(feedbackNote.body, /我收到修改意见了/);
  const afterFeedback = await waitFor('第二轮彩排交付完成', async () => {
    const detail = await api('GET', `/api/tasks/${task.id}`);
    return detail.task.status === 'awaiting_review' && detail.runs.length === 2 ? detail : null;
  });
  assert.equal(afterFeedback.runs[1].status, 'succeeded');
  assert.equal(afterFeedback.runs[1].feedback, '请再确认一下记录里的分支信息。');
  assert.ok(afterFeedback.runs[1].events.some((e: any) => e.kind === 'system'));
  assert.match(afterFeedback.runs[1].prompt, /【群里的最近发言】/, 'a worker should see the group context when continuing a task');
  assert.match(afterFeedback.runs[1].prompt, /我完成了 T-001/, 'a later run should see the previous role-authored progress note');

  const approved = await api('POST', `/api/tasks/${task.id}/approve`, {});
  assert.equal(approved.task.status, 'done');
  assert.ok(approved.task.mergeCommit);
  assert.ok(fs.existsSync(path.join(repo, 'docs', 'crew-notes', 'T-001.md')), '验收后主分支应有交付文件');
  const log = git(['log', '--oneline', '-5']);
  assert.match(log, /merge: T-001/);
  assert.match(log, /oah: T-001/);
  const branch = git(['branch', '--show-current']);
  assert.equal(branch, 'main');
  assert.equal(git(['status', '--porcelain']), '');
  await api('POST', `/api/tasks/${task.id}/approve`, {}, 409);
});

test('退回修改再开工、取消也能回到正确状态', async () => {
  const boot = await api('GET', '/api/bootstrap');
  const project = boot.projects[0];
  const woodpecker = boot.roles.find((r: any) => r.id === 'woodpecker');
  const agent = await api('POST', `/api/projects/${project.id}/agents`, {
    roleId: woodpecker.id,
    name: '小镰',
    runtime: 'demo',
  }, 201);
  const task = await api('POST', `/api/projects/${project.id}/tasks`, {
    title: '为第一条便签写一个取消彩排',
    assigneeAgentId: agent.id,
  }, 201);
  const wrong = await api('POST', `/api/tasks/${task.id}/feedback`, { message: '还没开始呢' }, 409);
  assert.match(wrong.error, /待验收/);
  await api('POST', `/api/tasks/${task.id}/start`, {}, 202);
  const cancelled = await api('POST', `/api/tasks/${task.id}/cancel`, {});
  assert.equal(cancelled.id, (await api('GET', `/api/tasks/${task.id}`)).runs[0].id);
  const afterCancel = await waitFor('任务取消后回到待办', async () => {
    const detail = await api('GET', `/api/tasks/${task.id}`);
    return detail.task.status === 'todo' && detail.runs[0].status === 'cancelled' ? detail : null;
  });
  assert.match(afterCancel.runs[0].error, /叫停/);
  assert.equal(afterCancel.diff.hasChanges, false);
});

test('岗位图鉴可以编辑，也可以创造自定义岗位；输入错误有可读提示', async () => {
  const raw = await api('PATCH', '/api/roles/beaver', { tagline: '把堤坝一点点筑起来，也把边界守好。' });
  assert.equal(raw.species, 'beaver');
  assert.match(raw.tagline, /边界/);
  const custom = await api('POST', '/api/roles', {
    species: 'beaver',
    title: '前端工程师',
    tagline: '把林地的门面搭建起来。',
    mission: '负责界面实现。',
    deliverables: '界面代码与验证结果',
    boundaries: '不修改后端',
    prompt: '你是一位前端工程师。',
  }, 201);
  assert.equal(custom.isBuiltin, false);
  assert.equal(custom.species, 'beaver');
  await api('POST', '/api/projects', { name: '不存在的仓库', repoPath: path.join(tmp, 'nope') }, 400);
  const bad = await api('POST', '/api/roles', {
    species: 'dragon',
    title: '龙',
    tagline: '会喷火。',
    mission: '守住山洞。',
    deliverables: '金子',
    boundaries: '不吃同事',
    prompt: '你是龙。',
  }, 400);
  assert.match(bad.error, /林地动物/);

  const boot = await api('GET', '/api/bootstrap');
  const project = boot.projects[0];
  const created = await api('POST', `/api/projects/${project.id}/tasks`, { title: '这是一条没有负责人但合法的任务' }, 201);
  await api('POST', `/api/tasks/${created.id}/start`, {}, 409);
  const detail = await api('GET', `/api/tasks/${created.id}`);
  assert.equal(detail.task.assigneeAgentId, null);
  assert.equal(detail.diff.exists, false);
  assert.equal(detail.agent, null);
});

test('前置任务未验收时不能开工；前置完成后可以正常开工并验收', async () => {
  const boot = await api('GET', '/api/bootstrap');
  const project = boot.projects[0];
  const bundle = await api('GET', `/api/projects/${project.id}`);
  const beaver = bundle.agents.find((a: any) => a.name === '阿堤');
  const woodpecker = bundle.agents.find((a: any) => a.name === '小镰');
  assert.ok(beaver && woodpecker);

  const prerequisite = await api('POST', `/api/projects/${project.id}/tasks`, {
    title: '先把基础准备好',
    assigneeAgentId: beaver.id,
  }, 201);
  const dependent = await api('POST', `/api/projects/${project.id}/tasks`, {
    title: '基础准备好之后再做这件事',
    assigneeAgentId: woodpecker.id,
    dependsOn: [prerequisite.id],
  }, 201);
  assert.deepEqual(dependent.dependsOn, [prerequisite.id]);

  const blocked = await api('POST', `/api/tasks/${dependent.id}/start`, {}, 409);
  assert.match(blocked.error, new RegExp(prerequisite.code));
  assert.match(blocked.error, /完成并验收/);

  const selfDependency = await api('PATCH', `/api/tasks/${prerequisite.id}`, { dependsOn: [prerequisite.id] }, 400);
  assert.match(selfDependency.error, /不能.*自己/);
  const cycle = await api('PATCH', `/api/tasks/${prerequisite.id}`, { dependsOn: [dependent.id] }, 400);
  assert.match(cycle.error, /循环/);
  const missing = await api('POST', `/api/projects/${project.id}/tasks`, {
    title: '有一个不存在的依赖',
    dependsOn: ['not-a-real-task'],
  }, 400);
  assert.match(missing.error, /前置任务不存在/);

  await api('POST', `/api/tasks/${prerequisite.id}/start`, {}, 202);
  await waitFor('前置任务完成', async () => {
    const detail = await api('GET', `/api/tasks/${prerequisite.id}`);
    return detail.task.status === 'awaiting_review' ? detail : null;
  });
  await api('POST', `/api/tasks/${prerequisite.id}/approve`, {});

  await api('POST', `/api/tasks/${dependent.id}/start`, {}, 202);
  const finished = await waitFor('依赖任务完成', async () => {
    const detail = await api('GET', `/api/tasks/${dependent.id}`);
    return detail.task.status === 'awaiting_review' ? detail : null;
  });
  assert.equal(finished.task.dependsOn[0], prerequisite.id);
  await api('POST', `/api/tasks/${dependent.id}/approve`, {});
});

test('协调者工具必须使用运行期令牌', async () => {
  const withoutToken = await fetch(`${base}/api/agent-tools/context`);
  assert.equal(withoutToken.status, 401);
  const fakeToken = await fetch(`${base}/api/agent-tools/context`, { headers: { authorization: 'Bearer fake-token' } });
  assert.equal(fakeToken.status, 401);
  const fakeTask = await fetch(`${base}/api/agent-tools/tasks`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer fake-token' },
    body: JSON.stringify({ tasks: [{ title: '不应该被创建' }] }),
  });
  assert.equal(fakeTask.status, 401);
  const fakeDraft = await fetch(`${base}/api/agent-tools/plan-drafts`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer fake-token' },
    body: JSON.stringify({ title: '不应该被提交', tasks: [{ title: '不能创建' }] }),
  });
  assert.equal(fakeDraft.status, 401);
  const fakeConfirmation = await fetch(`${base}/api/agent-tools/confirmations`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer fake-token' },
    body: JSON.stringify({ question: '不应该被创建' }),
  });
  assert.equal(fakeConfirmation.status, 401);
  const fakeAccept = await fetch(`${base}/api/agent-tools/tasks/T-001/accept`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer fake-token' },
    body: JSON.stringify({}),
  });
  assert.equal(fakeAccept.status, 401);
  const fakeTestRun = await fetch(`${base}/api/agent-tools/tests/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer fake-token' },
    body: '{}',
  });
  assert.equal(fakeTestRun.status, 401);
});

test('自动开工无需开关；验收后由调度器自动接续后继任务', async () => {
  const boot = await api('GET', '/api/bootstrap');
  const project = boot.projects[0];
  assert.equal('autoDispatchEnabled' in project, false);
  const bundle = await api('GET', `/api/projects/${project.id}`);
  const beaver = bundle.agents.find((a: any) => a.name === '阿堤');
  const woodpecker = bundle.agents.find((a: any) => a.name === '小镰');
  assert.ok(beaver && woodpecker);

  const scheduled = await api('GET', `/api/projects/${project.id}/scheduling`);
  assert.equal('autoDispatchEnabled' in scheduled.config, false);
  assert.equal(scheduled.config.schedulerPaused, true, 'the manual test fixture starts paused');
  await api('PATCH', `/api/projects/${project.id}/scheduling-config`, { schedulerPaused: false });
  const create = (title: string, assigneeAgentId: string, dependsOn: string[] = []) =>
    api('POST', `/api/projects/${project.id}/tasks`, { title, assigneeAgentId, dependsOn }, 201);

  const parent = await create('自动开工：前置任务', beaver.id);
  assert.equal(parent.status, 'in_progress', 'an assigned ready task starts without any toggle');
  const child = await create('自动开工：后继任务', woodpecker.id, [parent.id]);
  assert.equal(child.status, 'todo');
  await waitFor('自动开工的前置任务待验收', async () => {
    const detail = await api('GET', `/api/tasks/${parent.id}`);
    return detail.task.status === 'awaiting_review' ? detail : null;
  });
  const approved = await api('POST', `/api/tasks/${parent.id}/approve`, {});
  assert.equal(approved.task.status, 'done');
  assert.ok(approved.started.some((item: any) => item.id === child.id), 'approval dispatches the ready successor immediately');
  await waitFor('自动开工的后继任务待验收', async () => {
    const detail = await api('GET', `/api/tasks/${child.id}`);
    return detail.task.status === 'awaiting_review' ? detail : null;
  });
  assert.equal((await api('GET', `/api/tasks/${child.id}`)).task.status, 'awaiting_review', 'automatic dispatch never auto accepts');
  await api('POST', `/api/tasks/${child.id}/approve`, {});

  await api('PATCH', `/api/projects/${project.id}/scheduling-config`, { schedulerPaused: true });
  const pausedTask = await create('暂停时不开工的任务', beaver.id);
  assert.equal(pausedTask.status, 'todo');
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.equal((await api('GET', `/api/tasks/${pausedTask.id}`)).task.status, 'todo', 'paused scheduling stops automatic starts');
  await api('PATCH', `/api/projects/${project.id}/scheduling-config`, { schedulerPaused: false });
  await waitFor('恢复调度后任务自动开工', async () => {
    const detail = await api('GET', `/api/tasks/${pausedTask.id}`);
    return detail.runs.length >= 1 ? detail : null;
  });
  await waitFor('恢复调度后任务待验收', async () => {
    const detail = await api('GET', `/api/tasks/${pausedTask.id}`);
    return detail.task.status === 'awaiting_review' ? detail : null;
  });
  await api('PATCH', `/api/projects/${project.id}/scheduling-config`, { schedulerPaused: true });
  await api('POST', `/api/tasks/${pausedTask.id}/approve`, {});
});

test('岗位有默认工具白名单与沙箱策略，修改会持久化', async () => {
  const boot = await api('GET', '/api/bootstrap');
  const goose = boot.roles.find((role: any) => role.id === 'goose');
  const beaver = boot.roles.find((role: any) => role.id === 'beaver');
  assert.ok(goose && beaver);
  assert.deepEqual(goose.allowedTools, ['read', 'shell']);
  assert.equal(goose.sandboxMode, 'read-only');
  assert.ok(beaver.allowedTools.includes('write'));
  assert.ok(beaver.allowedTools.includes('test'));
  assert.equal(beaver.sandboxMode, 'workspace-write');
  assert.ok(boot.roles.filter((role: any) => role.isBuiltin).every((role: any) => role.sandboxMode !== 'danger-full-access'));

  const created = await api('POST', '/api/roles', {
    species: 'crow',
    title: '权限试验岗',
    tagline: '看看边界是否生效。',
    mission: '验证角色工具白名单。',
    deliverables: '一份说明',
    boundaries: '不越出工作区',
    prompt: '按角色说明工作。',
  }, 201);
  assert.deepEqual(created.allowedTools, ['read', 'web']);
  assert.equal(created.sandboxMode, 'read-only');

  const updated = await api('PATCH', `/api/roles/${created.id}`, {
    allowedTools: ['read', 'write', 'test', 'test'],
    sandboxMode: 'workspace-write',
  });
  assert.deepEqual(updated.allowedTools, ['read', 'write', 'test']);
  assert.equal(updated.sandboxMode, 'workspace-write');
  const refreshed = await api('GET', '/api/bootstrap');
  const persisted = refreshed.roles.find((role: any) => role.id === created.id);
  assert.deepEqual(persisted.allowedTools, ['read', 'write', 'test']);
  assert.equal(persisted.sandboxMode, 'workspace-write');

  const invalid = await api('PATCH', `/api/roles/${created.id}`, { sandboxMode: 'yolo' }, 400);
  assert.ok(invalid.error);
});

test('任务可以编辑标题、说明、急缓、负责人和前置依赖', async () => {
  const boot = await api('GET', '/api/bootstrap');
  const project = boot.projects[0];
  const bundle = await api('GET', `/api/projects/${project.id}`);
  const beaver = bundle.agents.find((a: any) => a.name === '阿堤');
  const woodpecker = bundle.agents.find((a: any) => a.name === '小镰');
  assert.ok(beaver && woodpecker);

  const task = await api('POST', `/api/projects/${project.id}/tasks`, {
    title: '编辑前的标题',
    brief: '旧的说明',
    acceptance: '旧的验收标准',
    priority: 'low',
    assigneeAgentId: beaver.id,
  }, 201);
  const prerequisite = await api('POST', `/api/projects/${project.id}/tasks`, { title: '编辑测试的前置任务' }, 201);
  const updated = await api('PATCH', `/api/tasks/${task.id}`, {
    title: '编辑后的标题',
    brief: '新的说明',
    acceptance: '新的验收标准',
    priority: 'high',
    assigneeAgentId: woodpecker.id,
    dependsOn: [prerequisite.id],
  });
  assert.equal(updated.title, '编辑后的标题');
  assert.equal(updated.brief, '新的说明');
  assert.equal(updated.acceptance, '新的验收标准');
  assert.equal(updated.priority, 'high');
  assert.equal(updated.assigneeAgentId, woodpecker.id);
  assert.deepEqual(updated.dependsOn, [prerequisite.id]);
  assert.equal((await api('GET', `/api/tasks/${task.id}`)).task.title, '编辑后的标题');
});

test('归档任务不会出现在活动任务里，不能开工或验收，恢复后可以继续', async () => {
  const boot = await api('GET', '/api/bootstrap');
  const project = boot.projects[0];
  const bundle = await api('GET', `/api/projects/${project.id}`);
  const beaver = bundle.agents.find((a: any) => a.name === '阿堤');
  assert.ok(beaver);

  const task = await api('POST', `/api/projects/${project.id}/tasks`, {
    title: '先收进归档再恢复的任务',
    assigneeAgentId: beaver.id,
  }, 201);
  const archived = await api('POST', `/api/tasks/${task.id}/archive`, {});
  assert.ok(archived.archivedAt);
  let afterArchive = await api('GET', `/api/projects/${project.id}`);
  assert.equal(afterArchive.tasks.some((item: any) => item.id === task.id), false);
  assert.equal(afterArchive.archivedTasks.some((item: any) => item.id === task.id), true);
  const blockedStart = await api('POST', `/api/tasks/${task.id}/start`, {}, 409);
  assert.match(blockedStart.error, /归档/);
  const blockedEdit = await api('PATCH', `/api/tasks/${task.id}`, { title: '归档里不应被修改' }, 409);
  assert.match(blockedEdit.error, /归档/);
  const archivedAgain = await api('POST', `/api/tasks/${task.id}/archive`, {}, 409);
  assert.match(archivedAgain.error, /已经在归档/);

  const restored = await api('POST', `/api/tasks/${task.id}/unarchive`, {});
  assert.equal(restored.archivedAt, null);
  afterArchive = await api('GET', `/api/projects/${project.id}`);
  assert.equal(afterArchive.tasks.some((item: any) => item.id === task.id), true);
  assert.equal(afterArchive.archivedTasks.some((item: any) => item.id === task.id), false);

  await api('POST', `/api/tasks/${task.id}/start`, {}, 202);
  await waitFor('归档恢复任务完成', async () => {
    const detail = await api('GET', `/api/tasks/${task.id}`);
    return detail.task.status === 'awaiting_review' ? detail : null;
  });
  await api('POST', `/api/tasks/${task.id}/archive`, {});
  const blockedApprove = await api('POST', `/api/tasks/${task.id}/approve`, {}, 409);
  assert.match(blockedApprove.error, /归档/);
  const blockedFeedback = await api('POST', `/api/tasks/${task.id}/feedback`, { message: '归档里不能退回修改' }, 409);
  assert.match(blockedFeedback.error, /归档/);
  await api('POST', `/api/tasks/${task.id}/unarchive`, {});
  await api('POST', `/api/tasks/${task.id}/approve`, {});

  const prerequisite = await api('POST', `/api/projects/${project.id}/tasks`, { title: '归档前要保护的前置任务' }, 201);
  const dependent = await api('POST', `/api/projects/${project.id}/tasks`, { title: '还依赖着它的任务', dependsOn: [prerequisite.id] }, 201);
  const blockedByDependent = await api('POST', `/api/tasks/${prerequisite.id}/archive`, {}, 409);
  assert.match(blockedByDependent.error, new RegExp(dependent.code));
});

test('用量统计按同事和模型汇总真实运行，数字和运行列表一致', async () => {
  const boot = await api('GET', '/api/bootstrap');
  const project = boot.projects[0];
  const before = await api('GET', `/api/projects/${project.id}/usage`);
  assert.ok(before.totals.runs > 0);
  assert.equal(
    before.totals.runs,
    before.totals.succeeded + before.totals.failed + before.totals.cancelled + before.totals.running,
  );
  assert.ok(before.totals.durationMs > 0);
  assert.ok(before.totals.numTurns >= 0);
  assert.equal(before.totals.costAvailableRuns, 0);
  assert.equal(before.totals.costUsd, 0);
  assert.ok(before.byAgent.some((agent: any) => agent.name === '阿堤' && agent.runs > 0));
  assert.ok(before.byModel.length >= 1);
  assert.equal(
    before.byModel.reduce((sum: number, model: any) => sum + model.runs, 0),
    before.totals.runs,
  );
  assert.ok(before.recentRuns.length <= 15);
  assert.ok(before.recentRuns.every((run: any) => typeof run.taskCode === 'string' && typeof run.agentName === 'string'));
  assert.ok(Array.isArray(before.daily));
  assert.equal(before.daily.reduce((sum: number, day: any) => sum + day.runs, 0), before.totals.runs);
  assert.ok(before.daily.every((day: any) => /^\d{4}-\d{2}-\d{2}$/.test(day.date)));

  const bundle = await api('GET', `/api/projects/${project.id}`);
  const beaver = bundle.agents.find((a: any) => a.name === '阿堤');
  const task = await api('POST', `/api/projects/${project.id}/tasks`, { title: '用量统计测试运行', assigneeAgentId: beaver.id }, 201);
  await api('POST', `/api/tasks/${task.id}/start`, {}, 202);
  await waitFor('用量测试任务完成', async () => {
    const detail = await api('GET', `/api/tasks/${task.id}`);
    return detail.task.status === 'awaiting_review' ? detail : null;
  });
  await api('POST', `/api/tasks/${task.id}/approve`, {});
  const after = await api('GET', `/api/projects/${project.id}/usage`);
  assert.equal(after.totals.runs, before.totals.runs + 1);
  assert.equal(after.totals.succeeded, before.totals.succeeded + 1);
  assert.equal(after.byAgent.find((agent: any) => agent.name === '阿堤').runs, before.byAgent.find((agent: any) => agent.name === '阿堤').runs + 1);
  assert.equal(after.recentRuns[0].taskCode, task.code);
  assert.equal(after.recentRuns[0].status, 'succeeded');
  assert.equal(after.daily.reduce((sum: number, day: any) => sum + day.runs, 0), after.totals.runs);
  const today = new Date();
  const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  assert.ok(after.daily.some((day: any) => day.date === todayKey && day.runs > 0));
});

test('用量可以按时间范围筛选，月度预算能保存并触发告警', async () => {
  const boot = await api('GET', '/api/bootstrap');
  const project = boot.projects[0];
  const base = `/api/projects/${project.id}/usage`;
  const before = await api('GET', base);
  assert.ok(before.totals.runs > 0);
  assert.ok(before.thisMonth.runs > 0);
  assert.equal(typeof before.budget.alerts, 'object');
  assert.equal(before.budget.runsLimit, null);

  const future = new Date(Date.now() + 86_400_000).toISOString();
  const futureReport = await api('GET', `${base}?from=${encodeURIComponent(future)}`);
  assert.equal(futureReport.totals.runs, 0);
  assert.equal(futureReport.recentRuns.length, 0);
  assert.equal(futureReport.thisMonth.runs, before.thisMonth.runs);
  const wideReport = await api('GET', `${base}?from=${encodeURIComponent('2000-01-01T00:00:00.000Z')}&to=${encodeURIComponent(future)}`);
  assert.equal(wideReport.totals.runs, before.totals.runs);
  const badRange = await api('GET', `${base}?from=not-a-date`, undefined, 400);
  assert.match(badRange.error, /不是有效的时间/);

  const limit = Math.max(1, before.thisMonth.runs);
  const updated = await api('PATCH', `/api/projects/${project.id}/budget`, {
    budgetRuns: limit,
    budgetTokens: 1_000_000,
    budgetCostUsd: 25,
  });
  assert.equal(updated.budgetRuns, limit);
  assert.equal(updated.budgetTokens, 1_000_000);
  assert.equal(updated.budgetCostUsd, 25);
  const withBudget = await api('GET', base);
  assert.equal(withBudget.budget.runsLimit, limit);
  assert.equal(withBudget.budget.tokensLimit, 1_000_000);
  assert.ok(withBudget.budget.alerts.some((alert: any) => alert.metric === 'runs' && alert.level === 'over'));
  const refreshed = await api('GET', '/api/bootstrap');
  assert.equal(refreshed.projects[0].budgetRuns, limit);
  const invalidBudget = await api('PATCH', `/api/projects/${project.id}/budget`, { budgetRuns: -1 }, 400);
  assert.ok(invalidBudget.error);

  const cleared = await api('PATCH', `/api/projects/${project.id}/budget`, { budgetRuns: null, budgetTokens: null, budgetCostUsd: null });
  assert.equal(cleared.budgetRuns, null);
  const afterClear = await api('GET', base);
  assert.deepEqual(afterClear.budget.alerts, []);
});

test('同事可以离职并重新邀请，未完成任务会拦住离职', async () => {
  const boot = await api('GET', '/api/bootstrap');
  const project = boot.projects[0];
  const beaverRole = boot.roles.find((role: any) => role.species === 'beaver');
  const agent = await api('POST', `/api/projects/${project.id}/agents`, {
    roleId: beaverRole.id,
    name: '离职测试员',
    runtime: 'demo',
  }, 201);
  assert.equal(agent.retiredAt, null);

  const task = await api('POST', `/api/projects/${project.id}/tasks`, {
    title: '离职前要处理的待办',
    assigneeAgentId: agent.id,
  }, 201);
  const blocked = await api('POST', `/api/agents/${agent.id}/retire`, {}, 409);
  assert.ok(blocked.error.includes(task.code));

  const bundle = await api('GET', `/api/projects/${project.id}`);
  const other = bundle.agents.find((candidate: any) => candidate.name === '阿堤' && !candidate.retiredAt);
  await api('PATCH', `/api/tasks/${task.id}`, { assigneeAgentId: other.id });

  const archivedTask = await api('POST', `/api/projects/${project.id}/tasks`, {
    title: '归档里的未完成待办',
    assigneeAgentId: agent.id,
  }, 201);
  await api('POST', `/api/tasks/${archivedTask.id}/archive`, {});

  const retired = await api('POST', `/api/agents/${agent.id}/retire`, {});
  assert.ok(retired.retiredAt);
  const afterBundle = await api('GET', `/api/projects/${project.id}`);
  assert.ok(afterBundle.agents.find((candidate: any) => candidate.id === agent.id).retiredAt);
  assert.equal((await api('GET', `/api/agents/${agent.id}`)).agent.retiredAt, retired.retiredAt);

  const blockedAssign = await api('POST', `/api/projects/${project.id}/tasks`, {
    title: '不能交给已离职同事',
    assigneeAgentId: agent.id,
  }, 400);
  assert.match(blockedAssign.error, /已经离开林地/);
  const unassigned = await api('POST', `/api/projects/${project.id}/tasks`, { title: '也不应能改派给已离职同事' }, 201);
  const blockedReassign = await api('PATCH', `/api/tasks/${unassigned.id}`, { assigneeAgentId: agent.id }, 400);
  assert.match(blockedReassign.error, /已经离开林地/);

  await api('POST', `/api/tasks/${archivedTask.id}/unarchive`, {});
  const blockedStart = await api('POST', `/api/tasks/${archivedTask.id}/start`, {}, 409);
  assert.match(blockedStart.error, /离开林地/);
  await api('POST', `/api/agents/${agent.id}/retire`, {}, 409);

  const restored = await api('POST', `/api/agents/${agent.id}/reinstate`, {});
  assert.equal(restored.retiredAt, null);
  await api('POST', `/api/agents/${agent.id}/reinstate`, {}, 409);
  await api('GET', `/api/agents/${agent.id}`, undefined).then((detail: any) => assert.equal(detail.agent.retiredAt, null));
  await api('POST', `/api/tasks/${archivedTask.id}/start`, {}, 202);
  await waitFor('重新邀请后的离职测试任务完成', async () => {
    const detail = await api('GET', `/api/tasks/${archivedTask.id}`);
    return detail.task.status === 'awaiting_review' ? detail : null;
  });
  await api('POST', `/api/tasks/${archivedTask.id}/approve`, {});
  const reassigned = await api('PATCH', `/api/tasks/${unassigned.id}`, { assigneeAgentId: agent.id });
  assert.equal(reassigned.assigneeAgentId, agent.id);
});

test('扩展物种可以创建自定义岗位，但不会自动多出内置岗位', async () => {
  const boot = await api('GET', '/api/bootstrap');
  const project = boot.projects[0];
  const builtinBefore = boot.roles.filter((role: any) => role.isBuiltin).length;
  assert.equal(builtinBefore, 8);
  assert.equal(boot.roles.some((role: any) => role.species === 'fox'), false);

  const fox = await api('POST', '/api/roles', {
    species: 'fox',
    title: '野狐观察员',
    tagline: '先看清风向，再轻轻落步。',
    mission: '观察项目里容易忽略的变化，把线索整理给同伴。',
    deliverables: '观察记录\n值得继续追的线索',
    boundaries: '不修改业务代码\n不替同事做验收决定',
    prompt: '先读上下文，再写下观察和下一步建议。',
  }, 201);
  assert.equal(fox.species, 'fox');
  assert.equal(fox.isBuiltin, false);
  assert.deepEqual(fox.allowedTools, ['read']);
  assert.equal(fox.sandboxMode, 'read-only');

  const after = await api('GET', '/api/bootstrap');
  assert.equal(after.roles.filter((role: any) => role.isBuiltin).length, builtinBefore);
  assert.equal(after.roles.some((role: any) => role.id === fox.id), true);

  const agent = await api('POST', `/api/projects/${project.id}/agents`, {
    roleId: fox.id,
    name: '阿狸',
    runtime: 'demo',
  }, 201);
  assert.equal((await api('GET', `/api/agents/${agent.id}`)).role.species, 'fox');
});

test('备份可以创建、下载、恢复，恢复前会自动留一份快照', async () => {
  const boot = await api('GET', '/api/bootstrap');
  const reportBefore = await api('GET', '/api/backups');
  assert.equal(reportBefore.autoEnabled, false);
  assert.equal(reportBefore.backups.length, 0);

  const manual = await api('POST', '/api/backups', {}, 201);
  assert.equal(manual.kind, 'manual');
  assert.equal(manual.valid, true);
  assert.ok(manual.counts.tasks > 0);
  assert.ok(manual.sizeBytes > 0);
  const listed = await api('GET', '/api/backups');
  assert.ok(listed.backups.some((item: any) => item.name === manual.name && item.kind === 'manual'));

  const download = await fetch(`${base}/api/backups/${encodeURIComponent(manual.name)}/download`);
  assert.equal(download.status, 200);
  const bytes = Buffer.from(await download.arrayBuffer());
  assert.equal(bytes.subarray(0, 16).toString('utf8'), 'SQLite format 3\u0000');
  assert.equal(bytes.length, manual.sizeBytes);

  const markerRole = await api('POST', '/api/roles', {
    species: 'fox',
    title: '备份之后才出现的岗位',
    tagline: '这份记录应该被恢复操作撤销。',
    mission: '作为恢复测试的标记。',
    deliverables: '一条标记记录',
    boundaries: '不修改真实代码',
    prompt: '只用于备份恢复测试。',
  }, 201);
  assert.ok((await api('GET', '/api/bootstrap')).roles.some((role: any) => role.id === markerRole.id));

  const restored = await api('POST', `/api/backups/${encodeURIComponent(manual.name)}/restore`, {});
  assert.equal(restored.restored.name, manual.name);
  assert.equal(restored.safetyBackup.kind, 'pre-restore');
  assert.equal(restored.safetyBackup.counts.roles, manual.counts.roles + 1);
  const afterRestore = await api('GET', '/api/bootstrap');
  assert.equal(afterRestore.roles.some((role: any) => role.id === markerRole.id), false);
  assert.equal(afterRestore.projects[0].id, boot.projects[0].id);
  const reportAfter = await api('GET', '/api/backups');
  assert.ok(reportAfter.backups.some((item: any) => item.name === restored.safetyBackup.name));
  await api('POST', `/api/backups/${encodeURIComponent(manual.name)}/restore`, {}, 200);
  const afterSecond = await api('GET', '/api/backups');
  assert.equal(afterSecond.backups.filter((item: any) => item.kind === 'pre-restore').length, 2);

  const badDownload = await fetch(`${base}/api/backups/not-a-backup/download`);
  assert.equal(badDownload.status, 400);
  await api('DELETE', `/api/backups/${encodeURIComponent(restored.safetyBackup.name)}`);
  assert.equal((await api('GET', '/api/backups')).backups.some((item: any) => item.name === restored.safetyBackup.name), false);
});

test('项目可以保存受控测试命令与依赖安装方式，并拒绝非法设置', async () => {
  const boot = await api('GET', '/api/bootstrap');
  const project = boot.projects[0];
  assert.equal(project.testCommand, 'npm test');
  assert.equal(project.testInstall, 'auto');
  const updated = await api('PATCH', `/api/projects/${project.id}/test-settings`, {
    testCommand: 'pnpm run build && pnpm test',
    testInstall: 'pnpm-frozen',
  });
  assert.equal(updated.testCommand, 'pnpm run build && pnpm test');
  assert.equal(updated.testInstall, 'pnpm-frozen');
  const refreshed = await api('GET', '/api/bootstrap');
  assert.equal(refreshed.projects[0].testCommand, 'pnpm run build && pnpm test');
  assert.equal((await api('GET', `/api/projects/${project.id}`)).project.testInstall, 'pnpm-frozen');
  const multiline = await api('PATCH', `/api/projects/${project.id}/test-settings`, {
    testCommand: 'npm test\nwhoami',
    testInstall: 'auto',
  }, 400);
  assert.match(multiline.error, /一行/);
  const unknownMode = await api('PATCH', `/api/projects/${project.id}/test-settings`, {
    testCommand: 'npm test',
    testInstall: 'curl-pipe-bash',
  }, 400);
  assert.ok(unknownMode.error);
  const restored = await api('PATCH', `/api/projects/${project.id}/test-settings`, { testCommand: 'npm test', testInstall: 'auto' });
  assert.equal(restored.testCommand, 'npm test');
  assert.equal(restored.testInstall, 'auto');
});

test('可以查看工作树占用并清理已验收工作树，历史差异仍然可读', async () => {
  const boot = await api('GET', '/api/bootstrap');
  const project = boot.projects[0];
  const report = await api('GET', `/api/projects/${project.id}/workspaces`);
  assert.ok(report.worktreeCount > 0);
  assert.ok(report.cleanableCount > 0);
  assert.ok(report.totalBytes > 0);
  const target = report.items.find((item: any) => item.cleanable);
  const before = await api('GET', `/api/tasks/${target.taskId}`);
  const cleanup = await api('POST', `/api/projects/${project.id}/workspaces/cleanup`, {});
  assert.ok(cleanup.cleaned.some((item: any) => item.taskId === target.taskId));
  assert.ok(cleanup.freedBytes > 0);
  assert.equal(cleanup.failed.length, 0);
  const afterReport = await api('GET', `/api/projects/${project.id}/workspaces`);
  assert.equal(afterReport.items.some((item: any) => item.taskId === target.taskId), false);
  assert.equal(afterReport.worktreeCount, report.worktreeCount - cleanup.cleaned.length);
  const after = await api('GET', `/api/tasks/${target.taskId}`);
  assert.equal(after.task.worktreePath, null);
  assert.equal(after.diff.exists, before.diff.exists);
  assert.equal(after.diff.diff, before.diff.diff);
  assert.deepEqual(after.diff.files, before.diff.files);
  const again = await api('POST', `/api/projects/${project.id}/workspaces/cleanup`, {});
  assert.equal(again.cleaned.length, 0);
});

test('验收清单可以逐项勾选，修改标准或重新开工后会重置', async () => {
  const boot = await api('GET', '/api/bootstrap');
  const project = boot.projects[0];
  const bundle = await api('GET', `/api/projects/${project.id}`);
  const worker = bundle.agents.find((agent: any) => agent.runtime === 'demo' && !agent.retiredAt);
  assert.ok(worker, 'a demo worker should be available');
  const task = await api('POST', `/api/projects/${project.id}/tasks`, {
    title: '验收清单勾选测试',
    acceptance: '第一条可勾选\n- 第二条可勾选\n3. 第三条可勾选',
    assigneeAgentId: worker.id,
  }, 201);
  await api('POST', `/api/tasks/${task.id}/start`, {}, 202);
  await waitFor('验收清单测试任务待验收', async () => {
    const detail = await api('GET', `/api/tasks/${task.id}`);
    return detail.task.status === 'awaiting_review' ? detail : null;
  });
  let detail = await api('GET', `/api/tasks/${task.id}`);
  assert.deepEqual(detail.task.acceptanceChecks, []);
  const marked = await api('PATCH', `/api/tasks/${task.id}/acceptance-checks`, { checked: [2, 0, 0, 99] });
  assert.deepEqual(marked.acceptanceChecks, [0, 2]);
  detail = await api('GET', `/api/tasks/${task.id}`);
  assert.deepEqual(detail.task.acceptanceChecks, [0, 2]);

  const edited = await api('PATCH', `/api/tasks/${task.id}`, { acceptance: '新的标准 A\n新的标准 B' });
  assert.deepEqual(edited.acceptanceChecks, []);
  await api('PATCH', `/api/tasks/${task.id}/acceptance-checks`, { checked: [1] });
  await api('POST', `/api/tasks/${task.id}/feedback`, { message: '请按新标准重做。' }, 202);
  await waitFor('验收清单测试第二轮待验收', async () => {
    const current = await api('GET', `/api/tasks/${task.id}`);
    return current.task.status === 'awaiting_review' && current.runs.length === 2 ? current : null;
  });
  detail = await api('GET', `/api/tasks/${task.id}`);
  assert.deepEqual(detail.task.acceptanceChecks, []);
  await api('PATCH', `/api/tasks/${task.id}/acceptance-checks`, { checked: [1, 0] });
  await api('POST', `/api/tasks/${task.id}/approve`, {});
  detail = await api('GET', `/api/tasks/${task.id}`);
  assert.equal(detail.task.status, 'done');
  assert.deepEqual(detail.task.acceptanceChecks, [0, 1]);
});

test('行内意见绑定到具体差异行，退回重做后由新一轮接管', async () => {
  const boot = await api('GET', '/api/bootstrap');
  const project = boot.projects[0];
  const bundle = await api('GET', `/api/projects/${project.id}`);
  const worker = bundle.agents.find((agent: any) => agent.runtime === 'demo' && !agent.retiredAt);
  assert.ok(worker);
  const task = await api('POST', `/api/projects/${project.id}/tasks`, {
    title: '行内意见测试',
    assigneeAgentId: worker.id,
  }, 201);
  await api('POST', `/api/tasks/${task.id}/start`, {}, 202);
  let detail = await waitFor('行内意见测试第一轮待验收', async () => {
    const current = await api('GET', `/api/tasks/${task.id}`);
    return current.task.status === 'awaiting_review' ? current : null;
  });
  const firstAnchor = parseUnifiedDiff(detail.diff.diff).map(diffLineAnchor).find(Boolean);
  assert.ok(firstAnchor, 'the demo delivery should have a reviewable line');
  const comment = await api('POST', `/api/tasks/${task.id}/review-comments`, {
    ...firstAnchor,
    body: '这一行请再解释一下。',
  }, 201);
  assert.equal(comment.taskId, task.id);
  assert.equal(comment.runId, detail.runs[0].id);
  detail = await api('GET', `/api/tasks/${task.id}`);
  assert.equal(detail.reviewComments.length, 1);
  assert.equal(detail.reviewComments[0].body, '这一行请再解释一下。');
  const invalid = await api('POST', `/api/tasks/${task.id}/review-comments`, {
    ...firstAnchor,
    line: firstAnchor.line + 99_999,
    body: '不存在的行。',
  }, 400);
  assert.match(invalid.error, /不在当前交付的差异里/);
  await api('DELETE', `/api/review-comments/${comment.id}`);
  assert.equal((await api('GET', `/api/tasks/${task.id}`)).reviewComments.length, 0);
  await api('POST', `/api/tasks/${task.id}/review-comments`, { ...firstAnchor, body: '请把这段写清楚。' }, 201);

  await api('POST', `/api/tasks/${task.id}/feedback`, { message: '请按行内意见调整。' }, 202);
  detail = await waitFor('行内意见测试第二轮待验收', async () => {
    const current = await api('GET', `/api/tasks/${task.id}`);
    return current.task.status === 'awaiting_review' && current.runs.length === 2 ? current : null;
  });
  assert.deepEqual(detail.reviewComments, []);
  const secondAnchor = parseUnifiedDiff(detail.diff.diff).map(diffLineAnchor).find(Boolean);
  assert.ok(secondAnchor);
  const secondComment = await api('POST', `/api/tasks/${task.id}/review-comments`, { ...secondAnchor, body: '第二轮可以了。' }, 201);
  await api('POST', `/api/tasks/${task.id}/approve`, {});
  detail = await api('GET', `/api/tasks/${task.id}`);
  assert.equal(detail.reviewComments.length, 1);
  assert.equal(detail.reviewComments[0].id, secondComment.id);
  const blockedDelete = await api('DELETE', `/api/review-comments/${secondComment.id}`, undefined, 409);
  assert.match(blockedDelete.error, /待验收/);
  const blockedAdd = await api('POST', `/api/tasks/${task.id}/review-comments`, { ...secondAnchor, body: '不能再写了。' }, 409);
  assert.match(blockedAdd.error, /待验收/);
});

test('系统诊断汇总 Node、运行方式、数据库、备份、WSL 与磁盘状态', async () => {
  const report = await api('GET', '/api/diagnostics');
  assert.equal(report.nodeVersion, process.version);
  assert.ok(report.generatedAt);
  assert.ok(report.dataDir);
  const ids = report.checks.map((check: any) => check.id);
  for (const id of ['node', 'runtime-dsh', 'runtime-claude', 'database', 'backups', 'data-dir', 'disk', 'wsl-node', 'wsl-pnpm']) {
    assert.ok(ids.includes(id), `diagnostics should include ${id}`);
  }
  assert.equal(report.checks.find((check: any) => check.id === 'node').status, 'ok');
  assert.equal(report.checks.find((check: any) => check.id === 'database').status, 'ok');
  assert.equal(report.checks.find((check: any) => check.id === 'runtime-dsh').status, 'ok');
  assert.ok(['ok', 'warn', 'info'].includes(report.checks.find((check: any) => check.id === 'wsl-node').status));
  for (const check of report.checks) {
    assert.ok(check.label);
    assert.ok(check.detail);
    assert.ok(['ok', 'warn', 'error', 'info'].includes(check.status));
  }
});

test('空林地可以按需生成示例项目预览并复用同一份示例', async () => {
  const first = await api('POST', '/api/demo-project', {}, 201);
  assert.equal(first.created, true);
  assert.ok(first.projectId);
  const boot = await api('GET', '/api/bootstrap');
  const demo = boot.projects.find((project: any) => project.id === first.projectId);
  assert.equal(demo.isDemo, true);
  assert.equal(demo.name, '林间便签');
  const second = await api('POST', '/api/demo-project', {}, 200);
  assert.equal(second.projectId, first.projectId);
  assert.equal(second.created, false);
  const bundle = await api('GET', `/api/projects/${first.projectId}`);
  assert.equal(bundle.project.isDemo, true);
  assert.ok(Array.isArray(bundle.tasks));
});

test('定时计划与自动开工遵守暂停、并发、预算与人工验收门禁', async () => {
  const scheduleRepo = path.join(tmp, 'scheduler-repo');
  fs.cpSync(path.join(root, 'examples', 'forest-notes'), scheduleRepo, { recursive: true });
  git(['init', '-q', '-b', 'main'], scheduleRepo);
  git(['config', 'user.email', 'test@woodland.local'], scheduleRepo);
  git(['config', 'user.name', 'Woodland Test'], scheduleRepo);
  git(['add', '.'], scheduleRepo);
  git(['commit', '-q', '-m', 'init: scheduler fixture'], scheduleRepo);
  const project = await api('POST', '/api/projects', { name: '调度测试林地', repoPath: scheduleRepo }, 201);
  const roles = await api('GET', '/api/roles');
  const beaver = roles.find((role: any) => role.id === 'beaver');
  const worker = await api('POST', `/api/projects/${project.id}/agents`, { roleId: beaver.id, name: '调度试工', runtime: 'demo' }, 201);

  const initial = await api('GET', `/api/projects/${project.id}/scheduling`);
  assert.equal('autoDispatchEnabled' in initial.config, false, 'there is no auto-dispatch toggle in the config');
  assert.equal(initial.config.maxConcurrentRuns, 1);
  assert.equal(initial.config.schedulerPaused, false);
  assert.deepEqual(initial.schedules, []);

  const schedule = await api('POST', `/api/projects/${project.id}/schedules`, {
    name: '晨间巡检',
    title: '定时巡检交付',
    brief: '检查今天需要关注的事项。',
    acceptance: '留下巡检记录。',
    assigneeAgentId: worker.id,
    priority: 'high',
    cadence: { type: 'daily', time: '09:30' },
    timezone: 'Asia/Shanghai',
  }, 201);
  assert.equal(schedule.enabled, true);
  assert.equal('autoStart' in schedule, false, 'scheduled tasks no longer have a separate auto-start switch');
  assert.ok(Date.parse(schedule.nextRunAt) > Date.now());
  assert.equal(schedule.cadence.type, 'daily');

  const manualRun = await api('POST', `/api/schedules/${schedule.id}/run-now`, {}, 201);
  assert.equal(manualRun.task.code, 'T-001');
  assert.equal(manualRun.occurrence.status, 'started');
  await waitFor('定时任务完成并等待验收', async () => {
    const detail = await api('GET', `/api/tasks/${manualRun.task.id}`);
    return detail.task.status === 'awaiting_review' ? detail : null;
  });
  await api('POST', `/api/tasks/${manualRun.task.id}/approve`, {});
  const afterRun = await api('GET', `/api/projects/${project.id}/scheduling`);
  assert.equal(afterRun.schedules.find((item: any) => item.id === schedule.id).lastStatus, 'started');
  assert.ok(afterRun.recentOccurrences.some((item: any) => item.scheduleId === schedule.id && item.status === 'started'));

  const parent = await api('POST', `/api/projects/${project.id}/tasks`, {
    title: '自动开工的前置任务',
    assigneeAgentId: worker.id,
    priority: 'high',
  }, 201);
  assert.equal(parent.status, 'in_progress', 'ready assigned tasks start immediately without enabling anything');
  const child = await api('POST', `/api/projects/${project.id}/tasks`, {
    title: '自动开工的后续任务',
    assigneeAgentId: worker.id,
    priority: 'high',
    dependsOn: [parent.id],
  }, 201);
  assert.equal(child.status, 'todo');
  await waitFor('自动开工的前置任务待验收', async () => {
    const detail = await api('GET', `/api/tasks/${parent.id}`);
    return detail.task.status === 'awaiting_review' ? detail : null;
  });

  const paused = await api('PATCH', `/api/projects/${project.id}/scheduling-config`, { maxConcurrentRuns: 1, schedulerPaused: true });
  assert.equal(paused.config.schedulerPaused, true);
  await api('POST', `/api/tasks/${parent.id}/approve`, {});
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal((await api('GET', `/api/tasks/${child.id}`)).task.status, 'todo', 'paused scheduling must not start ready successors');

  const unpaused = await api('PATCH', `/api/projects/${project.id}/scheduling-config`, { schedulerPaused: false });
  assert.equal(unpaused.config.schedulerPaused, false);
  const childStarted = await waitFor('自动开工的后续任务开工', async () => {
    const detail = await api('GET', `/api/tasks/${child.id}`);
    return ['in_progress', 'awaiting_review'].includes(detail.task.status) ? detail : null;
  });
  assert.ok(childStarted.runs.length >= 1);
  await waitFor('自动开工的后续任务待验收', async () => {
    const detail = await api('GET', `/api/tasks/${child.id}`);
    return detail.task.status === 'awaiting_review' ? detail : null;
  });
  assert.equal((await api('GET', `/api/tasks/${child.id}`)).task.status, 'awaiting_review', 'automatic dispatch must not auto approve');

  const usageNow = await api('GET', `/api/projects/${project.id}/usage`);
  await api('PATCH', `/api/projects/${project.id}/budget`, { budgetRuns: usageNow.thisMonth.runs, budgetTokens: null, budgetCostUsd: null });
  const blockedTask = await api('POST', `/api/projects/${project.id}/tasks`, {
    title: '预算阻止自动开工的任务',
    assigneeAgentId: worker.id,
    priority: 'high',
  }, 201);
  assert.equal(blockedTask.status, 'todo');
  const budgetReport = await api('PATCH', `/api/projects/${project.id}/scheduling-config`, { maxConcurrentRuns: 1 });
  assert.equal(budgetReport.state.budgetBlocked, true);
  assert.match(budgetReport.state.budgetMessage, /本月运行/);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal((await api('GET', `/api/tasks/${blockedTask.id}`)).task.status, 'todo', 'budget guard must block auto start');
  await api('POST', `/api/tasks/${blockedTask.id}/archive`, {});
  await api('PATCH', `/api/projects/${project.id}/budget`, { budgetRuns: null, budgetTokens: null, budgetCostUsd: null });

  const intervalSchedule = await api('POST', `/api/projects/${project.id}/schedules`, {
    name: '间隔触发测试',
    title: '定时器自动创建的任务',
    assigneeAgentId: worker.id,
    cadence: { type: 'interval', intervalHours: 0.001 },
  }, 201);
  const firedReport = await waitFor('定时器到点后自动创建并开工任务', async () => {
    const report = await api('GET', `/api/projects/${project.id}/scheduling`);
    const item = report.schedules.find((candidate: any) => candidate.id === intervalSchedule.id);
    return item?.lastTaskId ? report : null;
  }, 15_000);
  const firedSchedule = firedReport.schedules.find((item: any) => item.id === intervalSchedule.id);
  const firedTask = await api('GET', `/api/tasks/${firedSchedule.lastTaskId}`);
  assert.equal(firedTask.task.title, '定时器自动创建的任务');
  assert.equal(firedSchedule.lastStatus, 'started');
  assert.ok(['in_progress', 'awaiting_review'].includes(firedTask.task.status), 'scheduled task should start automatically when capacity allows');
  assert.ok(firedReport.recentOccurrences.some((item: any) => item.scheduleId === intervalSchedule.id && item.status === 'started'));
  await api('PATCH', `/api/schedules/${intervalSchedule.id}`, { enabled: false });
  await api('DELETE', `/api/schedules/${intervalSchedule.id}`, undefined, 204);

  const edited = await api('PATCH', `/api/schedules/${schedule.id}`, { enabled: false });
  assert.equal(edited.enabled, false);
  await api('DELETE', `/api/schedules/${schedule.id}`, undefined, 204);
  const finalReport = await api('GET', `/api/projects/${project.id}/scheduling`);
  assert.equal(finalReport.schedules.length, 0);
  await api('PATCH', `/api/projects/${project.id}/scheduling-config`, { schedulerPaused: true });
});

test('可以删除栖息地：运行或待验收时拦截，确认后清理应用数据但保留 Git 仓库', async () => {
  const deleteRepo = path.join(tmp, 'delete-project-repo');
  fs.cpSync(path.join(root, 'examples', 'forest-notes'), deleteRepo, { recursive: true });
  git(['init', '-q', '-b', 'main'], deleteRepo);
  git(['config', 'user.email', 'test@woodland.local'], deleteRepo);
  git(['config', 'user.name', 'Woodland Test'], deleteRepo);
  git(['add', '.'], deleteRepo);
  git(['commit', '-q', '-m', 'init: delete fixture'], deleteRepo);

  const project = await api('POST', '/api/projects', { name: '删除测试栖息地', repoPath: deleteRepo }, 201);
  await api('PATCH', `/api/projects/${project.id}/scheduling-config`, { schedulerPaused: true });
  const roles = await api('GET', '/api/roles');
  const beaver = roles.find((role: any) => role.id === 'beaver');
  const agent = await api('POST', `/api/projects/${project.id}/agents`, { roleId: beaver.id, name: '删除测试同事', runtime: 'demo' }, 201);
  const task = await api('POST', `/api/projects/${project.id}/tasks`, { title: '删除测试任务', assigneeAgentId: agent.id }, 201);
  await api('POST', `/api/tasks/${task.id}/start`, {}, 202);
  const busy = await api('DELETE', `/api/projects/${project.id}`, { confirmName: '删除测试栖息地' }, 409);
  assert.match(busy.error, /正在处理任务|在等验收/);
  const finished = await waitFor('删除测试任务待验收', async () => {
    const detail = await api('GET', `/api/tasks/${task.id}`);
    return detail.task.status === 'awaiting_review' ? detail : null;
  });
  const waiting = await api('DELETE', `/api/projects/${project.id}`, { confirmName: '删除测试栖息地' }, 409);
  assert.match(waiting.error, /在等验收/);
  await api('POST', `/api/tasks/${task.id}/approve`, {});

  const wrongName = await api('DELETE', `/api/projects/${project.id}`, { confirmName: '不是这个名字' }, 400);
  assert.match(wrongName.error, /不一致/);
  const removed = await api('DELETE', `/api/projects/${project.id}`, { confirmName: '删除测试栖息地' });
  assert.equal(removed.id, project.id);
  assert.equal(removed.name, '删除测试栖息地');
  assert.equal(fs.existsSync(finished.task.worktreePath), false, 'generated worktree should be removed');
  assert.equal(fs.existsSync(deleteRepo), true, 'the actual Git repository must survive');
  assert.equal(git(['status', '--porcelain'], deleteRepo), '', 'the repository should stay clean');
  assert.equal(git(['rev-parse', '--abbrev-ref', 'HEAD'], deleteRepo), 'main');
  const boot = await api('GET', '/api/bootstrap');
  assert.equal(boot.projects.some((item: any) => item.id === project.id), false, 'the habitat disappears from the sidebar data');
  await api('GET', `/api/projects/${project.id}`, undefined, 404);
  await api('GET', `/api/tasks/${task.id}`, undefined, 404);
});

test('Agent 配置可以新增、改模型并绑定同事，运行时使用绑定配置', async () => {
  const boot = await api('GET', '/api/bootstrap');
  const project = boot.projects[0];
  const beaver = boot.roles.find((role: any) => role.id === 'beaver');
  await api('PATCH', `/api/projects/${project.id}/scheduling-config`, { schedulerPaused: true });
  const initial = await api('GET', '/api/runtime-profiles');
  assert.deepEqual(initial, []);

  const profile = await api('POST', '/api/runtime-profiles', {
    name: 'DSH · 深读模型',
    adapterId: 'dsh',
    model: 'deepseek-v4-pro',
  }, 201);
  assert.equal(profile.adapterId, 'dsh');
  assert.equal(profile.model, 'deepseek-v4-pro');
  assert.equal(profile.revision, 1);
  assert.equal(profile.agentCount, 0);
  const invalid = await api('POST', '/api/runtime-profiles', { name: '不存在', adapterId: 'unknown' }, 400);
  assert.match(invalid.error, /没有找到运行方式/);

  const bound = await api('POST', `/api/projects/${project.id}/agents`, {
    roleId: beaver.id,
    name: '深读同事',
    profileId: profile.id,
  }, 201);
  assert.equal(bound.runtime, 'dsh');
  assert.equal(bound.model, 'deepseek-v4-pro');
  assert.equal(bound.defaultProfileId, profile.id);
  let listed = await api('GET', '/api/runtime-profiles');
  assert.equal(listed.find((item: any) => item.id === profile.id).agentCount, 1);

  const updated = await api('PATCH', `/api/runtime-profiles/${profile.id}`, {
    name: 'DSH · 快速模型',
    adapterId: 'dsh',
    model: 'deepseek-flash',
  });
  assert.equal(updated.revision, 2);
  assert.equal(updated.model, 'deepseek-flash');
  const refreshedAgent = await api('GET', `/api/agents/${bound.id}`);
  assert.equal(refreshedAgent.agent.model, 'deepseek-flash', 'assigned agents follow profile edits');

  await api('PATCH', `/api/runtime-profiles/${profile.id}`, { enabled: false });
  const task = await api('POST', `/api/projects/${project.id}/tasks`, {
    title: '等待绑定配置启用',
    assigneeAgentId: bound.id,
  }, 201);
  const blocked = await api('POST', `/api/tasks/${task.id}/start`, {}, 409);
  assert.match(blocked.error, /已停用/);
  await api('PATCH', `/api/runtime-profiles/${profile.id}`, { enabled: true });

  const versions = await api('GET', `/api/runtime-profiles/${profile.id}/versions`);
  assert.deepEqual(versions.map((version: any) => version.revision), [4, 3, 2, 1], 'history returns newest first');
  assert.deepEqual(versions.map((version: any) => version.enabled), [true, false, true, true]);
  assert.equal(versions[0].name, 'DSH · 快速模型');
  assert.equal(versions[3].name, 'DSH · 深读模型');
  assert.equal(versions[3].model, 'deepseek-v4-pro');
  assert.equal(versions[2].model, 'deepseek-flash');
  await api('POST', `/api/runtime-profiles/${profile.id}/rollback`, { revision: 1.5 }, 400);
  await api('POST', `/api/runtime-profiles/${profile.id}/rollback`, { revision: 99 }, 404);
  await api('GET', '/api/runtime-profiles/missing/versions', undefined, 404);
  await api('POST', '/api/runtime-profiles/missing/rollback', { revision: 1 }, 404);

  const restored = await api('POST', `/api/runtime-profiles/${profile.id}/rollback`, { revision: 1 });
  assert.equal(restored.revision, 5, 'rollback appends a new revision');
  assert.equal(restored.name, 'DSH · 深读模型');
  assert.equal(restored.model, 'deepseek-v4-pro');
  assert.equal(restored.enabled, true);
  const afterRollback = await api('GET', `/api/runtime-profiles/${profile.id}/versions`);
  assert.deepEqual(afterRollback.map((version: any) => version.revision), [5, 4, 3, 2, 1]);
  for (const previous of versions) {
    assert.deepEqual(afterRollback.find((version: any) => version.revision === previous.revision), previous, `rollback must not rewrite v${previous.revision}`);
  }

  const demoProfile = await api('POST', '/api/runtime-profiles', { name: '彩排专用', adapterId: 'demo' }, 201);
  assert.equal(demoProfile.model, null);
  const demoProbe = await api('POST', `/api/runtime-profiles/${demoProfile.id}/probe`, {});
  assert.equal(demoProbe.ok, true);
  const missingCommand = await api('POST', '/api/runtime-profiles', { name: '缺命令', adapterId: 'cli-stdio' }, 400);
  assert.match(missingCommand.error, /可执行程序/);
  const insecureHttp = await api('POST', '/api/runtime-profiles', {
    name: '不安全的 HTTP', adapterId: 'http-chat', model: 'local', settings: { endpoint: 'http://example.com/v1/chat/completions' },
  }, 400);
  assert.match(insecureHttp.error, /必须使用 HTTPS/);
  const cliProfile = await api('POST', '/api/runtime-profiles', {
    name: 'CLI 回显', adapterId: 'cli-stdio', settings: { command: 'C:/tools/echo.exe', args: ['--mode', 'echo'] },
  }, 201);
  assert.equal(cliProfile.model, null);
  assert.deepEqual(cliProfile.settings, { command: 'C:/tools/echo.exe', args: ['--mode', 'echo'] });
  await api('PATCH', `/api/runtime-profiles/${cliProfile.id}`, {
    settings: { command: 'C:/tools/echo.exe', args: ['--mode', 'json'] },
  });
  const switchedAdapter = await api('PATCH', `/api/runtime-profiles/${cliProfile.id}`, {
    adapterId: 'http-chat',
    model: 'local-chat',
    settings: { endpoint: 'http://127.0.0.1:9/v1/chat/completions' },
  });
  assert.equal(switchedAdapter.revision, 3);
  assert.equal(switchedAdapter.adapterId, 'http-chat');
  const restoredCli = await api('POST', `/api/runtime-profiles/${cliProfile.id}/rollback`, { revision: 1 });
  assert.equal(restoredCli.revision, 4);
  assert.equal(restoredCli.adapterId, 'cli-stdio');
  assert.equal(restoredCli.model, null);
  assert.deepEqual(restoredCli.settings, { command: 'C:/tools/echo.exe', args: ['--mode', 'echo'] }, 'rollback restores adapter-specific settings');
  const missingCli = await api('POST', `/api/runtime-profiles/${cliProfile.id}/probe`, {});
  assert.equal(missingCli.ok, false);
  const httpProfile = await api('POST', '/api/runtime-profiles', {
    name: '本地兼容模型', adapterId: 'http-chat', model: 'local-chat', settings: { endpoint: 'https://example.com/v1/chat/completions', apiKeyEnv: 'LOCAL_CHAT_KEY' },
  }, 201);
  assert.equal(httpProfile.settings.endpoint, 'https://example.com/v1/chat/completions');
  assert.equal(httpProfile.settings.apiKeyEnv, 'LOCAL_CHAT_KEY');
  const demoAgent = await api('POST', `/api/projects/${project.id}/agents`, {
    roleId: beaver.id,
    name: '彩排配置同事',
    profileId: demoProfile.id,
  }, 201);
  assert.equal(demoAgent.runtime, 'demo');
  assert.equal(demoAgent.defaultProfileId, demoProfile.id);
  const demoTask = await api('POST', `/api/projects/${project.id}/tasks`, {
    title: '验证绑定配置实际运行',
    assigneeAgentId: demoAgent.id,
  }, 201);
  await api('POST', `/api/tasks/${demoTask.id}/start`, {}, 202);
  await waitFor('绑定 Agent 配置的彩排任务完成', async () => {
    const detail = await api('GET', `/api/tasks/${demoTask.id}`);
    return detail.task.status === 'awaiting_review' ? detail : null;
  });
  const demoDetail = await api('GET', `/api/tasks/${demoTask.id}`);
  assert.equal(demoDetail.runs[0].executionSnapshot.profile.id, demoProfile.id);
  assert.equal(demoDetail.runs[0].executionSnapshot.profile.revision, 1);
  assert.equal(demoDetail.runs[0].executionSnapshot.profile.adapterId, 'demo');
  assert.equal(demoDetail.runs[0].executionSnapshot.profile.name, '彩排专用');
  await api('POST', `/api/tasks/${demoTask.id}/approve`, {});
  const reassigned = await api('PATCH', `/api/agents/${bound.id}`, { profileId: null, runtime: 'demo' });
  assert.equal(reassigned.defaultProfileId, null);
  assert.equal(reassigned.runtime, 'demo');
  listed = await api('GET', '/api/runtime-profiles');
  assert.equal(listed.find((item: any) => item.id === profile.id).agentCount, 0);
});

test('运行快照固定配置版本与实际模型，修改配置后旧账单仍按原模型归属', async () => {
  const boot = await api('GET', '/api/bootstrap');
  const project = boot.projects[0];
  const beaver = boot.roles.find((role: any) => role.id === 'beaver');
  await api('PATCH', `/api/projects/${project.id}/scheduling-config`, { schedulerPaused: true });
  await api('PATCH', `/api/projects/${project.id}/budget`, { budgetRuns: null, budgetTokens: null, budgetCostUsd: null });
  const models: string[] = [];
  const authorizations: string[] = [];
  const storedKey = 'woodland-http-stored-key-42';
  const remote = http.createServer((req, res) => {
    if (req.method !== 'POST') {
      res.writeHead(405).end();
      return;
    }
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      try {
        authorizations.push(String(req.headers.authorization || ''));
        if (req.headers.authorization !== `Bearer ${storedKey}`) {
          res.writeHead(401, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'missing stored credential' }));
          return;
        }
        const parsed = JSON.parse(body);
        models.push(String(parsed.model));
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: `snapshot reply for ${parsed.model}` } }] }));
      } catch (error) {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: String(error) }));
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    remote.once('error', reject);
    remote.listen(0, '127.0.0.1', () => resolve());
  });
  const address = remote.address();
  const remotePort = typeof address === 'object' && address ? address.port : 0;
  try {
    const profile = await api('POST', '/api/runtime-profiles', {
      name: '账单快照接口',
      adapterId: 'http-chat',
      model: 'model-a',
      settings: { endpoint: `http://127.0.0.1:${remotePort}/v1/chat/completions` },
    }, 201);
    const saved = await api('PUT', `/api/runtime-profiles/${profile.id}/credentials/apiKey`, { value: storedKey });
    assert.equal(saved.revision, 1, 'saving a credential must not change the configuration revision');
    assert.equal(saved.credentials.length, 1);
    assert.equal(saved.credentials[0].kind, 'apiKey');
    assert.equal(JSON.stringify(saved).includes(storedKey), false, 'the credential value must never be returned by the API');
    assert.equal(JSON.stringify(saved).includes('ciphertext'), false);
    await api('PUT', `/api/runtime-profiles/${profile.id}/credentials/apiKey`, { value: '   ' }, 400);
    await api('PUT', `/api/runtime-profiles/${profile.id}/credentials/notSupported`, { value: 'test' }, 400);
    const probe = await api('POST', `/api/runtime-profiles/${profile.id}/probe`, {});
    assert.equal(probe.ok, true);
    assert.equal(authorizations.at(-1), `Bearer ${storedKey}`, 'connection checks use the stored DPAPI credential');
    const agent = await api('POST', `/api/projects/${project.id}/agents`, {
      roleId: beaver.id,
      name: '快照账单同事',
      profileId: profile.id,
    }, 201);
    const firstTask = await api('POST', `/api/projects/${project.id}/tasks`, {
      title: '快照第一轮账单',
      assigneeAgentId: agent.id,
    }, 201);
    await api('POST', `/api/tasks/${firstTask.id}/start`, {}, 202);
    await waitFor('第一轮快照任务完成', async () => {
      const detail = await api('GET', `/api/tasks/${firstTask.id}`);
      return detail.task.status === 'awaiting_review' ? detail : null;
    });
    await api('POST', `/api/tasks/${firstTask.id}/approve`, {});
    const firstDetail = await api('GET', `/api/tasks/${firstTask.id}`);
    const firstRun = firstDetail.runs[0];
    assert.equal(firstRun.model, 'model-a');
    assert.equal(firstRun.executionSnapshot.profile.id, profile.id);
    assert.equal(firstRun.executionSnapshot.profile.revision, 1);
    assert.equal(firstRun.executionSnapshot.profile.adapterId, 'http-chat');
    assert.equal(firstRun.executionSnapshot.profile.effectiveModel, 'model-a');
    assert.equal(firstRun.executionSnapshot.permissions.roleId, beaver.id);
    assert.equal(firstRun.executionSnapshot.permissions.roleTitle, beaver.title);
    assert.deepEqual(firstRun.executionSnapshot.permissions.allowedTools, beaver.allowedTools);
    assert.equal(firstRun.executionSnapshot.permissions.sandboxMode, beaver.sandboxMode);
    assert.match(firstRun.executionSnapshot.permissions.adapterPolicy, /只发送对话文本/);

    const edited = await api('PATCH', `/api/runtime-profiles/${profile.id}`, { model: 'model-b' });
    assert.equal(edited.revision, 2);
    const afterEdit = await api('GET', `/api/tasks/${firstTask.id}`);
    assert.deepEqual(afterEdit.runs[0].executionSnapshot, firstRun.executionSnapshot, 'editing the profile leaves the previous run snapshot intact');

    const secondTask = await api('POST', `/api/projects/${project.id}/tasks`, {
      title: '快照第二轮账单',
      assigneeAgentId: agent.id,
    }, 201);
    await api('POST', `/api/tasks/${secondTask.id}/start`, {}, 202);
    await waitFor('第二轮快照任务完成', async () => {
      const detail = await api('GET', `/api/tasks/${secondTask.id}`);
      return detail.task.status === 'awaiting_review' ? detail : null;
    });
    await api('POST', `/api/tasks/${secondTask.id}/approve`, {});
    const secondDetail = await api('GET', `/api/tasks/${secondTask.id}`);
    const secondRun = secondDetail.runs[0];
    assert.equal(secondRun.model, 'model-b');
    assert.equal(secondRun.executionSnapshot.profile.revision, 2);
    assert.equal(secondRun.executionSnapshot.profile.effectiveModel, 'model-b');

    const usage = await api('GET', `/api/projects/${project.id}/usage`);
    assert.equal(usage.recentRuns.find((run: any) => run.id === firstRun.id)?.model, 'model-a');
    assert.equal(usage.recentRuns.find((run: any) => run.id === secondRun.id)?.model, 'model-b');
    assert.ok(usage.byModel.some((item: any) => item.key === 'http-chat:model-a' && item.runs >= 1));
    assert.ok(usage.byModel.some((item: any) => item.key === 'http-chat:model-b' && item.runs >= 1));
    assert.deepEqual(models.slice(-2), ['model-a', 'model-b'], 'the adapter received the model recorded in each run snapshot');
    assert.ok(authorizations.length >= 3, 'probe and both runs used the saved credential');
    assert.ok(authorizations.every((value) => value === `Bearer ${storedKey}`), 'every request used the stored key and nothing else');

    const moved = await api('PATCH', `/api/runtime-profiles/${profile.id}`, {
      settings: { endpoint: `http://127.0.0.1:${remotePort}/v1/chat/completions?moved=1` },
    });
    assert.equal(moved.revision, 3);
    assert.deepEqual(moved.credentials, [], 'changing the endpoint clears the key bound to the old endpoint');
    await api('PUT', `/api/runtime-profiles/${profile.id}/credentials/apiKey`, { value: 'temporary-second-key' });
    const rolledBack = await api('POST', `/api/runtime-profiles/${profile.id}/rollback`, { revision: 1 });
    assert.equal(rolledBack.revision, 4);
    assert.equal(rolledBack.settings.endpoint, `http://127.0.0.1:${remotePort}/v1/chat/completions`);
    assert.deepEqual(rolledBack.credentials, [], 'rolling back to the previous endpoint does not restore or forward the new key');
    await api('PUT', `/api/runtime-profiles/${profile.id}/credentials/apiKey`, { value: 'temporary-delete-key' });
    const cleared = await api('DELETE', `/api/runtime-profiles/${profile.id}/credentials/apiKey`);
    assert.deepEqual(cleared.credentials, []);
  } finally {
    await new Promise<void>((resolve) => remote.close(() => resolve()));
  }
});

test('CLI 配置的加密环境变量会注入子进程，更换可执行程序后清除', async () => {
  const boot = await api('GET', '/api/bootstrap');
  const project = boot.projects[0];
  const beaver = boot.roles.find((role: any) => role.id === 'beaver');
  await api('PATCH', `/api/projects/${project.id}/scheduling-config`, { schedulerPaused: true });
  const secret = 'cli-stored-secret-7f3a';
  const secretHash = createHash('sha256').update(secret).digest('hex');
  const script = `const crypto=require('node:crypto');let s='';process.stdin.on('data',d=>s+=d);process.stdin.on('end',()=>process.stdout.write(crypto.createHash('sha256').update(process.env.WOODLAND_TEST_CLI_SECRET_7F3A||'').digest('hex')==='${secretHash}'?'env-ok':'env-missing'))`;
  const profile = await api('POST', '/api/runtime-profiles', {
    name: 'CLI 加密环境变量',
    adapterId: 'cli-stdio',
    settings: { command: process.execPath, args: ['-e', script] },
  }, 201);
  await api('PUT', `/api/runtime-profiles/${profile.id}/credentials/apiKey`, { value: 'wrong-kind' }, 400);
  await api('PUT', `/api/runtime-profiles/${profile.id}/credentials/${encodeURIComponent('env:OAH_AGENT_BADGE')}`, { value: 'reserved' }, 400);
  await api('PUT', `/api/runtime-profiles/${profile.id}/credentials/${encodeURIComponent('env:1INVALID')}`, { value: 'invalid' }, 400);
  const saved = await api('PUT', `/api/runtime-profiles/${profile.id}/credentials/${encodeURIComponent('env:WOODLAND_TEST_CLI_SECRET_7F3A')}`, { value: secret });
  assert.equal(saved.revision, 1, 'an environment variable does not change the configuration revision');
  assert.deepEqual(saved.credentials.map((credential: any) => credential.kind), ['env:WOODLAND_TEST_CLI_SECRET_7F3A']);
  assert.equal(JSON.stringify(saved).includes(secret), false, 'environment values are never returned by the profile API');

  const agent = await api('POST', `/api/projects/${project.id}/agents`, {
    roleId: beaver.id,
    name: 'CLI 环境同事',
    profileId: profile.id,
  }, 201);
  const task = await api('POST', `/api/projects/${project.id}/tasks`, {
    title: '验证加密环境变量注入',
    assigneeAgentId: agent.id,
  }, 201);
  await api('POST', `/api/tasks/${task.id}/start`, {}, 202);
  const finished = await waitFor('CLI 环境变量任务完成', async () => {
    const detail = await api('GET', `/api/tasks/${task.id}`);
    return detail.task.status === 'awaiting_review' ? detail : null;
  });
  assert.equal(finished.runs[0].summary, 'env-ok');
  assert.equal(finished.runs[0].executionSnapshot.profile.effectiveModel, null);
  assert.equal(finished.runs[0].executionSnapshot.permissions.adapterPolicy.includes('当前系统用户'), true);
  assert.equal(JSON.stringify(finished).includes(secret), false, 'environment secrets stay out of prompts, snapshots and responses');
  await api('POST', `/api/tasks/${task.id}/approve`, {});

  const changed = await api('PATCH', `/api/runtime-profiles/${profile.id}`, {
    settings: { command: 'C:/tools/other-cli.exe', args: [] },
  });
  assert.equal(changed.revision, 2);
  assert.deepEqual(changed.credentials, [], 'changing the executable clears environment credentials');
});

test('启动时自动发现外部适配器，配置校验、环境变量与运行均可用', async () => {
  const boot = await api('GET', '/api/bootstrap');
  const external = boot.runtimes.find((runtime: any) => runtime.id === 'integration-echo-test');
  assert.equal(external?.plugin, true);
  assert.equal(external?.profileOnly, true);
  assert.equal(external?.available, true);
  const rediscovered = await api('POST', '/api/runtime-adapters/discover', {});
  assert.ok(rediscovered.runtimes.some((runtime: any) => runtime.id === 'integration-echo-test'));
  assert.deepEqual(rediscovered.errors, []);
  const project = boot.projects[0];
  const beaver = boot.roles.find((role: any) => role.id === 'beaver');
  await api('PATCH', `/api/projects/${project.id}/scheduling-config`, { schedulerPaused: true });
  const profile = await api('POST', '/api/runtime-profiles', {
    name: '外部集成适配器',
    adapterId: 'integration-echo-test',
    settings: { prefix: 'api-echo' },
  }, 201);
  assert.deepEqual(profile.settings, { prefix: 'api-echo' });
  await api('PATCH', `/api/runtime-profiles/${profile.id}`, { settings: {} }, 400);
  const secret = PLUGIN_TEST_SECRET;
  const saved = await api('PUT', `/api/runtime-profiles/${profile.id}/credentials/${encodeURIComponent('env:PLUGIN_TEST_TOKEN')}`, { value: secret });
  assert.deepEqual(saved.credentials.map((credential: any) => credential.kind), ['env:PLUGIN_TEST_TOKEN']);
  assert.equal(JSON.stringify(saved).includes(secret), false);
  const agent = await api('POST', `/api/projects/${project.id}/agents`, {
    roleId: beaver.id,
    name: '外部适配器同事',
    profileId: profile.id,
  }, 201);
  const task = await api('POST', `/api/projects/${project.id}/tasks`, {
    title: '验证外部适配器插件',
    assigneeAgentId: agent.id,
  }, 201);
  await api('POST', `/api/tasks/${task.id}/start`, {}, 202);
  const finished = await waitFor('外部适配器任务完成', async () => {
    const detail = await api('GET', `/api/tasks/${task.id}`);
    return detail.task.status === 'awaiting_review' ? detail : null;
  });
  assert.equal(finished.runs[0].summary, 'api-echo:token-ok');
  assert.equal(finished.runs[0].executionSnapshot.profile.adapterId, 'integration-echo-test');
  assert.equal(JSON.stringify(finished).includes(secret), false);
  await api('POST', `/api/tasks/${task.id}/approve`, {});
  const changed = await api('PATCH', `/api/runtime-profiles/${profile.id}`, { settings: { prefix: 'api-echo-v2' } });
  assert.equal(changed.revision, 2);
  assert.deepEqual(changed.credentials, [], 'changing external adapter settings clears its stored environment');
});

test('ACP stdio 配置可以握手、运行并把流式文本作为交付', async () => {
  const boot = await api('GET', '/api/bootstrap');
  const project = boot.projects[0];
  const beaver = boot.roles.find((role: any) => role.id === 'beaver');
  await api('PATCH', `/api/projects/${project.id}/scheduling-config`, { schedulerPaused: true });
  const fixture = path.join(root, 'tests', 'fixtures', 'acp-fake-agent.mjs');
  const profile = await api('POST', '/api/runtime-profiles', {
    name: 'ACP 测试 Agent',
    adapterId: 'acp-stdio',
    settings: { command: process.execPath, args: [fixture] },
  }, 201);
  const probe = await api('POST', `/api/runtime-profiles/${profile.id}/probe`, {});
  assert.equal(probe.ok, true, JSON.stringify(probe));
  assert.equal(probe.statusLabel, 'ACP 握手成功');
  const agent = await api('POST', `/api/projects/${project.id}/agents`, {
    roleId: beaver.id,
    name: 'ACP 同事',
    profileId: profile.id,
  }, 201);
  const task = await api('POST', `/api/projects/${project.id}/tasks`, {
    title: '验证 ACP 协议配置',
    assigneeAgentId: agent.id,
  }, 201);
  await api('POST', `/api/tasks/${task.id}/start`, {}, 202);
  const finished = await waitFor('ACP 任务完成', async () => {
    const detail = await api('GET', `/api/tasks/${task.id}`);
    return detail.task.status === 'awaiting_review' ? detail : null;
  });
  assert.match(finished.runs[0].summary, /^ACP: /);
  assert.equal(finished.runs[0].executionSnapshot.profile.adapterId, 'acp-stdio');
  assert.match(finished.runs[0].executionSnapshot.permissions.adapterPolicy, /ACP v1 stdio/);
  assert.ok(finished.runs[0].events.some((event: any) => event.kind === 'assistant'));
  await api('POST', `/api/tasks/${task.id}/approve`, {});
});

test('配置模板只导出可分享字段，导入会生成新的停用配置', async () => {
  const source = await api('POST', '/api/runtime-profiles', {
    name: '模板来源配置',
    adapterId: 'http-chat',
    model: 'template-model',
    settings: { endpoint: 'https://example.com/v1/chat/completions' },
  }, 201);
  await api('PUT', `/api/runtime-profiles/${source.id}/credentials/apiKey`, { value: 'template-secret' });
  const template = await api('GET', `/api/runtime-profiles/${source.id}/template`);
  assert.deepEqual(Object.keys(template).sort(), ['adapterId', 'format', 'model', 'name', 'version']);
  assert.equal(template.format, 'woodland-agent-profile');
  assert.equal(template.version, 1);
  assert.equal(template.adapterId, 'http-chat');
  assert.equal(template.model, 'template-model');
  assert.equal(JSON.stringify(template).includes('example.com'), false, 'local connection settings are not exported');
  assert.equal(JSON.stringify(template).includes('template-secret'), false, 'credentials are not exported');
  await api('GET', '/api/runtime-profiles/missing/template', undefined, 404);
  await api('POST', '/api/runtime-profile-templates/import', { ...template, format: 'other' }, 400);
  await api('POST', '/api/runtime-profile-templates/import', { ...template, version: 2 }, 400);
  await api('POST', '/api/runtime-profile-templates/import', { ...template, adapterId: 'missing' }, 400);
  await api('POST', '/api/runtime-profile-templates/import', { ...template, credentials: [] }, 400);
  await api('POST', '/api/runtime-profile-templates/import', { ...template, name: '不兼容模型', adapterId: 'demo' }, 400);
  const imported = await api('POST', '/api/runtime-profile-templates/import', { ...template, name: '模板导入草稿' }, 201);
  assert.notEqual(imported.id, source.id);
  assert.equal(imported.name, '模板导入草稿');
  assert.equal(imported.enabled, false);
  assert.equal(imported.revision, 1);
  assert.equal(imported.agentCount, 0);
  assert.deepEqual(imported.settings, {});
  assert.deepEqual(imported.credentials, []);
  const configured = await api('PATCH', `/api/runtime-profiles/${imported.id}`, {
    settings: { endpoint: 'http://127.0.0.1:9/v1/chat/completions' },
  });
  assert.equal(configured.revision, 2);
  assert.equal(configured.enabled, false);
  const backToDraft = await api('POST', `/api/runtime-profiles/${imported.id}/rollback`, { revision: 1 });
  assert.equal(backToDraft.revision, 3);
  assert.equal(backToDraft.enabled, false);
  assert.deepEqual(backToDraft.settings, {}, 'an imported draft remains restorable even without a local endpoint');
});
