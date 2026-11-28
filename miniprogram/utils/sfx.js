/**
 * 小程序音效/音乐管理（wx.createInnerAudioContext）
 *
 * 音频素材不走 CDN：18 个点音 + 1 段 24s 循环 BGM 共约 280 KB，
 * 直接打进主包（见 scripts/mp/gen-audio.js），所以：
 *   - 不占 downloadFile 合法域名，不用备案，体验版/局域网内测都能响
 *   - 单机模式断网也有声
 *
 * 两个开关分别持久化：音效（sgsSfx）与音乐（sgsBgm），默认都开。
 * 音频只做表现层，任何异常都吞掉，不能影响对局。
 */
const manifest = require('../assets/audio/manifest');

const BASE = '/assets/audio/';
/** 兜底路径：个别机型对包内绝对路径的解析不一样，onError 时换相对路径再试一次 */
const BASE_RELATIVE = 'assets/audio/';

const KEY_SFX = 'sgsSfx';
const KEY_BGM = 'sgsBgm';

/** 同类型音效最小间隔（ms）：出牌事件与伤害事件几乎同时到达，靠它去重 */
const THROTTLE = {
  tap: 60,
  play: 50,
  hitLight: 160,
  hitHeavy: 160,
  armorLight: 80,
  armorHeavy: 80,
  default: 50,
};

const SFX_VOLUME = 0.85;
const BGM_VOLUME = 0.42;

function api() {
  return typeof wx === 'undefined' ? null : wx;
}

function readFlag(key, def) {
  const w = api();
  if (!w || typeof w.getStorageSync !== 'function') return def;
  try {
    const v = w.getStorageSync(key);
    if (v === '' || v === undefined || v === null) return def;
    return v === true || v === 1 || v === '1';
  } catch (e) {
    return def;
  }
}

function writeFlag(key, on) {
  const w = api();
  if (!w || typeof w.setStorageSync !== 'function') return;
  try {
    w.setStorageSync(key, on ? '1' : '0');
  } catch (e) {
    /* 忽略 */
  }
}

const state = {
  enabled: true,
  bgmOn: true,
  inited: false,
  /** type -> InnerAudioContext */
  ctxs: {},
  /** type -> 上次播放时间戳 */
  lastAt: {},
  /** 加载失败的类型，不再重试 */
  broken: {},
  bgmCtx: null,
  /** 业务上「应该」在放 BGM（用于切后台/中断后恢复） */
  bgmWanted: false,
};

function init() {
  if (state.inited) return;
  state.inited = true;
  state.enabled = readFlag(KEY_SFX, true);
  state.bgmOn = readFlag(KEY_BGM, true);

  const w = api();
  if (!w) return;
  // 统一设置：遵循系统静音开关（用户开静音就是不想被打扰），可与其他音频共存
  if (typeof w.setInnerAudioOption === 'function') {
    try {
      w.setInnerAudioOption({ obeyMuteSwitch: true, mixWithOther: true, speakerOn: true });
    } catch (e) {
      /* 低版本忽略 */
    }
  }
  // 来电/其他 App 打断：暂停 BGM，结束后按需恢复
  if (typeof w.onAudioInterruptionBegin === 'function') {
    w.onAudioInterruptionBegin(() => pauseBgm());
  }
  if (typeof w.onAudioInterruptionEnd === 'function') {
    w.onAudioInterruptionEnd(() => {
      if (state.bgmWanted && state.bgmOn) playBgmInternal();
    });
  }
}

/** 取（或创建）某个音效的播放实例 */
function ctxOf(type) {
  if (state.ctxs[type]) return state.ctxs[type];
  const meta = manifest.sounds[type];
  if (!meta) return null;
  const w = api();
  if (!w || typeof w.createInnerAudioContext !== 'function') return null;

  const ctx = w.createInnerAudioContext();
  ctx.autoplay = false;
  ctx.loop = false;
  ctx.volume = SFX_VOLUME;
  ctx.src = BASE + meta.file;

  let retried = false;
  ctx.onError(err => {
    // 包内路径解析失败：去掉开头的 / 再试一次
    if (!retried) {
      retried = true;
      ctx.src = BASE_RELATIVE + meta.file;
      return;
    }
    state.broken[type] = true;
    if (typeof console !== 'undefined') {
      console.warn('[sfx] 播放失败', type, err && (err.errMsg || err.errCode));
    }
  });

  state.ctxs[type] = ctx;
  return ctx;
}

/**
 * 播放一个音效
 * @param {string} type manifest.sounds 的键
 */
function play(type) {
  init();
  if (!state.enabled || !type) return;
  if (!manifest.sounds[type] || state.broken[type]) return;

  const now = Date.now();
  const gap = THROTTLE[type] === undefined ? THROTTLE.default : THROTTLE[type];
  if (state.lastAt[type] && now - state.lastAt[type] < gap) return;
  state.lastAt[type] = now;

  const ctx = ctxOf(type);
  if (!ctx) return;
  try {
    if (ctx.paused === false) ctx.stop();
    ctx.play();
  } catch (e) {
    state.broken[type] = true;
  }
}

