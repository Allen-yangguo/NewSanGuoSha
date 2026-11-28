/**
 * 小程序原生能力封装：分级提示（tip）与触感反馈（haptic）
 *
 * 这两块都是「打错就静默失效」的代码：toast 传了长文案只是显示不全，
 * 震动在开发者工具里本来就不生效，真机才发现不对。所以用桩断言调用形态。
 *
 * 用法：node test/wx-native.js
 */
const assert = require('assert');
const path = require('path');

const storage = new Map();
const toasts = [];
const modals = [];
const vibs = [];

global.wx = {
  getStorageSync: k => (storage.has(k) ? storage.get(k) : ''),
  setStorageSync: (k, v) => storage.set(k, v),
  removeStorageSync: k => storage.delete(k),
  showToast: o => toasts.push(o),
  showModal: o => modals.push(o),
  setInnerAudioOption: () => {},
  vibrateShort: o => {
    vibs.push(o && o.type);
    if (o && typeof o.fail === 'function') o.fail({ errMsg: 'not supported' });
  },
};

const root = path.resolve(__dirname, '..', 'miniprogram', 'utils');
const tip = require(path.join(root, 'tip.js'));
const haptic = require(path.join(root, 'haptic.js'));
const sfx = require(path.join(root, 'sfx.js'));

let passed = 0;
const failures = [];
function ok(name, fn) {
  try {
    fn();
    passed += 1;
    console.log('  ✓ ' + name);
  } catch (e) {
    failures.push(name + ' → ' + (e && e.message));
    console.log('  ✗ ' + name + '  → ' + (e && e.message));
  }
}

const reset = () => {
  toasts.length = 0;
  modals.length = 0;
  vibs.length = 0;
};

console.log('=== 1. 分级提示 ===');
ok('短文案走 toast（不打断操作）', () => {
  reset();
  tip.tip('已刷新');
  assert.strictEqual(toasts.length, 1);
  assert.strictEqual(modals.length, 0);
  assert.strictEqual(toasts[0].title, '已刷新');
  assert.strictEqual(toasts[0].icon, 'none');
});

ok('正好 16 字仍走 toast（边界）', () => {
  reset();
  const msg = '一二三四五六七八九十一二三四五六';
  assert.strictEqual(msg.length, tip.TOAST_MAX);
  tip.tip(msg);
  assert.strictEqual(toasts.length, 1);
  assert.strictEqual(modals.length, 0);
});

ok('超长文案改走 modal（hint.js 的排错指引不会被截半句）', () => {
  reset();
  const msg = '连接超时：192.168.1.5:3000 无响应。检查服务端是否已启动、端口是否正确、手机与电脑是否同一 Wi-Fi';
  assert.ok(msg.length > tip.TOAST_MAX);
  tip.tip(msg);
  assert.strictEqual(toasts.length, 0);
  assert.strictEqual(modals.length, 1);
  assert.strictEqual(modals[0].content, msg);
  assert.strictEqual(modals[0].showCancel, false);
  assert.strictEqual(modals[0].confirmText, '知道了');
});

ok('空文案不弹任何东西', () => {
  reset();
  tip.tip('');
  tip.tip(null);
  tip.tip(undefined);
  assert.strictEqual(toasts.length + modals.length, 0);
});

ok('错误对象取 message，标题为「出错了」', () => {
  reset();
  tip.err(new Error('入座失败'));
  assert.strictEqual(toasts[0].title, '入座失败');
  assert.strictEqual(toasts.length, 1);
});

ok('错误对象没消息时用兜底文案', () => {
  reset();
  tip.err({}, '网络异常');
  assert.strictEqual(toasts[0].title, '网络异常');
});

console.log('\n=== 2. 触感反馈 ===');
ok('音效开着时震动，档位透传', () => {
  reset();
  sfx.setEnabled(true);
  haptic.heavy();
  assert.deepStrictEqual(vibs, ['heavy']);
});

ok('音效关掉后不震动（用户要的是安静）', () => {
  reset();
  sfx.setEnabled(false);
  haptic.light();
  haptic.medium();
  haptic.heavy();
  assert.deepStrictEqual(vibs, []);
  sfx.setEnabled(true);
});

ok('宿主不支持 vibrateShort 时静默跳过', () => {
  const saved = global.wx.vibrateShort;
  delete global.wx.vibrateShort;
  try {
    reset();
    haptic.heavy();
    assert.deepStrictEqual(vibs, []);
  } finally {
    global.wx.vibrateShort = saved;
  }
});

console.log(`\n通过：${passed} · 失败：${failures.length}`);
if (failures.length) {
  console.log('失败项：\n - ' + failures.join('\n - '));
  process.exitCode = 1;
} else {
  console.log('🎉 原生能力封装通过');
}
process.exit(process.exitCode || 0);
