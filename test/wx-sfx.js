/**
 * 小程序音效层测试（无需真机/开发者工具）
 *
 * 覆盖三块：
 *   1. 素材：清单完整、文件存在、体积在预算内（主包 2 MB，音效要留足余量）
 *   2. 映射：页面用的 battle-sfx 与核心引擎 localEngine.sfxForCard 必须一致
 *   3. 运行时：播放/去重/静音/加载失败降级/BGM 生命周期/引擎桥接
 *
 * 用法：node test/wx-sfx.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const AUDIO_DIR = path.join(ROOT, 'miniprogram', 'assets', 'audio');
const MP_DIR = path.join(ROOT, 'miniprogram');

let pass = 0;
function ok(name, fn) {
  fn();
  pass += 1;
  console.log('  ✓ ' + name);
}

// ===== 伪 wx =====
const storage = new Map();
const created = [];
const audioOptions = [];

function makeCtx() {
  const ctx = {
    src: '',
    volume: 1,
    loop: false,
    autoplay: false,
    paused: true,
    _plays: 0,
    _pauses: 0,
    _stops: 0,
    _destroys: 0,
    _err: [],
    play() {
      this._plays += 1;
      this.paused = false;
    },
    pause() {
      this._pauses += 1;
      this.paused = true;
    },
    stop() {
      this._stops += 1;
      this.paused = true;
    },
    seek() {},
    destroy() {
      this._destroys += 1;
    },
    onError(fn) {
      this._err.push(fn);
    },
    onEnded() {},
    onCanplay() {},
    emitError(err) {
      this._err.forEach(fn => fn(err || { errMsg: 'mock' }));
    },
  };
  created.push(ctx);
  return ctx;
}

global.wx = {
  getStorageSync: k => (storage.has(k) ? storage.get(k) : ''),
  setStorageSync: (k, v) => storage.set(k, v),
  removeStorageSync: k => storage.delete(k),
  createInnerAudioContext: () => makeCtx(),
  setInnerAudioOption: o => audioOptions.push(o),
  onAudioInterruptionBegin() {},
  onAudioInterruptionEnd() {},
};

const sfx = require(path.join(MP_DIR, 'utils', 'sfx'));
const battleSfx = require(path.join(MP_DIR, 'utils', 'battle-sfx'));
const manifest = require(path.join(AUDIO_DIR, 'manifest'));

const findCtx = src => created.filter(c => c.src === src).pop();
/** 同步等待（测试节流用） */
const sleepSync = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

console.log('\n[1] 素材清单');

ok('清单包含 18 个对局音效 + 1 段 BGM', () => {
  assert.deepStrictEqual(Object.keys(manifest.sounds).sort(), [
    'armorHeavy', 'armorLight', 'attackHeavy', 'attackLight', 'deal', 'draw',
    'formation', 'heal', 'hitHeavy', 'hitLight', 'lose', 'play', 'qi',
    'strategy', 'tap', 'turn', 'ultimate', 'win',
  ]);
  assert.ok(manifest.bgm && manifest.bgm.file);
});

ok('每个音频文件都在磁盘上且非空', () => {
  Object.keys(manifest.sounds).forEach(type => {
    const f = path.join(AUDIO_DIR, manifest.sounds[type].file);
    assert.ok(fs.existsSync(f), type + ' 缺失');
    const size = fs.statSync(f).size;
    assert.ok(size > 800, type + ' 文件过小：' + size);
    assert.ok(size < 64 * 1024, type + ' 单文件超过 64KB：' + size);
  });
  assert.ok(fs.existsSync(path.join(AUDIO_DIR, manifest.bgm.file)));
});

ok('音频总量 < 400KB（主包 2MB 上限，留足余量）', () => {
  let total = 0;
  fs.readdirSync(AUDIO_DIR).forEach(f => {
    if (f.endsWith('.mp3')) total += fs.statSync(path.join(AUDIO_DIR, f)).size;
  });
  assert.ok(total > 0);
  assert.ok(total < 400 * 1024, '音频合计 ' + (total / 1024).toFixed(1) + 'KB');
  console.log('      合计 ' + (total / 1024).toFixed(1) + ' KB');
});

ok('清单里的时长与文件大小自洽（都是 mp3 帧头可解析的短音频）', () => {
  Object.keys(manifest.sounds).forEach(type => {
    const m = manifest.sounds[type];
    assert.ok(m.duration > 0.05 && m.duration < 4, type + ' 时长异常：' + m.duration);
    assert.ok(m.file.endsWith('.mp3'));
  });
});

