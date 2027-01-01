/**
 * Browser walkthrough for the Woodland MVP.
 * Starts an isolated server, drives the real UI with Edge via Playwright, and walks:
 * add habitat → hire beaver → create task → start → return feedback → approve & merge → custom role.
 * Run `pnpm build` before this script (it serves dist/client).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { chromium, type Browser, type Page } from 'playwright-core';
import { openDatabase } from '../server/db';
import { createPlanDraft } from '../server/planDrafts';
import { createConfirmationRequest } from '../server/groupChat';

const root = path.resolve(import.meta.dirname, '..');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const outDir = path.join(root, 'screenshots');

function log(step: string) {
  console.log(`\n▸ ${step}`);
}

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

async function waitFor<T>(label: string, check: () => Promise<T | null | undefined | false>, timeout = 15_000): Promise<T> {
  const started = Date.now();
  let last = '';
  while (Date.now() - started < timeout) {
    try {
      const result = await check();
      if (result) return result;
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
    await new Promise((r) => setTimeout(r, 80));
  }
  throw new Error(`Timed out waiting for: ${label}${last ? ` (${last})` : ''}`);
}

async function main() {
  assert.ok(fs.existsSync(path.join(root, 'dist/client/index.html')), 'Run `pnpm build` before `pnpm test:ui`.');
  assert.ok(fs.existsSync(EDGE), 'Microsoft Edge is required for this local UI check.');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'woodland-ui-'));
  const repo = path.join(tmp, 'repo');
  fs.cpSync(path.join(root, 'examples', 'forest-notes'), repo, { recursive: true });
  const git = (args: string[], cwd = repo) => {
    const r = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr || r.stdout}`);
    return (r.stdout || '').trim();
  };
  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.email', 'ui@woodland.local']);
  git(['config', 'user.name', 'Woodland UI Test']);
  git(['add', '.']);
  git(['commit', '-q', '-m', 'init']);
  const adaptersDir = path.join(tmp, 'adapters');
  fs.mkdirSync(adaptersDir, { recursive: true });
  fs.writeFileSync(path.join(adaptersDir, 'ui-echo.mjs'), [
    'export default {',
    "  descriptor: { id: 'ui-echo-test', label: 'UI Echo', description: '界面测试适配器', supportsModel: false, supportsResume: false, capabilities: ['测试'], permissionNote: '仅用于界面测试。' },",
    '  probe: (descriptor) => ({ ...descriptor, installed: true, available: true, statusLabel: "界面测试可用", detail: "ui" }),',
    "  normalizeSettings: (input) => { const prefix = String(input?.prefix ?? '').trim(); if (!prefix) throw new Error('prefix 必填'); return { prefix }; },",
    '  start: (ctx) => ({ cancel() {}, promise: Promise.resolve({ status: "succeeded", exitCode: 0, summary: String(ctx.profileSettings?.prefix || "") }) }),',
    '};',
  ].join('\n'));

  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  let serverLog = '';
  let server: ChildProcess | null = null;
  let browser: Browser | null = null;
  let failed = false;

  try {
    log(`Starting isolated app at ${base}`);
    server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
      cwd: root,
      env: {
        ...process.env,
        OAH_PORT: String(port),
        OAH_DATA_DIR: path.join(tmp, 'data'),
        OAH_SEED_DEMO: '0',
        OAH_DEMO_DELAY_MS: '35',
        OAH_BACKUP_AUTO: '0',
        OAH_ADAPTERS_DIR: adaptersDir,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    server.stdout?.on('data', (chunk) => (serverLog += chunk.toString()));
    server.stderr?.on('data', (chunk) => (serverLog += chunk.toString()));
    await waitFor('server health', async () => (await fetch(`${base}/api/health`)).ok);

    browser = await chromium.launch({ executablePath: EDGE, headless: true });
    const page: Page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
    await page.addInitScript(`
      window.__browserNotifications = [];
      class NotificationSpy {
        static permission = 'granted';
        onclick = null;
        constructor(title, options) {
          window.__browserNotifications.push({ title, body: (options && options.body) || '', tag: (options && options.tag) || '' });
        }
        close() {}
        static requestPermission() { return Promise.resolve('granted'); }
      }
      Object.defineProperty(window, 'Notification', { value: NotificationSpy, configurable: true });
    `);
    const browserErrors: string[] = [];
    page.on('pageerror', (error) => browserErrors.push(String(error)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') browserErrors.push(`${msg.text()} (${msg.location().url || 'unknown'})`);
    });

    await page.goto(base, { waitUntil: 'networkidle' });
    assert.equal(await page.locator('.sidebar-nav .nav-item').count(), 2);
    assert.deepEqual(await page.locator('.sidebar-nav .nav-label').allInnerTexts(), ['成员', 'Agent 配置']);
    assert.equal(await page.locator('.sidebar-groups .sidebar-section-label').innerText(), '栖息地');
    assert.match(await page.locator('.sidebar-groups').innerText(), /还没有栖息地/);
    assert.equal(await page.locator('.sidebar-search-trigger').count(), 0);
    assert.equal(await page.locator('.sidebar-utility-nav .sidebar-tool-item').count(), 3);
    log('Empty clearing: connect a Git repository through the dialog');
    await page.getByRole('heading', { name: /先找一块地/ }).waitFor();
    assert.equal(await page.locator('.empty-onboarding-steps > div').count(), 3);
    assert.match(await page.locator('.empty-habitat').innerText(), /先看看示例林地/);
    await page.screenshot({ path: path.join(outDir, 'ui-empty-habitat.png'), fullPage: true });
    await page.getByRole('button', { name: '连接一个 Git 仓库' }).click();
    await page.getByRole('dialog').waitFor();
    await page.getByLabel('栖息地名字').fill('界面验收林地');
    await page.getByLabel('Git 仓库文件夹').fill(repo);
    await page.getByRole('button', { name: /把栖息地安在这里/ }).click();
    await page.getByRole('heading', { name: /让好想法/ }).waitFor({ timeout: 15_000 });
    await page.locator('.hero-sub').getByText('界面验收林地').waitFor();
    assert.equal(await page.getByRole('dialog').count(), 0, 'project dialog closes');
    await page.locator('.getting-started').waitFor();
    assert.equal(await page.locator('.getting-started-steps > li').count(), 4);
    assert.match(await page.locator('.getting-started').innerText(), /新手路线/);
    await page.screenshot({ path: path.join(outDir, 'ui-onboarding.png'), fullPage: true });
    const schedulerProject = (await (await fetch(`${base}/api/bootstrap`)).json()).projects[0];
    const pausedForSetup = await fetch(`${base}/api/projects/${schedulerProject.id}/scheduling-config`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ schedulerPaused: true }),
    });
    assert.equal(pausedForSetup.ok, true, 'pause auto-dispatch during manual UI setup');

    log('Hire a beaver using the rehearsal runtime');
    await page.getByRole('button', { name: '招募一位同事' }).first().click();
    await page.getByRole('dialog').waitFor();
    await page.getByRole('button', { name: /彩排模式/ }).click();
    const nameField = page.getByLabel('给它起个名字');
    await nameField.fill('阿试');
    await page.getByRole('button', { name: /欢迎加入林地/ }).click();
    await page.waitForURL(/\/colleagues\//);
    await page.getByRole('heading', { name: '阿试', level: 1 }).waitFor();
    assert.match(await page.locator('.agent-hero').innerText(), /河狸 · 开发工程师/);
    await page.screenshot({ path: path.join(outDir, 'ui-agent-profile.png'), fullPage: true });

    log('Back to habitat; create a task from the dashboard');
    await page.locator('.brand').click();
    await page.waitForURL(`${base}/`);
    await page.locator('.getting-started-steps > li.is-done').waitFor();
    assert.equal(await page.locator('.getting-started-steps > li.is-done').count(), 1);
    await page.getByRole('button', { name: '开启浏览器通知' }).click();
    await waitFor('browser notifications enabled', async () =>
      await page.evaluate(() => window.localStorage.getItem('woodland:browser-notifications') === '1'),
    );
    const budgetProject = (await (await fetch(`${base}/api/bootstrap`)).json()).projects[0];
    await fetch(`${base}/api/projects/${budgetProject.id}/budget`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ budgetRuns: 1, budgetTokens: null, budgetCostUsd: null }),
    });
    await page.getByRole('button', { name: '安排一项新任务' }).click();
    await page.getByRole('dialog').waitFor();
    await page.getByLabel('要做什么').fill('我的第一项彩排任务');
    await page.getByLabel('任务说明').fill('写一份彩排说明，验证独立工作区。');
    await page.getByLabel('验收标准').fill('在 docs/crew-notes/T-001.md 留下一份交付记录。');
    await page.locator('.assignee-picker').getByRole('button', { name: /阿试/ }).click();
    await page.getByRole('button', { name: /挂上任务板/ }).click();
    await page.waitForURL(/\/tasks\//);
    const taskUrl = page.url();
    const taskId = taskUrl.split('/').pop() as string;
    await page.getByRole('heading', { name: '我的第一项彩排任务', level: 1 }).waitFor();
    assert.match(await page.locator('.task-hero .status-pill').innerText(), /待开始/);

    log('Run the task (demo worker), wait for live updates, review diff');
    await page.getByRole('button', { name: /交给 阿试 开工/ }).click();
    await page.locator('.task-hero .status-pill', { hasText: '待验收' }).waitFor({ timeout: 15_000 });
    await page.locator('.run-summary').getByText(/彩排交付完成/).waitFor();
    await page.locator('.diff-files').getByText('docs/crew-notes/T-001.md').waitFor();
    await page.locator('.diff-add-line').first().waitFor();
    const processToggle = page.locator('.run-process-toggle');
    if ((await processToggle.getAttribute('aria-expanded')) !== 'true') await processToggle.click();
    await page.locator('.process-tool').first().waitFor();
    await page.locator('.run-activity-strip').first().waitFor();
    assert.match(await page.locator('.run-activity-strip').first().innerText(), /次工具/);
    const runSnapshot = page.locator('.run-snapshot').first();
    await runSnapshot.waitFor();
    assert.match(await runSnapshot.innerText(), /本轮运行快照/);
    assert.match(await runSnapshot.innerText(), /未绑定配置/);
    assert.match(await runSnapshot.innerText(), /彩排模式/);
    assert.match(await page.locator('.task-hero .task-actions').innerText(), /验收通过并合并/);
    await waitFor('browser notifications for awaiting review and budget', async () =>
      await page.evaluate(() => {
        const notes = (window as any).__browserNotifications as Array<{ title: string; body: string }>;
        return notes.some((note) => note.title === '交付等你验收' && note.body.includes('我的第一项彩排任务'))
          && notes.some((note) => note.title.includes('预算提醒') && note.body.includes('运行轮次'));
      }),
    );
    await page.waitForTimeout(900);
    await page.screenshot({ path: path.join(outDir, 'ui-task-review.png'), fullPage: true });

    log('Check and uncheck the acceptance checklist');
    const acceptanceCheck = page.getByRole('checkbox', { name: /在 docs\/crew-notes\/T-001.md 留下一份交付记录/ });
    await acceptanceCheck.waitFor();
    await acceptanceCheck.click();
    await waitFor('acceptance check persisted', async () => {
      const current = await (await fetch(`${base}/api/tasks/${taskId}`)).json();
      return current.task.acceptanceChecks.length === 1 && current.task.acceptanceChecks[0] === 0;
    });
    await waitFor('checked checkbox rendered', async () => await acceptanceCheck.isChecked());
    await acceptanceCheck.click();
    await waitFor('acceptance check cleared', async () => {
      const current = await (await fetch(`${base}/api/tasks/${taskId}`)).json();
      return current.task.acceptanceChecks.length === 0;
    });
    await page.getByRole('button', { name: /把未勾选的 1 项写进修改意见/ }).waitFor();

    log('Add an inline review comment on a delivered diff line');
    await page.locator('.diff-line-add').first().click();
    await page.locator('.diff-comment-textarea').fill('这一行的说明请再清楚一点。');
    await page.getByRole('button', { name: '添加行内意见' }).click();
    await waitFor('inline review comment persisted', async () => {
      const current = await (await fetch(`${base}/api/tasks/${taskId}`)).json();
      return current.reviewComments.length === 1 && current.reviewComments[0].body === '这一行的说明请再清楚一点。';
    });
    await page.locator('.diff-comment-item').getByText('这一行的说明请再清楚一点。').waitFor();
    await page.screenshot({ path: path.join(outDir, 'ui-inline-comments.png'), fullPage: true });

    log('Return the task with feedback; a second round runs and finishes');
    await page.getByRole('button', { name: '退回修改' }).click();
    await page.locator('.feedback-textarea').fill('请把说明再写详细一点。');
    await page.getByRole('button', { name: '把行内意见写进修改意见' }).click();
    await waitFor('inline review comment drafted into feedback', async () => {
      const value = await page.locator('.feedback-textarea').inputValue();
      return value.includes('行内意见 docs/crew-notes/T-001.md:') && value.includes('这一行的说明请再清楚一点。');
    });
    await page.getByRole('button', { name: /把未勾选的 1 项写进修改意见/ }).click();
    await waitFor('unchecked acceptance drafted into feedback', async () => {
      const value = await page.locator('.feedback-textarea').inputValue();
      return value.includes('请把说明再写详细一点。') && value.includes('尚未满足：在 docs/crew-notes/T-001.md 留下一份交付记录');
    });
    await page.getByRole('button', { name: /交回修改/ }).click();
    await waitFor('second round completed', async () => {
      return await page.evaluate(() => {
        const cards = document.querySelectorAll('.run-card').length;
        const pill = document.querySelector('.task-hero .status-pill')?.textContent || '';
        const feedback = document.querySelector('.run-feedback')?.textContent || '';
        return cards === 2 && pill.includes('待验收') && feedback.includes('请把说明再写详细一点') ? true : false;
      });
    }, 15_000);
    assert.match(await page.locator('.run-card').first().innerText(), /第 02 轮/);
    const afterFeedback = await (await fetch(`${base}/api/tasks/${taskId}`)).json();
    assert.deepEqual(afterFeedback.task.acceptanceChecks, []);
    assert.deepEqual(afterFeedback.reviewComments, []);
    const secondCheck = page.getByRole('checkbox', { name: /在 docs\/crew-notes\/T-001.md 留下一份交付记录/ });
    await secondCheck.click();
    await waitFor('second-round acceptance check persisted', async () => {
      const current = await (await fetch(`${base}/api/tasks/${taskId}`)).json();
      return current.task.acceptanceChecks.length === 1 && current.task.acceptanceChecks[0] === 0;
    });
    await page.locator('.diff-line-add').first().click();
    await page.locator('.diff-comment-textarea').fill('第二轮确认：可以合入。');
    await page.getByRole('button', { name: '添加行内意见' }).click();
    await waitFor('second-round inline review comment persisted', async () => {
      const current = await (await fetch(`${base}/api/tasks/${taskId}`)).json();
      return current.reviewComments.length === 1 && current.reviewComments[0].body === '第二轮确认：可以合入。';
    });

    log('Approve & merge; confirm task is done and the file reached main');
    await page.getByRole('button', { name: '验收通过并合并' }).click();
    await page.locator('.task-done-stamp').waitFor({ timeout: 15_000 });
    await page.locator('.acceptance-readonly li.is-checked').waitFor();
    await page.locator('.diff-comment-item').getByText('第二轮确认：可以合入。').waitFor();
    assert.equal(await page.locator('.diff-line-add').count(), 0);
    await page.getByRole('button', { name: '复制交付摘要' }).click();
    await page.getByRole('button', { name: '已复制' }).waitFor();
    const copiedSummary = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(copiedSummary, /# T-001 · 我的第一项彩排任务/);
    assert.match(copiedSummary, /- \[x\] 在 docs\/crew-notes\/T-001\.md 留下一份交付记录/);
    assert.match(copiedSummary, /## 最新交付说明/);
    assert.match(copiedSummary, /docs\/crew-notes\/T-001\.md/);
    const taskAfter = await (await fetch(`${base}/api/tasks/${taskId}`)).json();
    assert.equal(taskAfter.task.status, 'done');
    assert.ok(taskAfter.task.mergeCommit);
    assert.equal(git(['show', 'HEAD:docs/crew-notes/T-001.md']).includes('第一项彩排任务'), true);
    assert.equal(git(['status', '--porcelain']), '');

    log('Task board reflects all four columns (done column has the task)');
    await page.goto(`${base}/tasks`);
    await page.waitForURL(`${base}/tasks`);
    await page.locator('.board-column-done .task-card').waitFor();
    assert.match(await page.locator('.board-column-done').innerText(), /我的第一项彩排任务/);
    await page.waitForTimeout(900);
    await page.screenshot({ path: path.join(outDir, 'ui-board-done.png'), fullPage: true });

    log('Task board search, filters, and the Ctrl+K command palette');
    const taskSearch = page.getByLabel('搜索任务');
    await taskSearch.fill('我的第一项彩排任务');
    await page.locator('.board-column-done .task-card').waitFor();
    assert.equal(await page.locator('.task-card').count(), 1);
    await page.screenshot({ path: path.join(outDir, 'ui-task-search.png'), fullPage: true });
    await taskSearch.fill('一条压根不存在的任务');
    await page.locator('.board-filter-empty').waitFor();
    await page.getByRole('button', { name: '清除全部筛选' }).click();
    await page.locator('.board-column-done .task-card').waitFor();
    assert.ok((await page.locator('.task-card').count()) >= 1);
    await page.keyboard.press('Control+K');
    await page.locator('.command-palette').waitFor();
    await page.screenshot({ path: path.join(outDir, 'ui-command-palette.png'), fullPage: true });
    await page.getByLabel('搜索跳转目标').fill('同事 · 阿试');
    await page.getByLabel('搜索跳转目标').press('Enter');
    await page.waitForURL(/\/colleagues\//);
    await page.getByRole('heading', { name: '阿试', level: 1 }).waitFor();
    await page.locator('.agent-monthly-grid').waitFor({ timeout: 15_000 });
    await waitFor('monthly usage refetched for colleague', async () =>
      (await page.locator('.agent-monthly-card').innerText()).includes('100%'),
    );
    const monthlyCard = await page.locator('.agent-monthly-card').innerText();
    assert.match(monthlyCard, /本月足迹/);
    assert.match(monthlyCard, /轮运行/);
    assert.match(monthlyCard, /100%/);
    assert.match(monthlyCard, /最近交付/);
    await page.screenshot({ path: path.join(outDir, 'ui-agent-monthly.png'), fullPage: true });
    assert.equal(await page.locator('.agent-badges-panel').count(), 0);
    await page.keyboard.press('Control+K');
    await page.locator('.command-palette').waitFor();
    await page.getByLabel('搜索跳转目标').fill('T-001');
    await page.getByLabel('搜索跳转目标').press('Enter');
    await page.waitForURL(/\/tasks\//);
    await page.getByRole('heading', { name: '我的第一项彩排任务', level: 1 }).waitFor();

    log('Create a custom role from the field guide');
    await page.goto(`${base}/roles`);
    await page.waitForURL(`${base}/roles`);
    await page.getByRole('button', { name: /创造一个自定义岗位/ }).click();
    await page.getByRole('dialog').waitFor();
    await page.getByRole('button', { name: '猫头鹰', exact: true }).click();
    await page.getByLabel('岗位名称').fill('安全评审员');
    await page.getByLabel('一句岗位信条').fill('先看风险，再谈放行。');
    await page.getByLabel('岗位使命').fill('检查改动里的安全边界，给出清楚的结论。');
    await page.getByLabel(/它会带来/).fill('按严重程度排序的风险清单\n可操作的修复建议\n明确的放行结论');
    await page.getByLabel(/它不会/).fill('不直接修改业务代码\n不编造没有根据的结论');
    await page.getByLabel(/工作手册/).fill('你是林地里的安全评审员。默认只读，按风险严重程度提交评审结论，并给出可操作的验证建议。');
    await page.getByRole('button', { name: /把新岗位写进图鉴/ }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    await page.getByRole('heading', { name: /猫头鹰 · 安全评审员/ }).waitFor();
    const boot = await (await fetch(`${base}/api/bootstrap`)).json();
    assert.ok(boot.roles.some((r: any) => r.title === '安全评审员' && r.species === 'owl'));

    log("Edit the beaver's role and confirm persisted changes + UI update");
    const beaverCard = page.locator('.role-card').filter({ has: page.getByRole('heading', { name: /河狸 · 开发工程师/ }) });
    await beaverCard.getByRole('button', { name: '编辑岗位' }).click();
    await page.getByRole('dialog').waitFor();
    const tagline = page.getByLabel('一句岗位信条');
    await tagline.fill('把堤坝一点点筑起来，也把边界守好。');
    await page.getByRole('button', { name: /把修改写回图鉴/ }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    await page.getByText('把堤坝一点点筑起来，也把边界守好。').waitFor();

    log('Runtime manager: inspect runtimes, then hire through the Claude Code entry when available');
    const runtimesNow = await (await fetch(`${base}/api/runtimes?refresh=1`)).json();
    const claudeRuntime = runtimesNow.find((runtime: any) => runtime.id === 'claude');
    await page.goto(`${base}/runtimes`);
    await page.waitForURL(`${base}/runtimes`);
    await page.locator('.runtime-card').first().waitFor();
    const runtimeLabels = await page.locator('.runtime-card h2').allInnerTexts();
    for (const label of ['DeepSeek Harness', 'Claude Code', 'Codex CLI', '彩排模式']) {
      assert.ok(runtimeLabels.includes(label), `runtime manager should list ${label}`);
    }
    let retireCandidateName = '阿试';
    let retireProfileUrl = '';
    if (claudeRuntime?.available) {
      await page.getByRole('button', { name: /用 Claude Code 招募同事/ }).click();
      let dialog = page.getByRole('dialog');
      await dialog.waitFor();
      assert.equal((await dialog.locator('.runtime-option.is-selected strong').innerText()).trim(), 'Claude Code');
      await page.getByLabel('给它起个名字').fill('小试');
      await dialog.locator('.policy-risk-item.tone-danger').waitFor();
      assert.match(await dialog.locator('.policy-risk-panel').innerText(), /运行命令不受文件沙箱约束/);
      await dialog.getByRole('button', { name: /欢迎加入林地/ }).click();
      await page.waitForURL(/\/colleagues\//);
      await page.getByRole('heading', { name: '小试', level: 1 }).waitFor();
      assert.match(await page.locator('.agent-hero .runtime-chip').innerText(), /Claude Code/);
      retireCandidateName = '小试';
      retireProfileUrl = page.url();
    } else {
      await page.locator('.runtime-card.is-unavailable', { hasText: 'Claude Code' }).waitFor();
    }

    log('Agent profiles: create a reusable configuration from the runtime page');
    await page.goto(`${base}/runtimes`);
    await page.locator('.agent-profiles-section').waitFor();
    await page.getByRole('button', { name: '新增配置' }).click();
    const profileDialog = page.getByRole('dialog');
    await profileDialog.getByLabel('配置名称').fill('界面验收彩排配置');
    await profileDialog.getByLabel('运行方式').selectOption('demo');
    await profileDialog.getByRole('button', { name: '创建配置' }).click();
    const createdProfile = await waitFor('agent profile created from UI', async () => {
      const profiles = await (await fetch(`${base}/api/runtime-profiles`)).json();
      return profiles.find((profile: any) => profile.name === '界面验收彩排配置' && profile.adapterId === 'demo');
    });
    const profileCard = page.locator('.agent-profile-card').filter({ hasText: '界面验收彩排配置' });
    await profileCard.waitFor();
    await profileCard.getByRole('button', { name: '测试连接' }).click();
    await profileCard.locator('.agent-profile-probe.is-ok').waitFor();
    for (const enabled of [false, true]) {
      const response = await fetch(`${base}/api/runtime-profiles/${createdProfile.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      assert.equal(response.status, 200);
    }
    await page.reload();
    await profileCard.waitFor();
    await profileCard.getByRole('button', { name: '历史' }).click();
    const historyDialog = page.getByRole('dialog');
    await historyDialog.locator('.profile-history-head strong').filter({ hasText: /^v3$/ }).waitFor();
    const disabledVersion = historyDialog.locator('.profile-history-item').nth(1);
    assert.equal(await disabledVersion.locator('.profile-history-head strong').innerText(), 'v2');
    page.once('dialog', (dialog) => { void dialog.accept(); });
    await disabledVersion.getByRole('button', { name: '恢复到此版本' }).click();
    const currentHistory = historyDialog.locator('.profile-history-item.is-current');
    await currentHistory.locator('.profile-history-head strong').filter({ hasText: /^v4$/ }).waitFor();
    assert.match(await currentHistory.innerText(), /已停用/);
    const rolledBackProfile = (await (await fetch(`${base}/api/runtime-profiles`)).json()).find((profile: any) => profile.id === createdProfile.id);
    assert.equal(rolledBackProfile.revision, 4);
    assert.equal(rolledBackProfile.enabled, false);
    await historyDialog.getByRole('button', { name: '关闭', exact: true }).click();

    log('Agent credentials: save a DPAPI-protected key and clear it from the profile card');
    const secretProfileResponse = await fetch(`${base}/api/runtime-profiles`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: '界面验收密钥配置',
        adapterId: 'http-chat',
        model: 'ui-secret-model',
        settings: { endpoint: 'https://example.com/v1/chat/completions' },
      }),
    });
    assert.equal(secretProfileResponse.status, 201);
    const secretProfile = await secretProfileResponse.json();
    await page.reload();
    const secretCard = page.locator('.agent-profile-card').filter({ hasText: '界面验收密钥配置' });
    await secretCard.waitFor();
    assert.match(await secretCard.locator('.agent-profile-credential').innerText(), /未保存 API Key/);
    await secretCard.getByRole('button', { name: '凭据' }).click();
    const credentialDialog = page.getByRole('dialog');
    await credentialDialog.getByLabel('API Key').fill('界面验收临时密钥');
    await credentialDialog.getByRole('button', { name: '加密保存' }).click();
    await credentialDialog.waitFor({ state: 'detached' });
    await secretCard.locator('.agent-profile-credential.is-saved').waitFor();
    assert.match(await secretCard.locator('.agent-profile-credential.is-saved').innerText(), /已加密保存/);
    const profilesWithSecret = await (await fetch(`${base}/api/runtime-profiles`)).json();
    const savedSecretProfile = profilesWithSecret.find((profile: any) => profile.id === secretProfile.id);
    assert.equal(savedSecretProfile.credentials[0]?.kind, 'apiKey');
    assert.equal(JSON.stringify(savedSecretProfile).includes('界面验收临时密钥'), false);
    await secretCard.getByRole('button', { name: '凭据' }).click();
    page.once('dialog', (dialog) => { void dialog.accept(); });
    await page.getByRole('dialog').getByRole('button', { name: '清除已保存的 Key' }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    await secretCard.locator('.agent-profile-credential').filter({ hasText: '未保存 API Key' }).waitFor();
    const profilesWithoutSecret = await (await fetch(`${base}/api/runtime-profiles`)).json();
    assert.deepEqual(profilesWithoutSecret.find((profile: any) => profile.id === secretProfile.id).credentials, []);

    log('CLI credentials: save and remove an encrypted environment variable');
    const cliProfileResponse = await fetch(`${base}/api/runtime-profiles`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: '界面验收环境配置',
        adapterId: 'cli-stdio',
        settings: { command: process.execPath, args: ['--version'] },
      }),
    });
    assert.equal(cliProfileResponse.status, 201);
    const cliProfile = await cliProfileResponse.json();
    await page.reload();
    const cliCard = page.locator('.agent-profile-card').filter({ hasText: '界面验收环境配置' });
    await cliCard.waitFor();
    assert.match(await cliCard.locator('.agent-profile-credential').innerText(), /未保存本机环境变量/);
    await cliCard.getByRole('button', { name: '环境变量' }).click();
    const envDialog = page.getByRole('dialog');
    await envDialog.getByLabel('变量名').fill('UI_TEST_CLI_SECRET');
    await envDialog.getByLabel('变量值').fill('ui-cli-secret-value');
    await envDialog.getByRole('button', { name: '加密保存环境变量' }).click();
    await envDialog.locator('.credential-env-item').filter({ hasText: 'UI_TEST_CLI_SECRET' }).waitFor();
    const profilesWithEnv = await (await fetch(`${base}/api/runtime-profiles`)).json();
    const savedCliProfile = profilesWithEnv.find((profile: any) => profile.id === cliProfile.id);
    assert.equal(savedCliProfile.credentials[0]?.kind, 'env:UI_TEST_CLI_SECRET');
    assert.equal(JSON.stringify(savedCliProfile).includes('ui-cli-secret-value'), false);
    await envDialog.getByRole('button', { name: '关闭', exact: true }).click();
    await cliCard.locator('.agent-profile-credential.is-saved').waitFor();
    assert.match(await cliCard.locator('.agent-profile-credential.is-saved').innerText(), /已加密保存 1 个环境变量/);
    await cliCard.getByRole('button', { name: '环境变量' }).click();
    const envDialogAgain = page.getByRole('dialog');
    page.once('dialog', (dialog) => { void dialog.accept(); });
    await envDialogAgain.getByRole('button', { name: '删除环境变量 UI_TEST_CLI_SECRET' }).click();
    await envDialogAgain.locator('.credential-env-item').waitFor({ state: 'detached' });
    await envDialogAgain.getByRole('button', { name: '关闭', exact: true }).click();
    await cliCard.locator('.agent-profile-credential').filter({ hasText: '未保存本机环境变量' }).waitFor();
    const profilesWithoutEnv = await (await fetch(`${base}/api/runtime-profiles`)).json();
    assert.deepEqual(profilesWithoutEnv.find((profile: any) => profile.id === cliProfile.id).credentials, []);

    log('External adapters: create a plugin profile, validate JSON settings, and store its environment');
    await page.getByRole('button', { name: '新增配置' }).click();
    const pluginProfileDialog = page.getByRole('dialog');
    await pluginProfileDialog.getByLabel('配置名称').fill('界面验收外部插件');
    await pluginProfileDialog.getByLabel('运行方式').selectOption('ui-echo-test');
    await pluginProfileDialog.getByLabel(/扩展设置/).fill('{"prefix":"ui-plugin"}');
    await pluginProfileDialog.getByRole('button', { name: '创建配置' }).click();
    await pluginProfileDialog.waitFor({ state: 'detached' });
    const pluginCard = page.locator('.agent-profile-card').filter({ hasText: '界面验收外部插件' });
    await pluginCard.waitFor();
    assert.match(await pluginCard.locator('.agent-profile-credential').innerText(), /未保存本机环境变量/);
    const pluginProfiles = await (await fetch(`${base}/api/runtime-profiles`)).json();
    const pluginProfile = pluginProfiles.find((profile: any) => profile.name === '界面验收外部插件');
    assert.deepEqual(pluginProfile.settings, { prefix: 'ui-plugin' });
    await pluginCard.getByRole('button', { name: '环境变量' }).click();
    const pluginEnvDialog = page.getByRole('dialog');
    await pluginEnvDialog.getByLabel('变量名').fill('UI_PLUGIN_SECRET');
    await pluginEnvDialog.getByLabel('变量值').fill('ui-plugin-secret');
    await pluginEnvDialog.getByRole('button', { name: '加密保存环境变量' }).click();
    await pluginEnvDialog.locator('.credential-env-item').filter({ hasText: 'UI_PLUGIN_SECRET' }).waitFor();
    const pluginProfilesAfterEnv = await (await fetch(`${base}/api/runtime-profiles`)).json();
    const pluginWithEnv = pluginProfilesAfterEnv.find((profile: any) => profile.id === pluginProfile.id);
    assert.deepEqual(pluginWithEnv.credentials.map((credential: any) => credential.kind), ['env:UI_PLUGIN_SECRET']);
    assert.equal(JSON.stringify(pluginWithEnv).includes('ui-plugin-secret'), false);
    await pluginEnvDialog.getByRole('button', { name: '关闭', exact: true }).click();

    log('ACP stdio: create a profile, run the protocol handshake probe, and keep credentials isolated');
    await page.getByRole('button', { name: '新增配置' }).click();
    const acpDialog = page.getByRole('dialog');
    await acpDialog.getByLabel('配置名称').fill('界面验收 ACP 配置');
    await acpDialog.getByLabel('运行方式').selectOption('acp-stdio');
    await acpDialog.getByLabel('可执行程序').fill(process.execPath);
    await acpDialog.getByLabel(/参数/).fill(path.join(root, 'tests', 'fixtures', 'acp-fake-agent.mjs'));
    await acpDialog.getByRole('button', { name: '创建配置' }).click();
    await acpDialog.waitFor({ state: 'detached' });
    const acpCard = page.locator('.agent-profile-card').filter({ hasText: '界面验收 ACP 配置' });
    await acpCard.waitFor();
    assert.match(await acpCard.locator('.agent-profile-credential').innerText(), /未保存本机环境变量/);
    await acpCard.getByRole('button', { name: '测试连接' }).click();
    await acpCard.locator('.agent-profile-probe.is-ok').waitFor();
    assert.match(await acpCard.locator('.agent-profile-probe.is-ok').innerText(), /ACP 握手成功/);

    log('Profile templates: export a downloadable JSON template and import it as a disabled draft');
    const downloadPromise = page.waitForEvent('download');
    await secretCard.getByRole('button', { name: '导出' }).click();
    const download = await downloadPromise;
    const downloadedPath = await download.path();
    assert.ok(downloadedPath);
    const exportedTemplate = JSON.parse(fs.readFileSync(downloadedPath, 'utf8'));
    assert.deepEqual(Object.keys(exportedTemplate).sort(), ['adapterId', 'format', 'model', 'name', 'version']);
    assert.equal(exportedTemplate.format, 'woodland-agent-profile');
    assert.equal(exportedTemplate.name, '界面验收密钥配置');
    assert.equal(JSON.stringify(exportedTemplate).includes('example.com'), false);
    const importedTemplateName = '界面验收导入模板配置';
    await page.getByRole('button', { name: '导入模板' }).click();
    const importDialog = page.getByRole('dialog');
    await importDialog.getByLabel('模板 JSON').fill(JSON.stringify({ ...exportedTemplate, name: importedTemplateName }, null, 2));
    await importDialog.locator('.form-callout strong').filter({ hasText: importedTemplateName }).waitFor();
    assert.match(await importDialog.locator('.form-callout').innerText(), /导入后停用/);
    await importDialog.getByRole('button', { name: '导入为停用配置' }).click();
    await importDialog.waitFor({ state: 'detached' });
    const importedCard = page.locator('.agent-profile-card').filter({ hasText: importedTemplateName });
    await importedCard.waitFor();
    assert.match(await importedCard.innerText(), /已停用/);
    const importedProfiles = await (await fetch(`${base}/api/runtime-profiles`)).json();
    const importedProfile = importedProfiles.find((profile: any) => profile.name === importedTemplateName);
    assert.equal(importedProfile.enabled, false);
    assert.equal(importedProfile.revision, 1);
    assert.deepEqual(importedProfile.settings, {});

    log('Create a custom role with the extended fox nature');
    await page.goto(`${base}/roles`);
    await page.waitForURL(`${base}/roles`);
    await page.getByRole('button', { name: /创造一个自定义岗位/ }).click();
    let dialog = page.getByRole('dialog');
    await dialog.waitFor();
    await dialog.getByRole('button', { name: '狐狸', exact: true }).click();
    await dialog.locator('.species-extension-hint').waitFor();
    await page.getByLabel('岗位名称').fill('野狐观察员');
    await page.getByLabel('一句岗位信条').fill('先看清风向，再轻轻落步。');
    await page.getByLabel('岗位使命').fill('观察项目里容易忽略的变化，把线索整理给同伴。');
    await page.getByLabel(/它会带来/).fill('观察记录\n值得继续追的线索');
    await page.getByLabel(/它不会/).fill('不修改业务代码\n不替同事做验收决定');
    await page.getByLabel(/工作手册/).fill('先读上下文，再写下观察和下一步建议。');
    await page.getByRole('button', { name: /把新岗位写进图鉴/ }).click();
    await dialog.waitFor({ state: 'detached' });
    await page.getByRole('heading', { name: /狐狸 · 野狐观察员/ }).waitFor();
    const foxBoot = await (await fetch(`${base}/api/bootstrap`)).json();
    assert.ok(foxBoot.roles.some((role: any) => role.title === '野狐观察员' && role.species === 'fox'));

    log('Retire and reinvite a colleague through the profile page');
    if (!retireProfileUrl) {
      const bundleNow = await (await fetch(`${base}/api/projects/${(await (await fetch(`${base}/api/bootstrap`)).json()).projects[0].id}`)).json();
      const candidate = bundleNow.agents.find((agent: any) => agent.name === retireCandidateName);
      assert.ok(candidate, 'retirement candidate should exist');
      retireProfileUrl = `${base}/colleagues/${candidate.id}`;
    }
    await page.goto(retireProfileUrl, { waitUntil: 'networkidle' });
    page.once('dialog', async (confirm) => confirm.accept());
    await page.getByRole('button', { name: /让同事离职/ }).click();
    await page.locator('.agent-retired-banner').waitFor();
    assert.match(await page.locator('.agent-now').innerText(), /已离职/);
    assert.equal(await page.getByRole('button', { name: /重新邀请回林地/ }).count(), 1);
    await page.goto(`${base}/`, { waitUntil: 'networkidle' });
    assert.equal((await page.locator('.roster-section').innerText()).includes(retireCandidateName), false);
    await page.goto(retireProfileUrl, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /重新邀请回林地/ }).click();
    await page.locator('.agent-retired-banner').waitFor({ state: 'detached' });
    assert.equal((await page.locator('.agent-now').innerText()).includes('已离职'), false);

    log('Project settings: save test settings, clean worktrees, and keep historical diffs');
    await page.locator('.sidebar-utility-nav').getByRole('link', { name: '项目设置' }).click();
    await page.waitForURL(`${base}/settings`);
    const settingsCommand = page.locator('.settings-command-input');
    await settingsCommand.waitFor();
    const workspacesBefore = await (await fetch(`${base}/api/projects/${(await (await fetch(`${base}/api/bootstrap`)).json()).projects[0].id}/workspaces`)).json();
    assert.ok(workspacesBefore.cleanableCount > 0, 'the completed test task should have a cleanable worktree');
    await settingsCommand.fill('node --test');
    await page.locator('.install-option').filter({ hasText: '不安装依赖' }).click();
    await page.getByRole('button', { name: /保存测试设置/ }).click();
    await waitFor('test settings saved', async () => {
      const bootNow = await (await fetch(`${base}/api/bootstrap`)).json();
      return bootNow.projects[0].testCommand === 'node --test' && bootNow.projects[0].testInstall === 'none';
    });
    await page.reload({ waitUntil: 'networkidle' });
    assert.equal(await page.locator('.settings-command-input').inputValue(), 'node --test');
    assert.equal((await page.locator('.install-option.is-selected strong').innerText()).trim(), '不安装依赖');
    await page.locator('.settings-command-input').fill('npm test');
    await page.locator('.install-option').filter({ hasText: '自动识别' }).click();
    await page.getByRole('button', { name: /保存测试设置/ }).click();
    await waitFor('test settings restored', async () => {
      const bootNow = await (await fetch(`${base}/api/bootstrap`)).json();
      return bootNow.projects[0].testCommand === 'npm test' && bootNow.projects[0].testInstall === 'auto';
    });
    const workspacePanel = page.locator('.workspace-panel');
    await workspacePanel.waitFor();
    await workspacePanel.scrollIntoViewIfNeeded();
    await waitFor('worktree cleanup button enabled', async () => await workspacePanel.locator('.workspace-clean-button').isEnabled());
    page.once('dialog', async (confirm) => confirm.accept());
    const cleanupResponse = page.waitForResponse((response) => response.url().includes('/workspaces/cleanup') && response.request().method() === 'POST');
    await workspacePanel.locator('.workspace-clean-button').click();
    const cleanupResult = await (await cleanupResponse).json();
    assert.ok(cleanupResult.cleaned.length > 0);
    assert.equal(cleanupResult.failed.length, 0);
    await waitFor('cleaned worktrees reflected', async () => {
      const projectNow = (await (await fetch(`${base}/api/bootstrap`)).json()).projects[0];
      return (await (await fetch(`${base}/api/projects/${projectNow.id}/workspaces`)).json()).worktreeCount === 0;
    });
    await page.goto(taskUrl, { waitUntil: 'networkidle' });
    await page.locator('.diff-files').getByText('docs/crew-notes/T-001.md').waitFor();

    log('Backups: create a snapshot, restore a marker role away, and delete the pre-restore snapshot');
    await page.locator('.sidebar-utility-nav').getByRole('link', { name: '备份与恢复' }).click();
    await page.waitForURL(`${base}/backups`);
    await page.getByRole('button', { name: /立即备份/ }).click();
    await page.locator('.backup-row').first().waitFor();
    const manualReport = await (await fetch(`${base}/api/backups`)).json();
    assert.ok(manualReport.backups.some((backup: any) => backup.kind === 'manual' && backup.valid));
    const markerRole = await (await fetch(`${base}/api/roles`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        species: 'fox',
        title: '恢复测试标记岗位',
        tagline: '应被恢复撤销。',
        mission: '仅用于测试。',
        deliverables: '标记记录',
        boundaries: '不改真实代码',
        prompt: '仅用于备份恢复测试。',
      }),
    })).json();
    assert.ok((await (await fetch(`${base}/api/bootstrap`)).json()).roles.some((role: any) => role.id === markerRole.id));
    await page.reload({ waitUntil: 'networkidle' });
    page.once('dialog', async (confirm) => confirm.accept());
    const restoreResponse = page.waitForResponse((response) => response.url().includes('/restore') && response.request().method() === 'POST');
    await page.locator('.backup-row').filter({ has: page.locator('.backup-kind.is-manual') }).getByRole('button', { name: /恢复/ }).first().click();
    await restoreResponse;
    await waitFor('marker role removed by restore', async () => {
      const bootNow = await (await fetch(`${base}/api/bootstrap`)).json();
      return !bootNow.roles.some((role: any) => role.id === markerRole.id);
    });
    const backupAfterRestore = await (await fetch(`${base}/api/backups`)).json();
    assert.ok(backupAfterRestore.backups.some((backup: any) => backup.kind === 'pre-restore'));
    const preRestoreRow = page.locator('.backup-row').filter({ has: page.locator('.backup-kind.is-pre-restore') });
    await preRestoreRow.waitFor();
    page.once('dialog', async (confirm) => confirm.accept());
    await preRestoreRow.getByRole('button', { name: /删除/ }).click();
    await waitFor('pre-restore snapshot deleted', async () => {
      const reportNow = await (await fetch(`${base}/api/backups`)).json();
      return reportNow.backups.every((backup: any) => backup.kind !== 'pre-restore');
    });
    const finalBackups = await (await fetch(`${base}/api/backups`)).json();
    assert.ok(finalBackups.backups.some((backup: any) => backup.kind === 'manual'));

    log('Usage ledger shows the yearly rings heatmap, streaks and daily bars');
    await page.goto(`${base}/usage`);
    await page.waitForURL(`${base}/usage`);
    await page.locator('.usage-rings-grid').waitFor();
    assert.equal(await page.locator('.usage-rings-grid .usage-ring-cell').count(), 84);
    assert.equal(await page.locator('.usage-ring-bar').count(), 14);
    const ringsText = await page.locator('.usage-rings-section').innerText();
    assert.match(ringsText, /林地年轮/);
    assert.match(ringsText, /连续交付天数/);
    assert.match(ringsText, /单日最多运行/);
    await page.screenshot({ path: path.join(outDir, 'ui-year-rings.png'), fullPage: true });

    log('System diagnostics page shows environment checks');
    await page.locator('.sidebar-utility-nav').getByRole('link', { name: '系统诊断' }).click();
    await page.waitForURL(`${base}/diagnostics`);
    await page.locator('.diagnostic-card').first().waitFor({ timeout: 15_000 });
    assert.ok((await page.locator('.diagnostic-card').count()) >= 7);
    const diagnosticsText = await page.locator('.diagnostics-page').innerText();
    assert.match(diagnosticsText, /Windows Node/);
    assert.match(diagnosticsText, /SQLite 数据库/);
    assert.match(diagnosticsText, /WSL/);
    await page.getByRole('button', { name: /重新检查/ }).click();
    await page.getByRole('button', { name: /重新检查/ }).waitFor({ timeout: 15_000 });
    assert.match(await page.locator('.diagnostics-summary').innerText(), /正常|留意|处理/);

    log('Four-season themes switch and persist across reload, with no night mode');
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'spring');
    assert.equal(await page.locator('.theme-switcher button').count(), 4);
    assert.deepEqual(await page.locator('.theme-switcher button').allInnerTexts(), ['春', '夏', '秋', '冬']);
    await page.getByRole('button', { name: '秋季主题' }).click();
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'autumn');
    await page.screenshot({ path: path.join(outDir, 'ui-theme-autumn.png'), fullPage: true });
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('.theme-switcher').waitFor();
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'autumn');
    await page.getByRole('button', { name: '冬季主题' }).click();
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'winter');
    await page.getByRole('button', { name: '春季主题' }).click();
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'spring');

    log('Task board scheduling panel pauses/resumes and creates then deletes a daily plan');
    await page.goto(`${base}/tasks`);
    await page.waitForURL(`${base}/tasks`);
    const scheduleProject = (await (await fetch(`${base}/api/bootstrap`)).json()).projects[0];
    const scheduleBundle = await (await fetch(`${base}/api/projects/${scheduleProject.id}`)).json();
    const draftAgent = scheduleBundle.agents.find((agent: any) => !agent.retiredAt && agent.runtime === 'demo');
    assert.ok(draftAgent, 'an active colleague is available for the draft');
    const seedDb = openDatabase(path.join(tmp, 'data'));
    const seededDraft = createPlanDraft(seedDb, scheduleProject.id, draftAgent.id, {
      title: '发布后的巡检安排',
      summary: '先把巡检说明补齐，再开始每天检查结果。',
      tasks: [
        { key: 'docs', title: '整理发布后的巡检说明', assignee: draftAgent.id },
        { key: 'check', title: '执行一次巡检并记录结果', assignee: draftAgent.id, dependsOn: ['docs'] },
      ],
      schedules: [
        { name: '发布后每日巡检', title: '检查发布后的结果', assignee: draftAgent.id, cadence: { type: 'daily', time: '09:30' } },
      ],
    });
    seedDb.close();
    await page.getByRole('button', { name: '调度与计划' }).click();
    await page.locator('.scheduling-panel').waitFor();
    const panelTextWhilePaused = await page.locator('.scheduling-panel').innerText();
    assert.doesNotMatch(panelTextWhilePaused, /自动接力/);
    assert.match(panelTextWhilePaused, /就绪任务自动开工/);
    const draftCard = page.locator('.plan-draft-card').filter({ hasText: '发布后的巡检安排' });
    await draftCard.waitFor();
    assert.match(await draftCard.innerText(), /整理发布后的巡检说明/);
    assert.match(await draftCard.innerText(), /先等 docs/);
    assert.match(await draftCard.innerText(), /发布后每日巡检/);
    assert.match(await draftCard.innerText(), /每天 09:30/);
    await page.screenshot({ path: path.join(outDir, 'ui-plan-draft.png'), fullPage: true });
    await page.getByRole('button', { name: '恢复全部调度' }).click();
    await waitFor('scheduler resumed via UI', async () => {
      const report = await (await fetch(`${base}/api/projects/${scheduleProject.id}/scheduling`)).json();
      return report.config.schedulerPaused === false;
    });
    await page.getByRole('button', { name: '暂停全部调度' }).click();
    await waitFor('scheduler paused via UI', async () => {
      const report = await (await fetch(`${base}/api/projects/${scheduleProject.id}/scheduling`)).json();
      return report.config.schedulerPaused === true;
    });
    await page.getByRole('button', { name: '恢复全部调度' }).click();
    await waitFor('scheduler resumed again via UI', async () => {
      const report = await (await fetch(`${base}/api/projects/${scheduleProject.id}/scheduling`)).json();
      return report.config.schedulerPaused === false;
    });
    await page.getByRole('button', { name: '新建计划' }).click();
    await page.getByLabel('计划名称').fill('界面定时巡检');
    await page.getByLabel('任务标题').fill('界面定时巡检任务');
    await page.getByLabel('交给谁').selectOption({ index: 0 });
    await page.getByLabel('时间（本机时区）').fill('09:30');
    await page.getByRole('button', { name: '创建定时计划' }).click();
    await waitFor('daily schedule created via UI', async () => {
      const report = await (await fetch(`${base}/api/projects/${scheduleProject.id}/scheduling`)).json();
      return report.schedules.some((item: any) => item.name === '界面定时巡检');
    });
    await page.locator('.schedule-card').filter({ hasText: '界面定时巡检' }).waitFor();
    assert.match(await page.locator('.schedule-card').filter({ hasText: '界面定时巡检' }).innerText(), /每天 09:30/);
    await page.screenshot({ path: path.join(outDir, 'ui-scheduling.png'), fullPage: true });
    page.once('dialog', async (confirm) => confirm.accept());
    await page.getByRole('button', { name: '删除定时计划 界面定时巡检' }).click();
    await waitFor('daily schedule deleted via UI', async () => {
      const report = await (await fetch(`${base}/api/projects/${scheduleProject.id}/scheduling`)).json();
      return report.schedules.length === 0;
    });
    await draftCard.getByRole('button', { name: '确认启用' }).click();
    await waitFor('plan draft approved via UI', async () => {
      const report = await (await fetch(`${base}/api/projects/${scheduleProject.id}/scheduling`)).json();
      return report.planDrafts.some((item: any) => item.id === seededDraft.id && item.status === 'approved');
    });
    const approvedReport = await (await fetch(`${base}/api/projects/${scheduleProject.id}/scheduling`)).json();
    assert.ok(approvedReport.schedules.some((item: any) => item.name === '发布后每日巡检'));
    assert.ok(!approvedReport.planDrafts.some((item: any) => item.id === seededDraft.id && item.status === 'pending'));
    const bundleAfterDraft = await (await fetch(`${base}/api/projects/${scheduleProject.id}`)).json();
    assert.ok(bundleAfterDraft.tasks.some((task: any) => task.title === '整理发布后的巡检说明'));
    assert.ok(bundleAfterDraft.tasks.some((task: any) => task.title === '执行一次巡检并记录结果'));

    log('Group chat: coordinator auto reply, context reply without @, and @ direct task assignment');
    const chatAgent = bundleAfterDraft.agents.find((agent: any) => !agent.retiredAt);
    assert.ok(chatAgent, 'an active colleague is available for chat');
    const confirmChatDb = openDatabase(path.join(tmp, 'data'));
    const chatConfirmation = createConfirmationRequest(confirmChatDb, scheduleProject.id, chatAgent.id, {
      question: '发布前要删除旧版接口吗？',
      detail: '删除后会少一个兼容路径。',
      options: ['允许删除', '保留旧接口'],
    });
    createPlanDraft(confirmChatDb, scheduleProject.id, chatAgent.id, {
      title: '群聊里的待确认计划',
      tasks: [{ title: '计划里的后续任务', assignee: chatAgent.id }],
    });
    let chatCoordinatorId = (confirmChatDb.prepare(
      "SELECT a.id FROM agents a JOIN roles r ON r.id = a.role_id WHERE a.project_id = ? AND a.retired_at IS NULL AND r.species = 'goose' LIMIT 1",
    ).get(scheduleProject.id) as any)?.id as string | undefined;
    if (!chatCoordinatorId) {
      chatCoordinatorId = 'ui-group-coordinator';
      confirmChatDb.prepare(
        'INSERT INTO agents (id, project_id, role_id, name, runtime, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(chatCoordinatorId, scheduleProject.id, 'goose', '大雁', 'demo', new Date().toISOString());
    }
    confirmChatDb.close();
    await page.locator('.sidebar-groups .project-item').filter({ hasText: '界面验收林地' }).click();
    await page.waitForURL(`${base}/group`);
    await page.locator('.group-room-page').waitFor();
    assert.deepEqual(await page.locator('.group-tab').allInnerTexts(), ['群聊', '任务', '交付', '账本']);
    const railTitles = await page.locator('.group-workbench .group-rail-card h2').allInnerTexts();
    assert.ok(railTitles.indexOf('本月账本') < railTitles.indexOf('群成员'), 'members card should sit below the monthly ledger');
    await page.locator('.group-plan-panel').waitFor();
    assert.match(await page.locator('.group-plan-panel').innerText(), /群聊里的待确认计划/);
    assert.equal(await page.locator('.group-stage-title h1').innerText(), '界面验收林地');
    assert.equal(await page.locator('.group-stage-actions').getByRole('button', { name: /邀请/ }).count(), 0, 'top action bar keeps only 发布任务');
    await page.locator('.group-rail-crew').getByRole('button', { name: /邀请/ }).click();
    await page.getByRole('dialog').waitFor();
    assert.match(await page.getByRole('dialog').locator('.modal-title').innerText(), /邀请新成员进群/);
    assert.match(await page.getByRole('dialog').innerText(), /加入后会出现在群成员里/);
    await page.getByRole('button', { name: '关闭对话框' }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    const chatConfirmationCard = page.locator('.group-confirmation-card').filter({ hasText: '发布前要删除旧版接口吗？' });
    await chatConfirmationCard.waitFor();
    assert.equal(await page.locator('.group-reply-context').count(), 0);
    await chatConfirmationCard.getByRole('button', {name:'直接回复…'}).click();
    assert.match(await page.locator('.group-reply-context').innerText(), new RegExp(`正在回复 ${chatAgent.name}`));
    await page.getByLabel('群消息').fill('先保留旧接口，发布后再清理');
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await waitFor('confirmation answered without @', async () => {
      const report = await (await fetch(`${base}/api/projects/${scheduleProject.id}/group-chat`)).json();
      const item = report.confirmations.find((confirmation: any) => confirmation.id === chatConfirmation.confirmation.id);
      return item?.status === 'answered' && item.answer === '先保留旧接口，发布后再清理';
    });
    await chatConfirmationCard.getByText('你的回答：先保留旧接口，发布后再清理').waitFor();
    assert.equal(await page.locator('.group-reply-context').count(), 0);
    const activeMemberCount = (await (await fetch(`${base}/api/projects/${scheduleProject.id}`)).json()).agents.filter((agent: any) => !agent.retiredAt).length;
    await page.waitForFunction((expected) => document.querySelectorAll('.group-rail-crew .group-rail-member').length === expected, activeMemberCount);
    assert.ok(activeMemberCount >= 3, 'the members card should list every active member without a cap');

    // The earlier budget notification probe leaves a one-run cap. Assert that
    // it now blocks chat too, then isolate this manual demo from automatic dispatch.
    const planToggle = page.getByRole('button', { name: '先看计划', exact: true });
    await planToggle.click();
    assert.equal(await planToggle.getAttribute('aria-pressed'), 'true');
    await planToggle.click();
    assert.equal(await planToggle.getAttribute('aria-pressed'), 'false');
    await page.getByLabel('群消息').fill('预算还有多少？');
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await page.locator('.group-message.from-system').filter({hasText:'已到预算'}).waitFor();
    for (const [endpoint, settings] of [['scheduling-config', {schedulerPaused:true}], ['budget', {budgetRuns:null}]] as const) {
      const updated = await fetch(`${base}/api/projects/${scheduleProject.id}/${endpoint}`, {
        method:'PATCH', headers:{'content-type':'application/json'}, body: JSON.stringify(settings),
      });
      assert.ok(updated.ok);
    }
    await page.getByLabel('群消息').fill('大雁，群里现在最需要做什么？');
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await waitFor('coordinator auto reply arrives', async () => {
      const report = await (await fetch(`${base}/api/projects/${scheduleProject.id}/group-chat`)).json();
      return report.messages.some((message: any) => message.authorType === 'agent' && message.kind === 'text' && message.authorAgentId === chatCoordinatorId);
    });
    await page.locator('.group-message.from-agent:not(.is-task-update)').filter({ hasText: '彩排交付完成' }).waitFor();
    const chatExecution = page.locator('.group-message.from-agent .group-message-execution').first();
    await chatExecution.waitFor();
    assert.match(await chatExecution.innerText(), /彩排模式/);
    const workerNotes = page.locator('.group-message.from-agent.is-task-update');
    assert.ok((await workerNotes.count()) >= 2, 'the task assignee speaks when accepting and finishing a task');
    assert.match(await workerNotes.first().innerText(), /阿试/);
    assert.match(await workerNotes.first().innerText(), /接下了/);
    await page.locator('.group-message.from-agent.is-task-update').filter({ hasText: '我完成了 T-001' }).first().waitFor();

    await page.getByLabel('群消息').fill('@');
    const mentionOption = page.locator('.group-mention-menu button').filter({ hasText: chatAgent.name }).first();
    await mentionOption.waitFor();
    await mentionOption.click();
    assert.match(await page.getByLabel('群消息').inputValue(), new RegExp(`@${chatAgent.name}`));
    await page.getByLabel('群消息').pressSequentially(' 群聊派单任务');
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await waitFor('task created from @ mention', async () => {
      const bundleNow = await (await fetch(`${base}/api/projects/${scheduleProject.id}`)).json();
      return bundleNow.tasks.find((task: any) => task.title === '群聊派单任务' && task.assigneeAgentId === chatAgent.id);
    });
    await page.locator('.group-task-card').filter({ hasText: '群聊派单任务' }).waitFor();
    assert.match(await page.locator('.group-task-card').filter({ hasText: '群聊派单任务' }).innerText(), new RegExp(chatAgent.name));
    await page.screenshot({ path: path.join(outDir, 'ui-group-chat.png'), fullPage: true });

    log('Work order: work-order delivery card and final acceptance in the group room');
    const orderBundle = await (await fetch(`${base}/api/projects/${scheduleProject.id}`)).json();
    const orderTasks = orderBundle.tasks.filter((task: any) => task.title === '整理发布后的巡检说明' || task.title === '执行一次巡检并记录结果');
    assert.equal(orderTasks.length, 2);
    assert.ok(orderTasks.every((task: any) => task.workOrderId), 'approved plan tasks belong to a work order');
    assert.equal(orderTasks[0].workOrderId, orderTasks[1].workOrderId);
    assert.equal(draftAgent.runtime, 'demo');
    for (const task of orderTasks.sort((a:any,b:any) => a.code.localeCompare(b.code))) {
      const endpoint = `${base}/api/tasks/${task.id}`;
      const start = await fetch(endpoint+'/start',{ method:'POST' });
      assert.equal(start.status,202,await start.text());
      await waitFor('demo review handed back',async () => {
        const detail = await (await fetch(endpoint)).json();
        return detail.task.status === 'awaiting_review';
      });
      const approval = await fetch(endpoint+'/approve',{ method:'POST' });
      assert.equal(approval.status,200,await approval.text());
    }
    await waitFor('coordinator delivery', async () => {
      const chatNow = await (await fetch(`${base}/api/projects/${scheduleProject.id}/group-chat`)).json();
      return chatNow.workOrders.some((o:any)=>o.status==='delivered' && o.title==='发布后的巡检安排');
    });
    await page.reload();
    const workOrderCard = page.locator('.group-workorder-card').filter({ hasText: '发布后的巡检安排' });
    await workOrderCard.waitFor();
    assert.match(await workOrderCard.innerText(), /群委托最终交付/);
    const leadName = orderBundle.agents.find((agent: any) => agent.id === chatCoordinatorId).name;
    assert.equal(await workOrderCard.locator('.group-message-meta strong').innerText(), leadName);
    await page.waitForTimeout(900);
    await page.screenshot({ path: path.join(outDir, 'ui-work-order.png'), fullPage: true });
    await workOrderCard.getByRole('button', { name: '确认最终交付' }).click();
    await waitFor('work order accepted', async () => {
      const chatNow = await (await fetch(`${base}/api/projects/${scheduleProject.id}/group-chat`)).json();
      return chatNow.workOrders.find((order: any) => order.id === orderTasks[0].workOrderId)?.status === 'accepted';
    });
    await page.locator('.group-workorder-card.is-accepted').filter({ hasText: '发布后的巡检安排' }).waitFor();

    log('Group tabs lead to the new deliveries page');
    await page.locator('.group-tabs').getByRole('link', { name: '交付' }).click();
    await page.waitForURL(`${base}/deliveries`);
    await page.locator('.deliveries-page').waitFor();
    assert.match(await page.locator('.delivery-done-list').innerText(), /我的第一项彩排任务/);
    assert.match(await page.locator('.deliveries-page').innerText(), /最近验收过的成果/);
    assert.equal(await page.locator('.group-tab.is-active').innerText(), '交付');
    await page.getByRole('link', { name: '任务', exact: true }).click();
    await page.waitForURL(`${base}/tasks`);
    await page.locator('.group-tabs').waitFor();

    log('Delete the habitat from the sidebar hover confirmation');
    const habitatRow = page.locator('.project-row').filter({ hasText: '界面验收林地' }).first();
    await habitatRow.hover();
    const deleteHabitatButton = page.getByRole('button', { name: '删除栖息地 界面验收林地' });
    await page.waitForTimeout(250);
    assert.equal(await deleteHabitatButton.evaluate((element) => getComputedStyle(element).pointerEvents), 'auto');
    assert.equal(await deleteHabitatButton.evaluate((element) => getComputedStyle(element).opacity), '1');
    await deleteHabitatButton.click();
    const deleteDialog = page.getByRole('dialog');
    await deleteDialog.waitFor();
    assert.match(await deleteDialog.innerText(), /删除栖息地「界面验收林地」？/);
    const confirmName = deleteDialog.getByLabel('输入栖息地名字确认');
    const deleteConfirm = deleteDialog.getByRole('button', { name: '永久删除这个栖息地' });
    assert.equal(await deleteConfirm.isDisabled(), true);
    await confirmName.fill('不是这个名字');
    assert.equal(await deleteConfirm.isDisabled(), true);
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(outDir, 'ui-delete-habitat.png'), fullPage: true });
    await confirmName.fill('界面验收林地');
    assert.equal(await deleteConfirm.isDisabled(), false);
    await deleteConfirm.click();
    await waitFor('habitat deleted', async () => {
      const state = await (await fetch(`${base}/api/bootstrap`)).json();
      return state.projects.length === 0;
    });
    await deleteDialog.waitFor({ state: 'detached' });
    await page.locator('.empty-habitat').waitFor();

    if (browserErrors.length) throw new Error(`Browser console errors:\n${browserErrors.join('\n')}`);
    console.log('\n✓ UI walkthrough passed: project → hire → task → live review log → checklist & inline comments → feedback → merge → custom roles (including fox) → role edit → runtime manager & Claude hire → retire/reinvite → test settings & worktree cleanup → backup restore → diagnostics.');
  } catch (error) {
    failed = true;
    console.error('\nUI walkthrough failed:', error);
    if (serverLog) console.error('\n--- server log ---\n' + serverLog.slice(-4000));
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (server && !server.killed) {
      server.kill();
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          try {
            server?.kill('SIGKILL');
          } catch {}
          resolve();
        }, 1800);
        server?.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {}
    if (!failed) process.exitCode = 0;
  }
}

await main();
