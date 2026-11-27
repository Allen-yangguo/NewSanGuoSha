/**
 * 把引擎核心（assets/scripts/core）同步到 miniprogram/core，供单机模式复用。
 * 编译为 CommonJS，小程序端直接 require，不依赖开发者工具的 TS 编译插件。
 *
 * 用法：node scripts/sync-core.js
 */
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const src = path.join(root, 'assets', 'scripts', 'core');
const out = path.join(root, 'miniprogram', 'core');

fs.mkdirSync(out, { recursive: true });
for (const file of fs.readdirSync(src)) {
  if (file.endsWith('.ts')) fs.copyFileSync(path.join(src, file), path.join(out, file));
}

execSync(
  `npx tsc ${path.join(src, '*.ts')} --outDir ${out} --module commonjs --target ES2020 --skipLibCheck --moduleResolution node`,
  { cwd: root, stdio: 'inherit' },
);

// 产物是 .js，删掉拷贝进来的 .ts 源文件，避免小程序重复编译
for (const file of fs.readdirSync(out)) {
  if (file.endsWith('.ts')) fs.unlinkSync(path.join(out, file));
}
console.log(`[sync-core] 已同步 ${fs.readdirSync(out).length} 个文件到 miniprogram/core`);
