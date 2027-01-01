import readline from 'node:readline';

const input = readline.createInterface({ input: process.stdin });
let nextId = 1;
const pending = new Map();
let sessionId = null;
let currentPrompt = null;

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}
function respond(id, result) {
  send({ jsonrpc: '2.0', id, result });
}
function respondError(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } });
}
function notify(method, params) {
  send({ jsonrpc: '2.0', method, params });
}
function request(method, params) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    send({ jsonrpc: '2.0', id, method, params });
  });
}
function update(value) {
  notify('session/update', { sessionId, update: value });
}
function chunk(text) {
  update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
}

async function handlePrompt(id, params) {
  currentPrompt = id;
  const text = Array.isArray(params?.prompt) ? params.prompt.map((block) => block?.text || '').join('') : '';
  update({ sessionUpdate: 'tool_call', toolCallId: 'proof', title: '检查输入', kind: 'think', status: 'in_progress' });
  if (text.includes('ACP_WAIT')) {
    chunk('等待取消');
    return;
  }
  try {
    const read = text.match(/ACP_READ:([^\n]+)/);
    if (read) {
      try {
        const result = await request('fs/read_text_file', { sessionId, path: read[1].trim() });
        chunk(`READ_OK:${result.content}`);
      } catch (error) {
        chunk(`READ_ERR:${error.message}`);
      }
    }
    const write = text.match(/ACP_WRITE:([^\n]+)/);
    if (write) {
      try {
        await request('fs/write_text_file', { sessionId, path: write[1].trim(), content: 'written by acp fixture' });
        chunk('WRITE_OK');
      } catch (error) {
        chunk(`WRITE_ERR:${error.message}`);
      }
    }
    if (text.includes('ACP_PERMISSION')) {
      const result = await request('session/request_permission', {
        sessionId,
        toolCall: { toolCallId: 'requested', title: '运行验证命令', kind: 'execute' },
        options: [
          { optionId: 'allow', name: '允许', kind: 'allow_once' },
          { optionId: 'deny', name: '拒绝', kind: 'reject_once' },
        ],
      });
      chunk(`PERM:${result?.outcome?.outcome === 'selected' ? result.outcome.optionId : result?.outcome?.outcome || 'unknown'}`);
    }
    chunk('ACP: ');
    chunk(text.length > 120 ? `${text.slice(0, 120)}…` : text);
    update({ sessionUpdate: 'tool_call_update', toolCallId: 'proof', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: '检查完成' } }] });
    if (currentPrompt === id) {
      currentPrompt = null;
      respond(id, { stopReason: 'end_turn' });
    }
  } catch (error) {
    currentPrompt = null;
    respond(id, { stopReason: 'refusal' });
  }
}

input.on('line', (line) => {
  if (!line.trim()) return;
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  if (!message?.method && message?.id != null) {
    const waiting = pending.get(message.id);
    if (!waiting) return;
    pending.delete(message.id);
    if (message.error) waiting.reject(new Error(message.error.message || 'ACP error'));
    else waiting.resolve(message.result);
    return;
  }
  if (message?.method === 'initialize') {
    respond(message.id, {
      protocolVersion: 1,
      agentCapabilities: { loadSession: false },
      agentInfo: { name: 'acp-fixture', title: 'ACP Fixture', version: '1.0.0' },
      authMethods: [],
    });
    return;
  }
  if (message?.method === 'session/new') {
    sessionId = 'acp-fixture-session';
    respond(message.id, { sessionId });
    return;
  }
  if (message?.method === 'session/prompt') {
    void handlePrompt(message.id, message.params);
    return;
  }
  if (message?.method === 'session/cancel') {
    if (currentPrompt != null) {
      const id = currentPrompt;
      currentPrompt = null;
      respond(id, { stopReason: 'cancelled' });
    }
    return;
  }
  if (message?.id != null) respondError(message.id, -32601, `unsupported method ${String(message.method)}`);
});
