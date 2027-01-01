'use strict';

const { app, BrowserWindow, Menu, dialog, session, shell, utilityProcess, safeStorage } = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');

const localAppData = process.env.LOCALAPPDATA || app.getPath('appData');
const homeDir = process.env.WOODLAND_HOME
  ? path.resolve(process.env.WOODLAND_HOME)
  : app.isPackaged
    ? path.join(localAppData, 'Woodland')
    : path.join(__dirname, '.dev-data');
const dataDir = process.env.WOODLAND_DATA_DIR ? path.resolve(process.env.WOODLAND_DATA_DIR) : path.join(homeDir, 'data');
const profileDir = path.join(homeDir, 'desktop');
const engineRoot = path.join(app.isPackaged ? process.resourcesPath : __dirname, 'engine');
const engineEntry = path.join(engineRoot, 'server.mjs');
const logDir = path.join(homeDir, 'logs');

app.setPath('userData', profileDir);
app.setName('Woodland');
app.setAppUserModelId('com.woodland.desktop');
if (process.env.WOODLAND_REMOTE_DEBUGGING_PORT) {
  app.commandLine.appendSwitch('remote-debugging-port', process.env.WOODLAND_REMOTE_DEBUGGING_PORT);
}

let mainWindow = null;
let engine = null;
let enginePort = 0;
let engineToken = '';
let quitting = false;
let shuttingDown = false;

function appendLog(message) {
  try {
    fs.mkdirSync(logDir, { recursive: true });
    fs.appendFileSync(path.join(logDir, 'desktop.log'), `[${new Date().toISOString()}] ${message}\n`);
  } catch {
    /* logging must never stop the app */
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

async function waitForHealth(port, token) {
  let lastError = null;
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/health`, {
        headers: { 'x-woodland-desktop-token': token },
        signal: AbortSignal.timeout(800),
      });
      if (response.ok) return;
      lastError = new Error(`健康检查返回 ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await delay(250);
  }
  throw lastError || new Error('后端启动超时');
}

function attachEngineCredentialBridge(child) {
  child.on('message', (message) => {
    if (!message || message.type !== 'woodland:credential-request' || typeof message.id !== 'string') return;
    void (async () => {
      let response;
      try {
        if (typeof message.value !== 'string') throw new Error('凭据请求格式无效。');
        if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error('Windows 安全存储当前不可用。');
        if (message.action === 'encrypt') {
          if (message.value.length > 8192) throw new Error('API Key 过长。');
          const encrypted = await safeStorage.encryptStringAsync(message.value);
          response = {
            type: 'woodland:credential-response',
            id: message.id,
            ok: true,
            value: encrypted.toString('base64'),
          };
        } else if (message.action === 'decrypt') {
          if (message.value.length > 2_000_000) throw new Error('凭据数据过长。');
          const decrypted = await safeStorage.decryptStringAsync(Buffer.from(message.value, 'base64'));
          if (typeof decrypted?.result !== 'string') throw new Error('安全存储没有返回文本凭据。');
          response = {
            type: 'woodland:credential-response',
            id: message.id,
            ok: true,
            value: decrypted.result,
          };
        } else {
          throw new Error('不支持的凭据操作。');
        }
      } catch (error) {
        // Never log credential request values or decrypted text.
        response = {
          type: 'woodland:credential-response',
          id: message.id,
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        };
      }
      try {
        child.postMessage(response);
      } catch {
        /* the engine has exited; its pending request will time out */
      }
    })();
  });
}

async function startEngine() {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(profileDir, { recursive: true });
  if (!fs.existsSync(engineEntry)) {
    throw new Error(`找不到内置引擎：${engineEntry}。请先运行 pnpm run build:engine。`);
  }
  enginePort = await freePort();
  engineToken = crypto.randomBytes(32).toString('hex');
  appendLog(`starting engine on 127.0.0.1:${enginePort}; data=${dataDir}`);
  const child = utilityProcess.fork(engineEntry, [], {
    cwd: engineRoot,
    serviceName: 'Woodland Engine',
    stdio: 'pipe',
    env: {
      ...process.env,
      OAH_PORT: String(enginePort),
      OAH_DATA_DIR: dataDir,
      OAH_DESKTOP: '1',
      OAH_DESKTOP_TOKEN: engineToken,
    },
  });
  engine = child;
  attachEngineCredentialBridge(child);
  engine.stdout?.on('data', (chunk) => {
    const text = chunk.toString();
    process.stdout.write(`[engine] ${text}`);
    appendLog(`[engine] ${text.trimEnd()}`);
  });
  engine.stderr?.on('data', (chunk) => {
    const text = chunk.toString();
    process.stderr.write(`[engine] ${text}`);
    appendLog(`[engine:error] ${text.trimEnd()}`);
  });
  engine.on('exit', (code) => {
    appendLog(`engine exited with code ${code}`);
    engine = null;
    if (!quitting && mainWindow) {
      dialog.showErrorBox('林地后端已停止', `内置服务意外退出（退出码 ${code}）。可以重新打开林地，或查看 ${logDir} 下的日志。`);
      app.quit();
    }
  });
  await waitForHealth(enginePort, engineToken);
  appendLog('engine ready');
}

function stopEngine() {
  return new Promise((resolve) => {
    const current = engine;
    if (!current) {
      resolve();
      return;
    }
    engine = null;
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(forceTimer);
      resolve();
    };
    current.once('exit', done);
    try {
      current.postMessage({ type: 'woodland:shutdown' });
    } catch {
      try { current.kill(); } catch { /* already gone */ }
    }
    const forceTimer = setTimeout(() => {
      try { current.kill(); } catch { /* already gone */ }
      setTimeout(done, 700).unref();
    }, 4000);
    forceTimer.unref();
  });
}

