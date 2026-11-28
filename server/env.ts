/**
 * 极简 .env 加载器（零依赖，无需 dotenv）
 *
 * 启动时读取项目根目录下的 `.env` 与 `.env.local`：
 *  - `.env`       放默认配置（AppID 等非敏感项也可）
 *  - `.env.local` 放本机私有配置，优先级更高，同样不进版本库
 *  - 真正的系统环境变量优先级最高，不会被文件覆盖（便于部署时用平台注入）
 *
 * 仅支持 `KEY=VALUE` / `#` 注释 / 单双引号包裹，够用即可。
 */
import * as fs from 'fs';
import * as path from 'path';

function findProjectRoot(start: string): string {
  let dir = start;
  for (let i = 0; i < 5; i++) {
    if (fs.existsSync(path.join(dir, 'package.json'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return process.cwd();
}

function parseEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key) out[key] = value;
  }
  return out;
}

/** 已加载的 env 文件（供诊断日志用） */
export const loadedEnvFiles: string[] = [];

function loadEnv(): void {
  const root = findProjectRoot(__dirname);
  const fromSystem = new Set(Object.keys(process.env));

  for (const name of ['.env', '.env.local']) {
    const file = path.join(root, name);
    if (!fs.existsSync(file)) continue;
    let parsed: Record<string, string>;
    try {
      parsed = parseEnv(fs.readFileSync(file, 'utf8'));
    } catch {
      continue;
    }
    for (const [key, value] of Object.entries(parsed)) {
      if (fromSystem.has(key)) continue;
      process.env[key] = value;
    }
    loadedEnvFiles.push(name);
  }
}

loadEnv();