/** 预热：进对局前把常用音效实例建好，减少首次播放延迟 */
function warmup(list) {
  init();
  const types = list || Object.keys(manifest.sounds);
  for (let i = 0; i < types.length; i++) {
    if (!state.broken[types[i]]) ctxOf(types[i]);
  }
}

/**
 * 把播放入口挂到 wx.__sgsSfx 上
 * 单机引擎是 esbuild 打包的独立单文件（scripts/mp/sfx-stub.js 把 soundManager.play 转到这里），
 * 它不 require 本模块，只能通过全局钩子回调
 */
function installBridge() {
  const w = api();
  if (!w) return false;
  w.__sgsSfx = type => play(type);
  return true;
}

function isEnabled() {
  init();
  return state.enabled;
}

function setEnabled(on) {
  init();
  state.enabled = !!on;
  writeFlag(KEY_SFX, state.enabled);
  return state.enabled;
}

function toggleSfx() {
  return setEnabled(!isEnabled());
}

// ===================== 背景音乐 =====================

function isBgmOn() {
  init();
  return state.bgmOn;
}

function setBgmOn(on) {
  init();
  state.bgmOn = !!on;
  writeFlag(KEY_BGM, state.bgmOn);
  if (!state.bgmOn) stopBgm();
  return state.bgmOn;
}

function toggleBgm() {
  return setBgmOn(!isBgmOn());
}

function bgmCtxOf() {
  if (state.bgmCtx) return state.bgmCtx;
  const w = api();
  if (!w || typeof w.createInnerAudioContext !== 'function' || !manifest.bgm) return null;
  const ctx = w.createInnerAudioContext();
  ctx.autoplay = false;
  ctx.loop = true;
  ctx.volume = BGM_VOLUME;
  ctx.src = BASE + manifest.bgm.file;
  ctx.onError(() => {
    if (ctx.src !== BASE_RELATIVE + manifest.bgm.file) ctx.src = BASE_RELATIVE + manifest.bgm.file;
  });
  state.bgmCtx = ctx;
  return ctx;
}

/** 真正去 play（不做开关判断，供内部与恢复流程使用） */
function playBgmInternal() {
  const ctx = bgmCtxOf();
  if (!ctx) return;
  try {
    if (ctx.paused !== false) ctx.play();
  } catch (e) {
    /* 忽略 */
  }
}

/** 开始 BGM：开关关闭时只记「想要」，不发声 */
function startBgm() {
  init();
  state.bgmWanted = true;
  if (!state.bgmOn) return;
  playBgmInternal();
}

/** 暂停（切页面/切后台）：保留进度与「想要播放」的意图，回来后 resumeBgm 接着放 */
function suspendBgm() {
  if (!state.bgmCtx) return;
  try {
    state.bgmCtx.pause();
  } catch (e) {
    /* 忽略 */
  }
}

/** 从 suspend 状态恢复 */
function resumeBgm() {
  if (!state.bgmWanted || !state.bgmOn) return;
  playBgmInternal();
}

/** 暂停（来电中断等）：同时清掉播放意图，不自动恢复 */
function pauseBgm() {
  state.bgmWanted = false;
  if (!state.bgmCtx) return;
  try {
    state.bgmCtx.pause();
  } catch (e) {
    /* 忽略 */
  }
}

/** 停止并回到开头 */
function stopBgm() {
  state.bgmWanted = false;
  if (!state.bgmCtx) return;
  try {
    state.bgmCtx.stop();
    state.bgmCtx.seek(0);
  } catch (e) {
    /* 忽略 */
  }
}

/** 页面卸载/退出对局时调用：停 BGM，释放所有实例 */
function dispose() {
  stopBgm();
  Object.keys(state.ctxs).forEach(k => {
    const ctx = state.ctxs[k];
    try {
      if (typeof ctx.destroy === 'function') ctx.destroy();
    } catch (e) {
      /* 忽略 */
    }
    delete state.ctxs[k];
  });
  if (state.bgmCtx) {
    try {
      if (typeof state.bgmCtx.destroy === 'function') state.bgmCtx.destroy();
    } catch (e) {
      /* 忽略 */
    }
    state.bgmCtx = null;
  }
  state.lastAt = {};
}

module.exports = {
  manifest: manifest,
  init,
  installBridge,
  play,
  warmup,
  isEnabled,
  setEnabled,
  toggleSfx,
  isBgmOn,
  setBgmOn,
  toggleBgm,
  startBgm,
  suspendBgm,
  resumeBgm,
  pauseBgm,
  stopBgm,
  dispose,
  /** 测试用：当前实例数 */
  _stats: () => ({
    sfx: Object.keys(state.ctxs).length,
    broken: Object.keys(state.broken).length,
    bgm: !!state.bgmCtx,
    enabled: state.enabled,
    bgmOn: state.bgmOn,
  }),
};
