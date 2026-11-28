/**
 * 把「核心引擎 + 单机适配层」打成小程序可直接 require 的单文件
 *
 * 为什么用 esbuild 而不是 tsc：
 *   1. 源码用 @core/* 别名，tsc 不会重写路径，产物在小程序里 require 不到
 *   2. localEngine 依赖 client/src/audio/SoundManager（浏览器 AudioContext），
 *      这里换成桩，播放请求转给小程序侧（wx.__sgsSfx）
 *
 * 产物：miniprogram/core/localEngine.js（已 gitignore，构建时生成）
 * 用法：npm run sync:core
 */
const esbuild = require('esbuild');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const entry = path.join(root, 'client', 'src', 'engine', 'localEngine.ts');
const coreDir = path.join(root, 'assets', 'scripts', 'core');
const sfxStub = path.join(__dirname, 'mp', 'sfx-stub.js');
const outDir = path.join(root, 'miniprogram', 'core');
const outfile = path.join(outDir, 'localEngine.js');

async function main() {
  fs.mkdirSync(outDir, { recursive: true });

  await esbuild.build({
    entryPoints: [entry],
    outfile: outfile,
    bundle: true,
    format: 'cjs',
    platform: 'neutral',
    // 降到 es2017：避免产物里出现 ?. / ??，老版本 iOS 的 JavaScriptCore 不认
    target: ['es2017'],
    logLevel: 'warning',
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [
      {
        name: 'mp-resolve',
        setup(build) {
          // @core/xxx → assets/scripts/core/xxx.ts
          build.onResolve({ filter: /^@core\// }, args => {
            const name = args.path.slice('@core/'.length);
            return { path: path.join(coreDir, name + '.ts') };
          });
          // 浏览器音效模块 → 小程序桩
          build.onResolve({ filter: /SoundManager$/ }, () => ({ path: sfxStub }));
        },
      },
    ],
  });

  const size = fs.statSync(outfile).size;
  const code = fs.readFileSync(outfile, 'utf8');
  if (/require\(["']@core\//.test(code)) {
    throw new Error('产物里仍有 @core 别名，打包未生效');
  }
  console.log(
    `[sync-core] 已生成 miniprogram/core/localEngine.js（${(size / 1024).toFixed(1)} KB）`,
  );
}

main().catch(err => {
  console.error('[sync-core] 打包失败：', err.message);
  process.exit(1);
});