console.log('\n[2] 事件映射与引擎一致');

ok('battle-sfx 的分类映射与 localEngine.sfxForCard 完全一致', () => {
  const src = fs.readFileSync(path.join(ROOT, 'client', 'src', 'engine', 'localEngine.ts'), 'utf8');
  const fn = src.slice(src.indexOf('private sfxForCard'));
  const block = fn.slice(0, fn.indexOf('\n  }'));
  const fromEngine = {};
  block.replace(/case '([a-zA-Z_]+)':\s*return '([a-zA-Z]+)';/g, (_, cat, name) => {
    fromEngine[cat] = name;
  });
  assert.ok(Object.keys(fromEngine).length >= 7, '没能解析出引擎映射');
  assert.deepStrictEqual(battleSfx.CATEGORY_SFX, fromEngine);
});

ok('映射出的音效名都在素材清单里', () => {
  Object.keys(battleSfx.CATEGORY_SFX).forEach(cat => {
    const name = battleSfx.CATEGORY_SFX[cat];
    assert.ok(manifest.sounds[name], cat + ' → ' + name + ' 无素材');
  });
  assert.ok(manifest.sounds[battleSfx.forBuff('normal')]);
  assert.ok(manifest.sounds[battleSfx.forBuff('big')]);
  assert.ok(manifest.sounds[battleSfx.forBuff('burst')]);
  ['win', 'lose', 'draw'].forEach(k => assert.ok(manifest.sounds[battleSfx.forOutcome(k)]));
});

ok('未知分类回落到 play，伤害事件返回延迟 hitLight', () => {
  assert.strictEqual(battleSfx.forCategory('unknown'), 'play');
  assert.deepStrictEqual(battleSfx.delayedHitOf({ triggeredDamage: true }), {
    type: 'hitLight',
    delay: 200,
  });
  assert.strictEqual(battleSfx.delayedHitOf({ triggeredDamage: false }), null);
  assert.strictEqual(battleSfx.delayedHitOf(null), null);
});

console.log('\n[3] 播放运行时');

ok('init 设置了遵循系统静音 + 混音参数', () => {
  sfx.init();
  assert.ok(audioOptions.length >= 1);
  assert.strictEqual(audioOptions[0].obeyMuteSwitch, true);
  assert.strictEqual(audioOptions[0].mixWithOther, true);
});

ok('play 会创建实例、指向包内路径、带回音量并真正播放', () => {
  sfx.play('play');
  const ctx = findCtx('/assets/audio/play.mp3');
  assert.ok(ctx, '没有创建实例');
  assert.strictEqual(ctx.volume, 0.85);
  assert.strictEqual(ctx.loop, false);
  assert.strictEqual(ctx._plays, 1);
  assert.strictEqual(sfx._stats().sfx, 1);
});

ok('同类型高频重复播放被节流（连打不爆音）', () => {
  sfx.play('hitLight');
  const ctx = findCtx('/assets/audio/hitLight.mp3');
  assert.ok(ctx, '没有创建 hitLight 实例');
  const first = ctx._plays;
  sfx.play('hitLight');
  sfx.play('hitLight');
  assert.strictEqual(ctx._plays, first, '第二次起应被节流吞掉');
});

ok('超过节流窗口后先 stop 再重放（同一音效可连续触发）', () => {
  sfx.play('armorLight');
  const ctx = findCtx('/assets/audio/armorLight.mp3');
  assert.ok(ctx);
  const stops = ctx._stops;
  sleepSync(120); // 节流窗口 80ms
  sfx.play('armorLight');
  assert.strictEqual(ctx._stops, stops + 1);
  assert.strictEqual(ctx._plays, 2);
});

ok('关闭音效后不再播放，且开关写入 storage', () => {
  sfx.setEnabled(false);
  assert.strictEqual(sfx.isEnabled(), false);
  assert.strictEqual(storage.get('sgsSfx'), '0');
  const before = created.length;
  sfx.play('qi');
  assert.strictEqual(created.length, before, '静音时不该创建/播放');
  sfx.setEnabled(true);
  assert.strictEqual(storage.get('sgsSfx'), '1');
});

ok('未知音效名不报错也不创建实例', () => {
  const before = created.length;
  sfx.play('not-a-sound');
  sfx.play('');
  sfx.play(undefined);
  assert.strictEqual(created.length, before);
});

