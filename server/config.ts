import path from 'node:path';

export function dataDir(): string {
  return path.resolve(process.env.OAH_DATA_DIR || path.join(process.cwd(), 'data'));
}

export function port(): number {
  return Number(process.env.OAH_PORT || 4317);
}

export function runTimeoutMs(): number {
  return Number(process.env.OAH_RUN_TIMEOUT_MS || 30 * 60 * 1000);
}

export function demoDelayMs(): number {
  return Number(process.env.OAH_DEMO_DELAY_MS || 550);
}

export function maxConcurrent(): number {
  return Number(process.env.OAH_MAX_CONCURRENT || 4);
}

export function seedDemoEnabled(): boolean {
  return process.env.OAH_SEED_DEMO !== '0';
}

export const APP_VERSION = '0.1.0';