function installSessionAuth() {
  const ses = session.defaultSession;
  const apiOrigin = `http://127.0.0.1:${enginePort}/*`;
  ses.webRequest.onBeforeSendHeaders({ urls: [apiOrigin] }, (details, callback) => {
    if (details.url.startsWith(`http://127.0.0.1:${enginePort}/`)) {
      details.requestHeaders['x-woodland-desktop-token'] = engineToken;
    }
    callback({ requestHeaders: details.requestHeaders });
  });
  ses.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(permission === 'notifications');
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 1000,
    minWidth: 1080,
    minHeight: 720,
    backgroundColor: '#f4efe3',
    title: '林地',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });
  const localBase = `http://127.0.0.1:${enginePort}`;
  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(localBase)) return { action: 'allow' };
    if (url.startsWith('https://') || url.startsWith('http://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(localBase)) {
      event.preventDefault();
      if (url.startsWith('https://') || url.startsWith('http://')) void shell.openExternal(url);
    }
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
  mainWindow.on('page-title-updated', (event) => {
    event.preventDefault();
  });
  void mainWindow.loadURL(`${localBase}/`);
  if (process.env.WOODLAND_DEVTOOLS === '1') mainWindow.webContents.openDevTools({ mode: 'detach' });
}

const hasLock = app.requestSingleInstanceLock();
if (!hasLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    try {
      await startEngine();
      installSessionAuth();
      createWindow();
      if (process.env.WOODLAND_DEVTOOLS === '1') mainWindow?.webContents.openDevTools({ mode: 'detach' });
    } catch (error) {
      appendLog(`startup failed: ${error instanceof Error ? error.stack || error.message : String(error)}`);
      dialog.showErrorBox('林地无法启动', `${error instanceof Error ? error.message : String(error)}\n\n日志：${path.join(logDir, 'desktop.log')}`);
      app.exit(1);
    }
  });

  app.on('window-all-closed', () => {
    app.quit();
  });

  app.on('before-quit', (event) => {
    if (shuttingDown) return;
    event.preventDefault();
    shuttingDown = true;
    quitting = true;
    void stopEngine().finally(() => app.quit());
  });
}
