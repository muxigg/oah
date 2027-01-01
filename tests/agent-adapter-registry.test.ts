import test from 'node:test';
import assert from 'node:assert/strict';
import { probeRuntimes, registerAgentAdapter, RUNTIME_DESCRIPTORS, startAgentRun } from '../server/runtimes';
import http from 'node:http';

test('Agent 适配器可注册：探测和启动都通过同一注册表，无需修改调度器', async () => {
  registerAgentAdapter({
    descriptor: {
      id: 'echo-test',
      label: 'Echo Test',
      description: 'test adapter',
      supportsModel: false,
      supportsResume: false,
    },
    probe: (descriptor) => ({ ...descriptor, installed: true, available: true, statusLabel: '随时可用', detail: 'test' }),
    start: (ctx) => ({
      cancel: () => {},
      promise: Promise.resolve({ status: 'succeeded', exitCode: 0, summary: `echo:${ctx.prompt}` }),
    }),
  });
  assert.ok(RUNTIME_DESCRIPTORS.some((descriptor) => descriptor.id === 'echo-test'));
  const probed = await probeRuntimes(true);
  assert.equal(probed.find((runtime) => runtime.id === 'echo-test')?.available, true);
  const handle = startAgentRun({ prompt: 'hello', agent: { runtime: 'echo-test' } } as any);
  const outcome = await handle.promise;
  assert.equal(outcome.status, 'succeeded');
  assert.equal(outcome.summary, 'echo:hello');
  assert.throws(() => registerAgentAdapter({
    descriptor: { id: 'echo-test', label: 'Dup', description: '', supportsModel: false, supportsResume: false },
    start: () => ({ cancel() {}, promise: Promise.resolve({ status: 'succeeded', exitCode: 0, summary: '' }) }),
  }), /已经注册/);
});

test('cli-stdio 通用适配器把提示词送入 stdin 并返回 stdout 交付', async () => {
  const handle = startAgentRun({
    prompt: 'hello',
    env: {},
    onEvent: () => {},
    onSession: () => {},
    profileSettings: {
      command: process.execPath,
      args: ['-e', "let s='';process.stdin.on('data',d=>s+=d);process.stdin.on('end',()=>process.stdout.write('echo:'+s))"],
    },
    agent: { runtime: 'cli-stdio', model: null },
  } as any);
  const outcome = await handle.promise;
  assert.equal(outcome.status, 'succeeded');
  assert.equal(outcome.summary, 'echo:hello');
});

test('http-chat 通用适配器按 OpenAI 兼容格式发送并解析回复与 Bearer 环境变量', async () => {
  process.env.WOODLAND_TEST_CHAT_KEY = 'local-test-key';
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const parsed = JSON.parse(body);
      const ok = req.headers.authorization === 'Bearer local-test-key' && parsed.messages?.[0]?.content === 'hello http';
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: ok ? 'remote reply' : 'bad request' } }] }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const handle = startAgentRun({
      prompt: 'hello http',
      env: {},
      onEvent: () => {},
      onSession: () => {},
      profileSettings: { endpoint: `http://127.0.0.1:${port}/v1/chat/completions`, apiKeyEnv: 'WOODLAND_TEST_CHAT_KEY' },
      agent: { runtime: 'http-chat', model: null },
    } as any);
    const outcome = await handle.promise;
    assert.equal(outcome.status, 'succeeded');
    assert.equal(outcome.summary, 'remote reply');
  } finally {
    delete process.env.WOODLAND_TEST_CHAT_KEY;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