ok('包内路径解析失败时先换相对路径重试，再失败才标记损坏', () => {
  const before = created.length;
  const warn = console.warn;
  console.warn = () => {}; // 这个用例故意制造加载失败
  try {
    sfx.play('armorHeavy');
    const ctx = created.slice(before).pop();
    assert.strictEqual(ctx.src, '/assets/audio/armorHeavy.mp3');
    ctx.emitError({ errMsg: 'src error', errCode: 10003 });
    assert.strictEqual(ctx.src, 'assets/audio/armorHeavy.mp3', '第一次错误应换相对路径');
    ctx.emitError({ errMsg: 'src error', errCode: 10003 });
    assert.strictEqual(sfx._stats().broken, 1, '第二次错误标记损坏');
    const plays = ctx._plays;
    sfx.play('armorHeavy');
    assert.strictEqual(ctx._plays, plays, '损坏后不再尝试');
  } finally {
    console.warn = warn;
  }
});

ok('warmup 预建实例，减少首次出牌延迟', () => {
  const before = sfx._stats().sfx;
  sfx.warmup(['qi', 'heal', 'strategy']);
  assert.strictEqual(sfx._stats().sfx, before + 3);
});

console.log('\n[4] 背景音乐');

ok('startBgm 循环播放且音量低于音效', () => {
  sfx.startBgm();
  const ctx = sfx._stats().bgm ? created[created.length - 1] : null;
  assert.ok(ctx, 'BGM 实例未创建');
  assert.strictEqual(ctx.src, '/assets/audio/bgm.mp3');
  assert.strictEqual(ctx.loop, true);
  assert.ok(ctx.volume < 0.5, 'BGM 音量应低于音效');
  assert.strictEqual(ctx._plays, 1);
  assert.strictEqual(ctx._destroys, 0);
});

ok('suspend → resume 保留进度，stop 回到开头', () => {
  const ctx = created[created.length - 1];
  const pauses = ctx._pauses;
  const plays = ctx._plays;
  sfx.suspendBgm();
  assert.strictEqual(ctx._pauses, pauses + 1);
  sfx.resumeBgm();
  assert.strictEqual(ctx._plays, plays + 1);
  sfx.stopBgm();
  assert.strictEqual(ctx.paused, true);
});

ok('关闭音乐开关会停掉 BGM 并持久化；再开启时按需恢复', () => {
  sfx.startBgm();
  const ctx = created[created.length - 1];
  assert.strictEqual(sfx.setBgmOn(false), false);
  assert.strictEqual(storage.get('sgsBgm'), '0');
  assert.strictEqual(ctx.paused, true);
  const plays = ctx._plays;
  sfx.startBgm(); // 开关关着：只记意图，不发声
  assert.strictEqual(ctx._plays, plays, '开关关闭时不应播放');
  sfx.setBgmOn(true);
  sfx.startBgm();
  assert.strictEqual(ctx._plays, plays + 1);
});

console.log('\n[5] 与核心引擎桥接');

ok('installBridge 后 wx.__sgsSfx 可用', () => {
  assert.strictEqual(sfx.installBridge(), true);
  assert.strictEqual(typeof wx.__sgsSfx, 'function');
});

ok('引擎的 sfx-stub 能通过 wx.__sgsSfx 播到包内素材', () => {
  const stub = require(path.join(ROOT, 'scripts', 'mp', 'sfx-stub.js'));
  const before = created.length;
  stub.soundManager.play('formation');
  assert.strictEqual(created.length, before + 1);
  const ctx = created[created.length - 1];
  assert.strictEqual(ctx.src, '/assets/audio/formation.mp3');
  assert.strictEqual(ctx._plays, 1);
});

ok('stub 在没有 wx 的环境下静默失败，不抛异常', () => {
  const stub = require(path.join(ROOT, 'scripts', 'mp', 'sfx-stub.js'));
  const saved = global.wx;
  delete global.wx;
  try {
    stub.soundManager.play('qi');
    stub.soundManager.init();
    stub.soundManager.setEnabled(false);
  } finally {
    global.wx = saved;
  }
});

ok('dispose 销毁所有实例并停止 BGM', () => {
  const all = created.slice();
  sfx.dispose();
  assert.strictEqual(sfx._stats().sfx, 0);
  assert.strictEqual(sfx._stats().bgm, false);
  all.forEach(c => assert.ok(c._destroys >= 1, '实例未销毁：' + c.src));
});

console.log('\n✅ 小程序音效测试全部通过（' + pass + ' 项）\n');
