import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startAgentRun } from '../server/runtimes';
import { probeAcpStdio } from '../server/acpStdio';

const fixture = path.resolve(import.meta.dirname, 'fixtures', 'acp-fake-agent.mjs');

function runAcp(root: string, prompt: string, allowedTools: string[]) {
  const events: Array<{ kind: string; title: string; text: string }> = [];
  const sessions: string[] = [];
  const handle = startAgentRun({
    prompt,
    agent: { runtime: 'acp-stdio', profileSettings: { command: process.execPath, args: [fixture] } },
    role: { allowedTools, sandboxMode: 'workspace-write' },
    profileSettings: { command: process.execPath, args: [fixture] },
    profileCredentials: { env: { ACP_TEST_TOKEN: 'fixture-token' } },
    cwd: root,
    env: {},
    onEvent: (kind: string, title: string, text: string) => events.push({ kind, title, text }),
    onSession: (sessionId: string) => sessions.push(sessionId),
  } as any);
  return { handle, events, sessions };
}

test('ACP stdio：握手、会话、流式文本、取消与探针', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'woodland-acp-basic-'));
  try {
    const probe = await probeAcpStdio(process.execPath, [fixture]);
    assert.equal(probe.ok, true);
    assert.match(probe.detail, /ACP Fixture/);
    const { handle, events, sessions } = runAcp(root, 'hello acp', ['read']);
    const outcome = await handle.promise;
    assert.equal(outcome.status, 'succeeded', outcome.error);
    assert.equal(outcome.summary, 'ACP: hello acp');
    assert.equal(outcome.sessionId, 'acp-fixture-session');
    assert.deepEqual(sessions, ['acp-fixture-session']);
    assert.ok(events.some((event) => event.kind === 'assistant' && event.text === 'hello acp'));
    assert.ok(events.some((event) => event.kind === 'tool' && event.title === '检查输入'));

    const waiting = runAcp(root, 'ACP_WAIT', ['read']);
    const deadline = Date.now() + 5000;
    while (!waiting.events.some((event) => event.text.includes('等待取消')) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    waiting.handle.cancel();
    const cancelled = await waiting.handle.promise;
    assert.equal(cancelled.status, 'cancelled');
    assert.match(cancelled.error || '', /叫停/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

test('ACP stdio：文件读写遵守岗位白名单并限制工作区路径', async () => {
  const outer = fs.mkdtempSync(path.join(os.tmpdir(), 'woodland-acp-root-'));
  const root = path.join(outer, 'work');
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, 'note.txt'), 'hello from acp file');
  fs.writeFileSync(path.join(outer, 'outside.txt'), 'outside');
  try {
    const readOnly = runAcp(root, [
      `ACP_READ:${path.join(root, 'note.txt')}`,
      `ACP_WRITE:${path.join(root, 'blocked.txt')}`,
      'ACP_PERMISSION',
    ].join('\n'), ['read']);
    const readOnlyOutcome = await readOnly.handle.promise;
    assert.equal(readOnlyOutcome.status, 'succeeded', readOnlyOutcome.error);
    assert.match(readOnlyOutcome.summary, /READ_OK:hello from acp file/);
    assert.match(readOnlyOutcome.summary, /WRITE_ERR:.*没有写入文件/);
    assert.match(readOnlyOutcome.summary, /PERM:deny/);
    assert.equal(fs.existsSync(path.join(root, 'blocked.txt')), false);

    const outside = runAcp(root, `ACP_READ:${path.join(outer, 'outside.txt')}`, ['read', 'write']);
    const outsideOutcome = await outside.handle.promise;
    assert.equal(outsideOutcome.status, 'succeeded', outsideOutcome.error);
    assert.match(outsideOutcome.summary, /READ_ERR:.*超出当前工作区/);

    const writable = runAcp(root, `ACP_WRITE:${path.join(root, 'created', 'file.txt')}`, ['read', 'write']);
    const writableOutcome = await writable.handle.promise;
    assert.equal(writableOutcome.status, 'succeeded', writableOutcome.error);
    assert.match(writableOutcome.summary, /WRITE_OK/);
    assert.equal(fs.readFileSync(path.join(root, 'created', 'file.txt'), 'utf8'), 'written by acp fixture');
    assert.ok(writable.events.some((event) => event.kind === 'tool'));
  } finally {
    fs.rmSync(outer, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});
