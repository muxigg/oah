import test from 'node:test';
import assert from 'node:assert/strict';
import { probeRuntimes, registerAgentAdapter, RUNTIME_DESCRIPTORS, startAgentRun } from '../server/runtimes';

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
