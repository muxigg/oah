import { randomUUID } from 'node:crypto';

interface ParentPort {
  postMessage(message: unknown): void;
  on(event: 'message', listener: (event: { data?: any }) => void): void;
}

export interface DesktopCredentialBridge {
  encrypt(value: string): Promise<string>;
  decrypt(ciphertext: string): Promise<string>;
}

let parentPort: ParentPort | null = null;
const pending = new Map<string, { resolve: (value: string) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>();

/**
 * Connect the engine to Electron's private utility-process channel. Only the
 * desktop shell sets OAH_DESKTOP and provides process.parentPort.
 */
export function connectDesktopCredentialBridge(): boolean {
  if (process.env.OAH_DESKTOP !== '1') return false;
  if (parentPort) return true;
  const candidate = (process as unknown as { parentPort?: ParentPort }).parentPort;
  if (!candidate) return false;
  parentPort = candidate;
  parentPort.on('message', (event) => {
    const data = event.data;
    if (!data || data.type !== 'woodland:credential-response') return;
    const waiting = pending.get(String(data.id));
    if (!waiting) return;
    pending.delete(String(data.id));
    clearTimeout(waiting.timer);
    if (data.ok && typeof data.value === 'string') waiting.resolve(data.value);
    else waiting.reject(new Error(String(data.error || 'Electron 安全存储没有返回结果。')));
  });
  return true;
}

function request(action: 'encrypt' | 'decrypt', value: string): Promise<string> {
  if (!parentPort) return Promise.reject(new Error('Electron 安全存储通道不可用。'));
  if (value.length > 2_000_000) return Promise.reject(new Error('凭据数据超过安全通道允许的长度。'));
  const id = randomUUID();
  return new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error('等待 Electron 安全存储超时。'));
    }, 20_000);
    pending.set(id, { resolve, reject, timer });
    try {
      parentPort?.postMessage({ type: 'woodland:credential-request', id, action, value });
    } catch (error) {
      clearTimeout(timer);
      pending.delete(id);
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

export function connectedDesktopCredentialBridge(): DesktopCredentialBridge | null {
  if (!parentPort) return null;
  return {
    encrypt: (value) => request('encrypt', value),
    decrypt: (ciphertext) => request('decrypt', ciphertext),
  };
}
