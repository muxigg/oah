import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');

test('ask-user CLI 发确认卡并轮询到护林人的回答后返回', async () => {
  let posted: any = null;
  let polls = 0;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk.toString()));
    req.on('end', () => {
      assert.equal(req.headers.authorization, 'Bearer ask-cli-test');
      res.setHeader('content-type', 'application/json');
      if (req.method === 'POST' && req.url === '/api/agent-tools/confirmations') {
        posted = JSON.parse(body);
        res.statusCode = 201;
        res.end(JSON.stringify({ id: 'confirmation-1', ...posted, status: 'pending' }));
        return;
      }
      if (req.method === 'GET' && req.url === '/api/agent-tools/confirmations/confirmation-1') {
        polls += 1;
        res.end(JSON.stringify({
          id: 'confirmation-1',
          status: polls >= 2 ? 'answered' : 'pending',
          answer: polls >= 2 ? '先保留旧接口' : '',
          question: posted?.question,
        }));
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ error: 'not found' }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  try {
    const outcome = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
      const child = spawn(process.execPath, [
        path.join(root, 'bin', 'oah-ask.mjs'),
        '--question', '发布前要删除旧版接口吗？',
        '--detail', '删除后会少一个兼容路径。',
        '--options', '允许删除|保留旧接口',
      ], {
        cwd: root,
        env: {
          ...process.env,
          OAH_CONTROL_URL: `http://127.0.0.1:${port}`,
          OAH_AGENT_BADGE: 'ask-cli-test',
          OAH_ASK_TIMEOUT_MS: '1200',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => (stdout += chunk.toString()));
      child.stderr.on('data', (chunk) => (stderr += chunk.toString()));
      child.on('close', (code) => resolve({ code, stdout, stderr }));
    });
    assert.equal(outcome.code, 0, outcome.stderr);
    assert.match(outcome.stdout, /已把确认卡发到群里/);
    assert.match(outcome.stdout, /护林人的回答：先保留旧接口/);
    assert.deepEqual(posted, {
      question: '发布前要删除旧版接口吗？',
      detail: '删除后会少一个兼容路径。',
      options: ['允许删除', '保留旧接口'],
    });
    assert.ok(polls >= 2);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
