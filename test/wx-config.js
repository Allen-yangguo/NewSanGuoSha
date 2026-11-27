/**
 * 小程序端服务器地址解析的单元测试（不需要真机/微信环境）
 *   node test/wx-config.js
 */
const assert = require('assert');
const path = require('path');

// 用内存版 wx 存储替换全局 wx
const store = new Map();
global.wx = {
  getStorageSync: k => (store.has(k) ? store.get(k) : ''),
  setStorageSync: (k, v) => store.set(k, v),
  removeStorageSync: k => store.delete(k),
};

const cfg = require(path.resolve(__dirname, '..', 'miniprogram', 'utils', 'config.js'));

let passed = 0;
const cases = [];
function check(name, fn) {
  cases.push({ name, fn });
}

check('默认地址走本机明文', () => {
  cfg.resetHost();
  assert.strictEqual(cfg.getHost(), '127.0.0.1:3000');
  assert.strictEqual(cfg.httpBase(), 'http://127.0.0.1:3000');
  assert.strictEqual(cfg.wsUrl(), 'ws://127.0.0.1:3000/ws');
});

check('局域网 IP 自动用 http/ws', () => {
  cfg.setHost('192.168.1.5:3000');
  assert.strictEqual(cfg.httpBase(), 'http://192.168.1.5:3000');
  assert.strictEqual(cfg.wsUrl(), 'ws://192.168.1.5:3000/ws');
  assert.strictEqual(cfg.describe().lan, true);
  assert.ok(cfg.describe().label.indexOf('局域网') > 0);
});

check('10/172.16 段同样识别为局域网', () => {
  cfg.setHost('10.0.0.7:3000');
  assert.strictEqual(cfg.httpBase(), 'http://10.0.0.7:3000');
  cfg.setHost('172.20.3.9:3000');
  assert.strictEqual(cfg.httpBase(), 'http://172.20.3.9:3000');
  assert.strictEqual(cfg.describe('172.31.1.1').lan, true);
});

check('域名未写协议默认 https/wss', () => {
  cfg.setHost('game.example.com');
  assert.strictEqual(cfg.httpBase(), 'https://game.example.com');
  assert.strictEqual(cfg.wsUrl(), 'wss://game.example.com/ws');
  assert.strictEqual(cfg.describe().secure, true);
});

check('粘贴完整 URL 会自动规整', () => {
  cfg.setHost('https://game.example.com/');
  assert.strictEqual(cfg.getHost(), 'game.example.com');
  assert.strictEqual(cfg.wsUrl(), 'wss://game.example.com/ws');

  cfg.setHost('wss://game.example.com/ws');
  assert.strictEqual(cfg.getHost(), 'game.example.com');
  assert.strictEqual(cfg.wsUrl(), 'wss://game.example.com/ws');

  cfg.setHost('http://192.168.1.5:8080/api');
  assert.strictEqual(cfg.getHost(), '192.168.1.5:8080');
  assert.strictEqual(cfg.httpBase(), 'http://192.168.1.5:8080');
});

check('显式 ws:// 不会被升级成 wss', () => {
  cfg.setHost('ws://192.168.1.9:3001');
  assert.strictEqual(cfg.wsUrl(), 'ws://192.168.1.9:3001/ws');
});

check('空地址抛错、不覆盖已保存值', () => {
  cfg.setHost('192.168.1.5:3000');
  assert.throws(() => cfg.setHost('   '), /不能为空/);
  assert.strictEqual(cfg.getHost(), '192.168.1.5:3000');
});

check('重置回默认', () => {
  cfg.setHost('192.168.1.5:3000');
  cfg.resetHost();
  assert.strictEqual(cfg.getHost(), '127.0.0.1:3000');
});

check('isLanHost 边界', () => {
  assert.strictEqual(cfg.isLanHost('192.168.0.1'), true);
  assert.strictEqual(cfg.isLanHost('localhost:3000'), true);
  assert.strictEqual(cfg.isLanHost('127.0.0.1:3000'), true);
  assert.strictEqual(cfg.isLanHost('8.8.8.8'), false);
  assert.strictEqual(cfg.isLanHost('game.example.com'), false);
  // 172.15 / 172.32 不属于私网段
  assert.strictEqual(cfg.isLanHost('172.15.0.1'), false);
  assert.strictEqual(cfg.isLanHost('172.32.0.1'), false);
});

for (const c of cases) {
  try {
    c.fn();
    passed += 1;
    console.log('  ✓ ' + c.name);
  } catch (e) {
    console.log('  ✗ ' + c.name + '  → ' + e.message);
    process.exitCode = 1;
  }
}

console.log(`\n通过：${passed}/${cases.length}`);
if (process.exitCode) {
  console.log('存在失败用例');
} else {
  console.log('全部通过');
}
