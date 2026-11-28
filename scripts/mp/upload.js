#!/usr/bin/env node
/**
 * 用微信官方 miniprogram-ci 上传体验版 / 生成预览二维码（Linux 无 GUI 可用）
 *
 * 前置：在 mp 后台「开发管理 → 开发设置 → 小程序代码上传密钥」生成密钥，
 *      下载 private.key 放到本目录，或把路径通过 MP_KEY_PATH 指定。
 *      若开了 IP 白名单，需把本机出口 IP 加进去（脚本启动时会打印）。
 *
 * 用法：
 *   MP_APPID=wx... MP_KEY_PATH=scripts/mp/private.key npm run mp:preview   # 生成预览二维码
 *   MP_APPID=wx... MP_KEY_PATH=scripts/mp/private.key npm run mp:upload    # 上传体验版
 *
 * 也可把参数写进 scripts/mp/.env（该文件已 gitignore，不会泄露密钥）。
 */
const fs = require('fs');
const path = require('path');

// 轻量读取 .env（不引第三方依赖）
const envPath = path.resolve(__dirname, '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const ci = require('miniprogram-ci');
const ROOT = path.resolve(__dirname, '..', '..');

const appid = process.env.MP_APPID || '';
const keyPath = path.resolve(ROOT, process.env.MP_KEY_PATH || 'scripts/mp/private.key');
const version = process.env.MP_VERSION || '1.0.0';
const desc = process.env.MP_DESC || '三国卡牌对战 · 体验版内测';
const action = process.argv[2] || 'preview';

function fail(msg) {
  console.error('✗ ' + msg);
  process.exit(1);
}

if (!/^wx[0-9a-f]{16}$/i.test(appid)) {
  fail('缺少合法的 MP_APPID（形如 wx1234567890abcdef），请设置环境变量或写入 scripts/mp/.env');
}
if (!fs.existsSync(keyPath)) {
  fail('找不到上传密钥：' + keyPath + '\n  请在 mp 后台生成「小程序代码上传密钥」并下载到此路径，或用 MP_KEY_PATH 指定');
}

// 同步 core 产物（该目录被 gitignore，新克隆/上传前必须保证存在）
const coreFile = path.resolve(ROOT, 'miniprogram/core/localEngine.js');
if (!fs.existsSync(coreFile)) {
  fail('缺少 miniprogram/core/localEngine.js，请先运行 npm run sync:core');
}

const project = new ci.Project({
  appid,
  type: 'miniProgram',
  projectPath: ROOT,
  privateKeyPath: keyPath,
  ignores: ['node_modules/**/*', 'miniprogram/core/**/*.map'],
});

const setting = {
  es6: true,
  enhance: true,
  postcss: true,
  minified: true,
  urlCheck: false, // 内测期关闭合法域名校验（局域网 IP 联调需要）
};

async function main() {
  console.log('AppID:', appid);
  console.log('项目:', ROOT);
  console.log('出口 IP（如开了 IP 白名单需加入）: 见启动日志或访问 https://ifconfig.me/ip');

  if (action === 'upload') {
    await ci.upload({ project, version, desc, setting, onProgressUpdate: console.log });
    console.log('✓ 体验版上传成功，请到 mp 后台「版本管理 → 体验版」查看');
  } else if (action === 'preview') {
    const out = path.resolve(ROOT, 'mp-preview-qrcode.png');
    await ci.preview({
      project,
      desc,
      setting,
      qrcodeFormat: 'image',
      qrcodeOutputDest: out,
      onProgressUpdate: console.log,
    });
    console.log('✓ 预览二维码已生成：' + out);
    console.log('  用微信「扫一扫」打开，或用开发者工具「预览」 — 有效期约 25 分钟');
  } else {
    fail('未知操作：' + action + '（只支持 preview / upload）');
  }
}

main().catch(e => {
  console.error('✗ 失败：', e && (e.stack || e.message || e));
  process.exit(1);
});
