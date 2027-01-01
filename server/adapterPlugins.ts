import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { RuntimeProfileSettings } from '../shared/types';
import { registerAgentAdapter, RUNTIME_DESCRIPTORS, type RuntimeDescriptor } from './runtimes';

export interface AdapterPluginLoaded {
  file: string;
  id: string;
  label: string;
}

export interface AdapterPluginError {
  file: string;
  message: string;
}

export interface AdapterDiscoveryReport {
  dir: string;
  scannedAt: string;
  loaded: AdapterPluginLoaded[];
  errors: AdapterPluginError[];
}

const loadedFiles = new Set<string>();
let lastReport: AdapterDiscoveryReport | null = null;

export function adapterPluginsDir(dataDir: string): string {
  return process.env.OAH_ADAPTERS_DIR ? path.resolve(process.env.OAH_ADAPTERS_DIR) : path.join(dataDir, 'adapters');
}

export function getLastAdapterDiscoveryReport(): AdapterDiscoveryReport | null {
  return lastReport;
}

function pluginError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Load trusted local ESM adapters from the user's adapter directory. Plugins
 * execute in the engine process, so this directory is a local trust boundary:
 * never copy template files or downloaded scripts into it automatically.
 */
export async function discoverAgentAdapters(dir: string): Promise<AdapterDiscoveryReport> {
  fs.mkdirSync(dir, { recursive: true });
  const loaded: AdapterPluginLoaded[] = [];
  const errors: AdapterPluginError[] = [];
  const files = fs.readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.mjs'))
    .map((entry) => entry.name)
    .sort();

  for (const file of files) {
    const absolute = path.resolve(dir, file);
    if (loadedFiles.has(absolute)) continue;
    try {
      const candidate = await import(`${pathToFileURL(absolute).href}?v=${fs.statSync(absolute).mtimeMs}`);
      const plugin = candidate.default ?? candidate.adapter ?? candidate;
      if (!plugin || typeof plugin !== 'object') throw new Error('插件必须默认导出一个适配器对象。');
      if (typeof plugin.start !== 'function') throw new Error('插件必须导出 start(context) 函数。');
      const raw = plugin.descriptor;
      if (!raw || typeof raw !== 'object') throw new Error('插件缺少 descriptor。');
      const id = String(raw.id || '').trim();
      if (!/^[a-z][a-z0-9-]{1,39}$/.test(id)) throw new Error('descriptor.id 必须是小写字母、数字和连字符，长度 2–40。');
      if (RUNTIME_DESCRIPTORS.some((descriptor) => descriptor.id === id)) throw new Error(`运行方式「${id}」已经存在。`);
      const descriptor: RuntimeDescriptor = {
        id,
        label: String(raw.label || id).trim().slice(0, 80) || id,
        description: String(raw.description || '').slice(0, 1000),
        supportsModel: Boolean(raw.supportsModel),
        supportsResume: Boolean(raw.supportsResume),
        experimental: Boolean(raw.experimental),
        ...(raw.defaultModel != null ? { defaultModel: String(raw.defaultModel).slice(0, 120) } : {}),
        ...(Array.isArray(raw.modelOptions) ? {
          modelOptions: raw.modelOptions
            .filter((option: any) => option && typeof option.id === 'string')
            .map((option: any) => ({ id: String(option.id).slice(0, 120), label: String(option.label || option.id).slice(0, 120) }))
            .slice(0, 60),
        } : {}),
        capabilities: Array.isArray(raw.capabilities) ? raw.capabilities.filter((item: unknown): item is string => typeof item === 'string').slice(0, 30) : undefined,
        permissionNote: typeof raw.permissionNote === 'string' ? raw.permissionNote.slice(0, 1000) : undefined,
        plugin: true,
        profileOnly: true,
      };
      const normalizeSettings = typeof plugin.normalizeSettings === 'function'
        ? (input: unknown) => plugin.normalizeSettings(input) as RuntimeProfileSettings
        : undefined;
      registerAgentAdapter({
        descriptor,
        start: (ctx) => plugin.start(ctx),
        probe: typeof plugin.probe === 'function'
          ? (info) => plugin.probe(info)
          : (info) => ({ ...info, installed: true, available: true, statusLabel: '按配置使用', detail: '外部适配器插件' }),
        normalizeSettings,
      });
      loadedFiles.add(absolute);
      loaded.push({ file, id, label: descriptor.label });
    } catch (error) {
      const message = pluginError(error);
      errors.push({ file, message });
      console.warn(`[woodland] 外部适配器 ${file} 未加载：${message}`);
    }
  }

  lastReport = { dir, scannedAt: new Date().toISOString(), loaded, errors };
  return lastReport;
}
