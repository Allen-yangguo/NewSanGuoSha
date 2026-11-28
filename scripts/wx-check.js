#!/usr/bin/env node
/**
 * 微信登录配置自检 · npm run wx:check
 *
 * 只做「凭据是否可用」的验证，不打印 AppSecret / access_token 全文：
 *   1. 检查 .env / .env.local 里是否配置了 WX_APP_ID + WX_APP_SECRET
 *   2. 校验 AppID 形态（wx 开头 + 16 位）
 *   3. 用 client_credential 换一次 access_token —— 能拿到就说明
 *      凭据有效、网络可达、该 AppID 未对当前出口 IP 设限
 *
 * 退出码：0 通过 / 1 未配置 / 2 凭据或网络有问题
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

function parseEnv(text) {
  const out = {};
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

/** 与 server/env.ts 保持一致的加载顺序：.env → .env.local，系统变量优先 */
function loadEnvFile(name) {
  const file = path.join(ROOT, name);
  if (!fs.existsSync(file)) return false;
  const parsed = parseEnv(fs.readFileSync(file, 'utf8'));
  for (const [key, value] of Object.entries(parsed)) {
    if (process.env[key] === undefined) process.env[key] = value;
  }
  return true;
}

const files = ['.env', '.env.local'].filter(loadEnvFile);
const appid = process.env.WX_APP_ID || '';
const secret = process.env.WX_APP_SECRET || '';

const line = (s = '') => console.log(s);
const mask = (s, head = 4, tail = 4) =>
  s.length <= head + tail ? '*'.repeat(s.length) : `${s.slice(0, head)}${'*'.repeat(s.length - head - tail)}${s.slice(-tail)}`;

const ERRCODE_HINT = {
  40013: 'AppID 无效，检查是否复制完整',
  40125: 'AppSecret 无效，去后台重置后重新填入 .env',
  40164: '当前出口 IP 不在白名单。正式号需在「开发管理 → 开发设置 → IP 白名单」加 IP；测试号一般无此限制',
  45009: '接口调用超过日限额',
  45011: '调用太频繁，被限流',
  '-1': '微信系统繁忙，稍后重试',
};

async function main() {
  line('=== 微信小程序登录配置自检 ===');
  line(`env 文件：${files.length ? files.join(' + ') : '（未找到 .env / .env.local）'}`);

  if (!appid || !secret) {
    line('✗ 未配置 WX_APP_ID 或 WX_APP_SECRET');
    line('  → 在项目根目录 .env 里写上这两项，或直接 export 环境变量');
    line('  → 未配置时服务端走 mock 登录（openid 由 code 派生，仅本地联调用）');
    process.exit(1);
  }

  line(`AppID：${appid}`);
  line(`AppSecret：${mask(secret)}（长度 ${secret.length}）`);

  if (!/^wx[0-9a-f]{16}$/i.test(appid)) {
    line('⚠ AppID 形态不符合 wx + 16 位十六进制，仍继续尝试接口验证');
  }

  const url =
    'https://api.weixin.qq.com/cgi-bin/token' +
    `?grant_type=client_credential&appid=${encodeURIComponent(appid)}&secret=${encodeURIComponent(secret)}`;

  let data;
  const started = Date.now();
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
    data = await res.json();
  } catch (err) {
    line(`✗ 请求微信接口失败：${err && err.message ? err.message : err}`);
    line('  → 检查沙箱/服务器出网，或 api.weixin.qq.com 是否可达');
    process.exit(2);
  }
  const cost = Date.now() - started;

  if (data && data.access_token) {
    line(`✓ 凭据有效（${cost}ms），access_token 长度 ${String(data.access_token).length}，有效期 ${data.expires_in}s`);
    line('');
    line('结论：真实登录链路可用 —— 小程序 wx.login 拿 code → 服务端 code2Session → 拿 openid');
    line('      /api/wx/config 会返回 mock:false，客户端不再提示「模拟登录」');
    line('');
    line('注意：这只是凭据检查。要验证 code2Session 真链路，需真机或开发者工具跑一次 wx.login。');
    process.exit(0);
  }

  const code = data && data.errcode;
  line(`✗ 微信返回错误：errcode=${code} errmsg=${data && data.errmsg}`);
  if (ERRCODE_HINT[String(code)]) line(`  → ${ERRCODE_HINT[String(code)]}`);
  process.exit(2);
}

main();
