/**
 * 小程序静态自检：在上传前把「路径写错 / 事件方法没定义 / 页面文件缺失」这类
 * 只有真机才暴露的问题提前挡住。不依赖微信服务器，随时可跑。
 *
 * 用法：node test/mp-static-check.js
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', 'miniprogram');
let pass = 0;
const fails = [];
function ok(name, cond, detail) {
  if (cond) { pass++; }
  else { fails.push(name + (detail ? ' → ' + detail : '')); }
}

function walk(dir, ext, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p, ext, out);
    else if (ext.includes(path.extname(p))) out.push(p);
  }
  return out;
}

// 1. 配置文件合法
console.log('=== 1. 配置文件 ===');
const jsonFiles = [path.resolve(ROOT, '..', 'project.config.json'), path.resolve(ROOT, 'app.json'), ...walk(ROOT, ['.json'])];
for (const f of jsonFiles) {
  let valid = true;
  try { JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { valid = false; }
  ok(path.relative(ROOT, f) + ' 合法 JSON', valid);
}

// 1b. project.config.json 的 appid 必须与服务端 .env 的 WX_APP_ID 一致
//     （两处不一致的典型症状：真机登录报 40013 / 拿到的 openid 对不上）
{
  const projPath = path.resolve(ROOT, '..', 'project.config.json');
  const proj = JSON.parse(fs.readFileSync(projPath, 'utf8'));
  const envPath = path.resolve(ROOT, '..', '.env');
  let envAppId = '';
  if (fs.existsSync(envPath)) {
    for (const raw of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const m = raw.match(/^\s*WX_APP_ID\s*=\s*(.+?)\s*$/);
      if (m) envAppId = m[1].replace(/^["']|["']$/g, '');
    }
  }
  if (envAppId) {
    ok('appid 与 .env 一致', proj.appid === envAppId, `project=${proj.appid} env=${envAppId.slice(0, 6)}***`);
  } else {
    ok('appid 已填写（无 .env 时跳过一致性校验）', !!proj.appid);
  }
}

// 2. app.json 里注册的页面文件齐全
console.log('=== 2. 页面完整性 ===');
const app = JSON.parse(fs.readFileSync(path.resolve(ROOT, 'app.json'), 'utf8'));
for (const p of app.pages || []) {
  for (const ext of ['.js', '.wxml', '.wxss', '.json']) {
    ok(p + ext + ' 存在', fs.existsSync(path.join(ROOT, p + ext)));
  }
}

// 3. JS 里的 require 路径都能解析
console.log('=== 3. require 路径 ===');
const jsFiles = walk(ROOT, ['.js']).filter(f => !f.includes('/core/'));
let requireCount = 0;
for (const f of jsFiles) {
  const src = fs.readFileSync(f, 'utf8');
  const re = /require\(['"](\.[^'"]+)['"]\)/g;
  let m;
  while ((m = re.exec(src))) {
    requireCount++;
    const target = path.resolve(path.dirname(f), m[1]);
    const resolved = ['', '.js', '.json', '/index.js'].some(suf => fs.existsSync(target + suf));
    ok(path.relative(ROOT, f) + ' → ' + m[1], resolved);
  }
}
console.log('  共检查 ' + requireCount + ' 处 require');

// 4. WXML 中的事件绑定方法必须在对应 JS 里定义
console.log('=== 4. 事件绑定 ===');
const wxmlFiles = walk(ROOT, ['.wxml']);
let bindCount = 0;
for (const w of wxmlFiles) {
  const jsPath = w.replace(/\.wxml$/, '.js');
  if (!fs.existsSync(jsPath)) continue;
  const jsSrc = fs.readFileSync(jsPath, 'utf8');
  const wxml = fs.readFileSync(w, 'utf8');
  const re = /\b(?:bind|catch)[:a-zA-Z]*\s*=\s*["']([^"']+)["']/g;
  let m;
  while ((m = re.exec(wxml))) {
    const name = m[1].trim();
    if (!/^[A-Za-z_$][\w$]*$/.test(name)) continue;
    bindCount++;
    // 方法定义在 Page({...}) 或 Component({ methods:{...} }) 里，统一按 `name(` 或 `name:` 匹配
    const defined = new RegExp('(^|[\\s,{])' + name + '\\s*[(:]', 'm').test(jsSrc);
    ok(path.relative(ROOT, w) + ' → ' + name + '()', defined);
  }
}
console.log('  共检查 ' + bindCount + ' 处事件绑定');

// 5. WXML 标签配对（粗检）
console.log('=== 5. WXML 标签配对 ===');
for (const w of wxmlFiles) {
  const src = fs.readFileSync(w, 'utf8');
  const stack = [];
  const re = /<\/?([a-zA-Z][\w-]*)[^>]*?(\/?)>/g;
  let m;
  let bad = '';
  while ((m = re.exec(src))) {
    const [full, tag, selfClose] = m;
    if (/^(image|input|icon|import|include|wxs|slot)$/.test(tag)) continue;
    if (full.startsWith('</')) {
      if (stack.pop() !== tag) { bad = '闭合标签不匹配 </' + tag + '>'; break; }
    } else if (!selfClose && !/\/$/.test(full)) {
      stack.push(tag);
    }
  }
  if (!bad && stack.length) bad = '未闭合: ' + stack.slice(-3).join(',');
  ok(path.relative(ROOT, w) + ' 标签配对', !bad, bad);
}

console.log('\n通过：' + pass + ' · 失败：' + fails.length);
if (fails.length) {
  console.log('失败项：\n - ' + fails.join('\n - '));
  process.exitCode = 1;
} else {
  console.log('🎉 小程序静态自检全部通过，可以上传');
}
process.exit(process.exitCode || 0);
