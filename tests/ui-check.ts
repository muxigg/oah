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
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    server.stdout?.on('data', (chunk) => (serverLog += chunk.toString()));
    server.stderr?.on('data', (chunk) => (serverLog += chunk.toString()));
    await waitFor('server health', async () => (await fetch(`${base}/api/health`)).ok);

    browser = await chromium.launch({ executablePath: EDGE, headless: true });
    const page: Page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const browserErrors: string[] = [];
    page.on('pageerror', (error) => browserErrors.push(String(error)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') browserErrors.push(msg.text());
    });

    await page.goto(base, { waitUntil: 'networkidle' });
    log('Empty clearing: connect a Git repository through the dialog');
    await page.getByRole('heading', { name: /先找一块地/ }).waitFor();
    await page.getByRole('button', { name: '连接一个 Git 仓库' }).click();
    await page.getByRole('dialog').waitFor();
    await page.getByLabel('栖息地名字').fill('界面验收林地');
    await page.getByLabel('Git 仓库文件夹').fill(repo);
    await page.getByRole('button', { name: /把栖息地安在这里/ }).click();
    await page.getByRole('heading', { name: /让好想法/ }).waitFor({ timeout: 15_000 });
    await page.locator('.hero-sub').getByText('界面验收林地').waitFor();
    assert.equal(await page.getByRole('dialog').count(), 0, 'project dialog closes');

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
    await page.locator('.sidebar-nav').getByRole('link', { name: /^栖息地/ }).click();
    await page.waitForURL(`${base}/`);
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
    assert.match(await page.locator('.task-hero .task-actions').innerText(), /验收通过并合并/);
    await page.waitForTimeout(900);
    await page.screenshot({ path: path.join(outDir, 'ui-task-review.png'), fullPage: true });

    log('Return the task with feedback; a second round runs and finishes');
    await page.getByRole('button', { name: '退回修改' }).click();
    await page.locator('.feedback-textarea').fill('请把说明再写详细一点。');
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

    log('Approve & merge; confirm task is done and the file reached main');
    await page.getByRole('button', { name: '验收通过并合并' }).click();
    await page.locator('.task-done-stamp').waitFor({ timeout: 15_000 });
    const taskAfter = await (await fetch(`${base}/api/tasks/${taskId}`)).json();
    assert.equal(taskAfter.task.status, 'done');
    assert.ok(taskAfter.task.mergeCommit);
    assert.equal(git(['show', 'HEAD:docs/crew-notes/T-001.md']).includes('第一项彩排任务'), true);
    assert.equal(git(['status', '--porcelain']), '');

    log('Task board reflects all four columns (done column has the task)');
    await page.locator('.sidebar-nav').getByRole('link', { name: /^任务板/ }).click();
    await page.waitForURL(`${base}/tasks`);
    await page.locator('.board-column-done .task-card').waitFor();
    assert.match(await page.locator('.board-column-done').innerText(), /我的第一项彩排任务/);
    await page.waitForTimeout(900);
    await page.screenshot({ path: path.join(outDir, 'ui-board-done.png'), fullPage: true });

    log('Create a custom role from the field guide');
    await page.locator('.sidebar-nav').getByRole('link', { name: /^角色图鉴/ }).click();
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

    if (browserErrors.length) throw new Error(`Browser console errors:\n${browserErrors.join('\n')}`);
    console.log('\n✓ UI walkthrough passed: project → hire → task → live review log → feedback → merge → custom role → role edit.');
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
