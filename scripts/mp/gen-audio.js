/**
 * 小程序音效素材生成器（无需外部音频素材，纯程序化合成）
 *
 * 为什么另起一套：
 *   - web 版那套 mp3 是 2.8 MB（含 2 MB BGM），远超小程序主包 2 MB 上限；
 *     走 CDN 又要备案域名 + 配 downloadFile 白名单，内测阶段不值当
 *   - 对局音效都是 0.2~1.5 s 的点音，合成一份 32 kHz 单声道 mp3 只有几 KB，
 *     直接打进主包：不依赖网络、不依赖域名、离线单机照样有声
 *
 * 音色按三国题材设计：古筝拨弦（Karplus-Strong）、编钟（非谐和泛音）、
 * 甲片金属（高频簇）、刀风（噪声带通扫频）、战鼓（正弦下滑 + 瞬态）
 *
 * 用法：npm run gen:audio        （需要本机有 ffmpeg）
 * 产物：miniprogram/assets/audio/*.mp3 + manifest.js（均已入库，CI 不需要 ffmpeg）
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const SR = 44100;
const ROOT = path.resolve(__dirname, '..', '..');
const OUT_DIR = path.join(ROOT, 'miniprogram', 'assets', 'audio');
const TMP_DIR = path.join(ROOT, '.tmp-audio');

/** 固定随机种子：同样的代码每次生成同样的字节，git diff 才干净 */
let seed = 0x5a17c0de;
function rand() {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const noise = () => rand() * 2 - 1;

// ===================== 基础工具 =====================

const secToSamples = sec => Math.max(1, Math.round(sec * SR));
const buf = sec => new Float32Array(secToSamples(sec));

function addAt(dst, src, atSec, gain) {
  const off = Math.round((atSec || 0) * SR);
  const g = gain === undefined ? 1 : gain;
  for (let i = 0; i < src.length; i++) {
    const j = off + i;
    if (j >= 0 && j < dst.length) dst[j] += src[i] * g;
  }
  return dst;
}

/** 指数衰减包络 + 起音斜坡（避免爆音） */
function applyEnv(src, attackSec, releaseSec, curve) {
  const n = src.length;
  const a = Math.max(1, Math.round(attackSec * SR));
  const r = Math.max(1, Math.round(releaseSec * SR));
  const pow = curve || 1.8;
  for (let i = 0; i < n; i++) {
    let g = 1;
    if (i < a) g = i / a;
    const left = n - i;
    if (left < r) g *= Math.pow(left / r, pow);
    src[i] *= g;
  }
  return src;
}

/** 尾部淡出，保证循环/连播时没有咔哒声 */
function fadeOut(src, sec) {
  const n = src.length;
  const k = Math.min(n, Math.round(sec * SR));
  for (let i = 0; i < k; i++) src[n - 1 - i] *= i / k;
  return src;
}

function peakOf(src) {
  let p = 0;
  for (let i = 0; i < src.length; i++) p = Math.max(p, Math.abs(src[i]));
  return p;
}

/**
 * 统一听感：按 RMS 对齐响度，再用峰值上限兜底
 * 只做峰值归一的话，短促的打击音会明显偏小（峰值高、能量短）
 */
function normalizeLoudness(src, targetRms, peakCap) {
  const n = src.length;
  if (!n) return src;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += src[i] * src[i];
  const rms = Math.sqrt(sum / n);
  if (rms < 1e-9) return src;
  const gRms = (targetRms === undefined ? 0.13 : targetRms) / rms;
  const gPeak = (peakCap === undefined ? 0.95 : peakCap) / Math.max(peakOf(src), 1e-9);
  const g = Math.min(gRms, gPeak);
  for (let i = 0; i < n; i++) src[i] *= g;
  return src;
}

/** 去直流 + 软限幅，防止多轨叠加后削顶 */
function polish(src) {
  let dc = 0;
  for (let i = 0; i < src.length; i++) dc += src[i];
  dc /= src.length || 1;
  for (let i = 0; i < src.length; i++) {
    let v = src[i] - dc;
    if (v > 1) v = 1;
    else if (v < -1) v = -1;
    src[i] = v;
  }
  return src;
}

// ===================== 音色合成 =====================

/**
 * 古筝/古琴拨弦：Karplus-Strong 延迟线 + 琴体共振
 * @param {number} freq 基频
 * @param {number} dur  时长（秒）
 * @param {object} o    { gain, damp 阻尼(越小衰减越快), body 琴体量, bright 起音亮度 }
 */
function pluck(freq, dur, o) {
  const opt = o || {};
  const n = secToSamples(dur);
  const out = new Float32Array(n);
  const N = Math.max(2, Math.round(SR / freq));
  const line = new Float32Array(N);
  // 激励：低通噪声（拨片），bright 控制高频含量
  const lp = opt.bright === undefined ? 0.55 : opt.bright;
  let z = 0;
  for (let i = 0; i < N; i++) {
    z = z * (1 - lp) + noise() * lp;
    line[i] = z;
  }
  line[0] += 0.6; // 一点冲激，音头更清楚
  let idx = 0;
  const damp = opt.damp === undefined ? 0.9965 : opt.damp;
  for (let i = 0; i < n; i++) {
    const a = line[idx];
    const b = line[(idx + 1) % N];
    line[idx] = (a + b) * 0.5 * damp;
    out[i] = a;
    idx = (idx + 1) % N;
  }
  // 琴体：基频下方一个慢衰减正弦，增加木质厚度
  const body = opt.body === undefined ? 0.35 : opt.body;
  if (body > 0) {
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      const env = Math.exp(-t * 3.2);
      out[i] += Math.sin(2 * Math.PI * freq * 0.5 * t) * 0.5 * body * env;
    }
  }
  applyEnv(out, 0.003, Math.min(0.25, dur * 0.5), 2.2);
  const g = opt.gain === undefined ? 1 : opt.gain;
  for (let i = 0; i < n; i++) out[i] *= g;
  return out;
}

/**
 * 编钟/铃：非谐和泛音叠加，泛音越高衰减越快
 */
function bell(freq, dur, o) {
  const opt = o || {};
  const n = secToSamples(dur);
  const out = new Float32Array(n);
  const ratios = opt.partials || [1, 2.01, 2.98, 4.07, 5.43, 6.79];
  const decay = opt.decay === undefined ? 2.6 : opt.decay;
  const g = opt.gain === undefined ? 1 : opt.gain;
  ratios.forEach((r, i) => {
    const f = freq * r;
    if (f > SR / 2.2) return;
    const amp = (1 / (i + 1)) * (i === 0 ? 1 : 0.75);
    const d = decay * (1 + i * 0.35);
    const ph = rand() * Math.PI * 2;
    for (let k = 0; k < n; k++) {
      const t = k / SR;
      out[k] += Math.sin(2 * Math.PI * f * t + ph) * amp * Math.exp(-t * d);
    }
  });
  // 敲击瞬态
  const tr = secToSamples(0.012);
  for (let k = 0; k < tr; k++) out[k] += noise() * 0.35 * (1 - k / tr);
  applyEnv(out, 0.002, Math.min(0.2, dur * 0.4), 2);
  for (let i = 0; i < n; i++) out[i] *= g;
  return out;
}

/** 战鼓/闷响：正弦频率下滑 + 少量噪声瞬态 */
function thump(f0, f1, dur, o) {
  const opt = o || {};
  const n = secToSamples(dur);
  const out = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const p = i / n;
    const f = f0 * Math.pow(f1 / f0, Math.min(1, p * 2.2));
    phase += (2 * Math.PI * f) / SR;
    const env = Math.exp(-p * (opt.decay || 7));
    out[i] = Math.sin(phase) * env;
  }
  const click = Math.round(0.006 * SR);
  for (let k = 0; k < click; k++) out[k] += noise() * 0.4 * (1 - k / click);
  applyEnv(out, 0.002, Math.min(0.15, dur * 0.4), 2);
  const g = opt.gain === undefined ? 1 : opt.gain;
  for (let i = 0; i < n; i++) out[i] *= g;
  return out;
}

/** 刀风：白噪声过状态变量带通，中心频率指数扫动 */
function whoosh(dur, f0, f1, q, o) {
  const opt = o || {};
  const n = secToSamples(dur);
  const out = new Float32Array(n);
  let low = 0;
  let band = 0;
  const qq = 1 / (q === undefined ? 1.6 : q);
  for (let i = 0; i < n; i++) {
    const p = i / n;
    const fc = f0 * Math.pow(f1 / f0, p);
    const f = 2 * Math.sin((Math.PI * Math.min(fc, SR / 6)) / SR);
    const x = noise();
    low += f * band;
    const high = x - low - qq * band;
    band += f * high;
    // 音头 25%、长尾 75%，像挥砍的气流
    const env = p < 0.22 ? Math.pow(p / 0.22, 1.6) : Math.pow(1 - (p - 0.22) / 0.78, 2.2);
    out[i] = band * env;
  }
  const g = opt.gain === undefined ? 1 : opt.gain;
  for (let i = 0; i < n; i++) out[i] *= g;
  return out;
}

/** 纸张/布料摩擦：噪声 + 低通 + 轻微颤动 */
function scrape(dur, cutoff, o) {
  const opt = o || {};
  const n = secToSamples(dur);
  const out = new Float32Array(n);
  const a = Math.exp((-2 * Math.PI * cutoff) / SR);
  let y = 0;
  for (let i = 0; i < n; i++) {
    const p = i / n;
    y = (1 - a) * noise() + a * y;
    const flutter = 0.65 + 0.35 * Math.sin(p * Math.PI * 9 + 0.7);
    out[i] = y * flutter;
  }
  const env = opt.env || 'swell';
  for (let i = 0; i < n; i++) {
    const p = i / n;
    let e;
    if (env === 'swell') e = Math.sin(Math.PI * Math.pow(p, 0.7));
    else if (env === 'hit') e = Math.pow(1 - p, 2);
    else e = Math.min(1, p * 12) * Math.pow(1 - p, 1.5);
    out[i] *= e;
  }
  const g = opt.gain === undefined ? 1 : opt.gain;
  for (let i = 0; i < n; i++) out[i] *= g;
  return out;
}

/** 甲片/兵器金属：高频非谐和簇 + 短瞬态 */
function metal(freqs, dur, o) {
  const opt = o || {};
  const n = secToSamples(dur);
  const out = new Float32Array(n);
  freqs.forEach((f, i) => {
    const d = (opt.decay || 14) * (1 + i * 0.2);
    const detune = 1 + (rand() - 0.5) * 0.004;
    for (let k = 0; k < n; k++) {
      const t = k / SR;
      out[k] += Math.sin(2 * Math.PI * f * detune * t) * (1 / (i + 1.4)) * Math.exp(-t * d);
    }
  });
  // 金属摩擦瞬态
  const tr = secToSamples(0.018);
  let z = 0;
  for (let k = 0; k < tr; k++) {
    z = z * 0.4 + noise() * 0.6;
    out[k] += z * 0.5 * (1 - k / tr);
  }
  applyEnv(out, 0.0015, Math.min(0.18, dur * 0.5), 2.4);
  const g = opt.gain === undefined ? 1 : opt.gain;
  for (let i = 0; i < n; i++) out[i] *= g;
  return out;
}

/** 正弦/锯齿扫频（气感上扬、绝杀轰鸣） */
function sweep(f0, f1, dur, o) {
  const opt = o || {};
  const n = secToSamples(dur);
  const out = new Float32Array(n);
  let phase = 0;
  const vib = opt.vibrato || 0;
  for (let i = 0; i < n; i++) {
    const p = i / n;
    const f = f0 * Math.pow(f1 / f0, p) * (1 + Math.sin(i / SR * 2 * Math.PI * 5.5) * vib);
    phase += (2 * Math.PI * f) / SR;
    const w = opt.type === 'saw' ? (2 * ((phase / (2 * Math.PI)) % 1) - 1) : Math.sin(phase);
    out[i] = w;
  }
  const env = opt.attack === undefined ? 0.02 : opt.attack;
  applyEnv(out, env, dur * 0.8, 1.6);
  const g = opt.gain === undefined ? 1 : opt.gain;
  for (let i = 0; i < n; i++) out[i] *= g;
  return out;
}

/** 简易 Schroeder 混响：给编钟/胜负/绝杀一点厅堂空间 */
function reverb(src, wet, size) {
  const w = wet === undefined ? 0.22 : wet;
  const room = size === undefined ? 1 : size;
  const combs = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617].map(d => Math.round(d * room));
  const out = new Float32Array(src.length + Math.round(0.4 * SR));
  const srcPad = new Float32Array(out.length);
  srcPad.set(src);
  for (let i = 0; i < out.length; i++) out[i] = srcPad[i] * (1 - w);
  for (const d of combs) {
    const line = new Float32Array(d);
    let idx = 0;
    let lp = 0;
    for (let i = 0; i < out.length; i++) {
      const y = line[idx];
      lp = y * 0.7 + lp * 0.3;
      line[idx] = srcPad[i] * 0.7 + lp * 0.78;
      out[i] += y * (w / combs.length) * 2.2;
      idx = (idx + 1) % d;
    }
  }
  for (const d of [225, 556]) {
    const line = new Float32Array(d);
    let idx = 0;
    for (let i = 0; i < out.length; i++) {
      const bufOut = line[idx];
      const x = out[i];
      line[idx] = x + bufOut * 0.5;
      out[i] = bufOut - x * 0.5;
      idx = (idx + 1) % d;
    }
  }
  return out;
}

function mix(...parts) {
  let len = 0;
  parts.forEach(p => (len = Math.max(len, p ? p.length : 0)));
  const out = new Float32Array(len);
  parts.forEach(p => p && addAt(out, p, 0, 1));
  return out;
}

// ===================== 音效配方 =====================

const D4 = 293.66, E4 = 329.63, Fs4 = 369.99, A4 = 440.0, B4 = 493.88;
const D5 = 587.33, E5 = 659.25, Fs5 = 739.99, A5 = 880.0, D6 = 1174.66;
const D3 = 146.83, A3 = 220.0, Fs3 = 184.99, D2 = 73.42, A2 = 110.0;

/** 每个音效返回 { data, gain } —— gain 为整体响度（相对），用于混排时统一听感 */
const RECIPES = {
  // 选牌/按钮：一声木鱼轻叩
  tap() {
    return mix(
      thump(420, 260, 0.075, { decay: 16, gain: 0.55 }),
      scrape(0.05, 2600, { gain: 0.18, env: 'hit' }),
    );
  },

  // 出牌：纸牌甩出 + 短拨弦
  play() {
    return mix(
      scrape(0.2, 3200, { gain: 0.5 }),
      pluck(D5, 0.28, { gain: 0.42, damp: 0.986, body: 0.2 }),
      thump(300, 180, 0.09, { decay: 18, gain: 0.25 }),
    );
  },

  // 轻攻击（普通武将出杀）：短促刀风
  attackLight() {
    return mix(
      whoosh(0.22, 1100, 3000, 1.7, { gain: 0.85 }),
      thump(260, 120, 0.1, { decay: 20, gain: 0.18 }),
    );
  },

  // 重攻击（绝杀/高攻）：长刀风 + 低频
  attackHeavy() {
    return mix(
      whoosh(0.38, 420, 1700, 1.3, { gain: 0.9 }),
      thump(120, 48, 0.35, { decay: 9, gain: 0.5 }),
      metal([880, 1320], 0.2, { decay: 26, gain: 0.16 }),
    );
  },

  // 受击轻：手机外放听不见 100Hz 以下，所以低频只做厚度，主能量放 300Hz + 短噪声
  hitLight() {
    return mix(
      thump(300, 120, 0.18, { decay: 13, gain: 0.7 }),
      whoosh(0.07, 1400, 900, 0.9, { gain: 0.5 }),
      scrape(0.06, 2400, { gain: 0.3, env: 'hit' }),
      metal([1760, 2410], 0.12, { decay: 34, gain: 0.14 }),
    );
  },

  // 受击重：低频轰鸣 + 中频「闷响」+ 金属
  hitHeavy() {
    return mix(
      thump(200, 70, 0.34, { decay: 8, gain: 0.85 }),
      whoosh(0.1, 1100, 620, 0.9, { gain: 0.62 }),
      scrape(0.1, 1600, { gain: 0.42, env: 'hit' }),
      metal([720, 1080, 1560], 0.22, { decay: 24, gain: 0.22 }),
    );
  },

  // 防具轻（甲片相碰）
  armorLight() {
    return mix(
      metal([1180, 1760, 2530], 0.26, { decay: 20, gain: 0.55 }),
      thump(320, 200, 0.07, { decay: 20, gain: 0.2 }),
    );
  },

  // 防具重（重甲撞击）
  armorHeavy() {
    return mix(
      metal([620, 940, 1370, 2010], 0.42, { decay: 13, gain: 0.6 }),
      thump(100, 52, 0.3, { decay: 9, gain: 0.55 }),
      scrape(0.1, 2200, { gain: 0.16, env: 'hit' }),
    );
  },

  // 补气：三音上行拨弦
  qi() {
    return mix(
      pluck(D4, 0.7, { gain: 0.5, damp: 0.995 }),
      addAt(buf(0.85), pluck(Fs4, 0.65, { gain: 0.5, damp: 0.995 }), 0.065),
      addAt(buf(0.85), pluck(A4, 0.75, { gain: 0.55, damp: 0.996 }), 0.13),
    );
  },

  // 补血：气声上扬 + 高音拨弦
  heal() {
    return mix(
      sweep(330, 720, 0.75, { type: 'sine', gain: 0.32, attack: 0.08, vibrato: 0.004 }),
      addAt(buf(1.0), pluck(E5, 0.8, { gain: 0.4, damp: 0.997 }), 0.18),
      addAt(buf(1.0), pluck(A4, 0.85, { gain: 0.32, damp: 0.997 }), 0.3),
      scrape(0.5, 5200, { gain: 0.1 }),
    );
  },

  // 锦囊/兵法：抖开锦囊 + 铃
  strategy() {
    return mix(
      scrape(0.34, 4200, { gain: 0.45 }),
      addAt(buf(0.9), bell(1046.5, 0.7, { gain: 0.38, decay: 5 }), 0.16),
      addAt(buf(0.9), bell(1568.0, 0.55, { gain: 0.2, decay: 7 }), 0.24),
    );
  },

  // 阵法：编钟和声 + 厅堂
  formation() {
    const wet = mix(
      bell(D3, 1.5, { gain: 0.5, decay: 1.5, partials: [1, 2, 3.01, 4.02, 5.4] }),
      addAt(buf(1.5), bell(A3, 1.35, { gain: 0.34, decay: 1.8 }), 0.06),
      addAt(buf(1.5), bell(D4, 1.2, { gain: 0.26, decay: 2.2 }), 0.12),
      addAt(buf(1.5), bell(A4, 0.9, { gain: 0.14, decay: 3 }), 0.2),
    );
    return reverb(wet, 0.3, 1.1);
  },

  // 绝杀：上扬 + 低频轰鸣 + 金属炸裂
  ultimate() {
    const dry = mix(
      sweep(180, 1900, 0.55, { type: 'saw', gain: 0.42, attack: 0.01 }),
      addAt(buf(1.2), sweep(1100, 320, 0.9, { type: 'sine', gain: 0.3, attack: 0.05 }), 0.28),
      addAt(buf(1.2), thump(85, 38, 0.8, { decay: 5, gain: 0.8 }), 0.3),
      addAt(buf(1.2), metal([520, 780, 1190, 1780], 0.65, { decay: 8, gain: 0.4 }), 0.3),
      addAt(buf(1.2), whoosh(0.5, 700, 4200, 1.2, { gain: 0.35 }), 0.02),
    );
    return reverb(dry, 0.26, 1.25);
  },

  // 胜利：五声琶音上行 + 编钟收束
  win() {
    const notes = [D4, Fs4, A4, D5, Fs5];
    const out = buf(2.0);
    notes.forEach((f, i) => {
      addAt(out, pluck(f, 1.4, { gain: 0.42, damp: 0.9975 }), i * 0.09);
      addAt(out, bell(f * 2, 1.1, { gain: 0.12, decay: 2.5 }), i * 0.09 + 0.01);
    });
    addAt(out, bell(D5, 1.4, { gain: 0.3, decay: 1.6 }), 0.5);
    addAt(out, bell(A5, 1.2, { gain: 0.18, decay: 2.2 }), 0.54);
    addAt(out, thump(120, 60, 0.5, { decay: 6, gain: 0.3 }), 0.5);
    return reverb(out, 0.24, 1.15);
  },

  // 失败：下行拨弦 + 低沉余响
  lose() {
    const out = buf(1.9);
    addAt(out, pluck(A3, 1.3, { gain: 0.44, damp: 0.993 }), 0);
    addAt(out, pluck(Fs3, 1.4, { gain: 0.44, damp: 0.992 }), 0.22);
    addAt(out, pluck(D3, 1.6, { gain: 0.48, damp: 0.991 }), 0.46);
    addAt(out, sweep(110, 55, 1.1, { type: 'sine', gain: 0.35, attack: 0.12 }), 0.45);
    addAt(out, bell(D3, 1.3, { gain: 0.16, decay: 1.4 }), 0.46);
    return reverb(out, 0.28, 1.2);
  },

  // 平局：两声中性钟
  draw() {
    return mix(
      bell(D4, 1.2, { gain: 0.42, decay: 2.2 }),
      addAt(buf(1.4), bell(A3, 1.1, { gain: 0.34, decay: 2.5 }), 0.26),
    );
  },

  // 开局发牌：三下短摩擦
  deal() {
    const out = buf(0.7);
    [0, 0.11, 0.22].forEach((t, i) => {
      addAt(out, scrape(0.12, 3000 - i * 300, { gain: 0.35 - i * 0.05, env: 'hit' }), t);
      addAt(out, thump(360, 240, 0.05, { decay: 22, gain: 0.1 }), t);
    });
    return out;
  },

  // 轮到我方：清亮一声，提示可操作
  turn() {
    return mix(
      bell(A4, 0.75, { gain: 0.42, decay: 3.4, partials: [1, 2, 3.01, 4.2] }),
      addAt(buf(0.9), bell(E5, 0.6, { gain: 0.2, decay: 4.2 }), 0.05),
    );
  },
};

/** BGM：24 秒五声音阶循环（古筝 + 低音 + 轻鼓），首尾留白保证循环无爆音 */
function bgm() {
  const beat = 1.0; // 60 BPM
  const bars = 6;
  const dur = bars * 4 * beat; // 24s
  const out = buf(dur + 0.5);

  // 低音：每两拍一个根音，D-A 交替
  const bass = [
    [0, D2], [2, D3], [4, A2], [6, A3],
    [8, D2], [10, D3], [12, Fs3], [14, A2],
    [16, D2], [18, D3], [20, A2], [22, A3],
  ];
  bass.forEach(([t, f]) => {
    addAt(out, sweep(f, f, 2.4, { type: 'sine', gain: 0.22, attack: 0.35 }), t * beat);
  });

  // 铺底五度：每小节一次，音量轻微起伏
  for (let b = 0; b < bars; b++) {
    const t = b * 4 * beat;
    const root = b % 2 === 0 ? D3 : A2;
    addAt(out, sweep(root * 1.5, root * 1.5, 3.4, { type: 'sine', gain: 0.05, attack: 1.1 }), t);
  }

  // 旋律：五声琶音短句（每小节 2~4 个音，留白多，适合循环不抢戏）
  const melody = [
    [0.0, D4, 0.5], [0.75, Fs4, 0.5], [1.5, A4, 1.0],
    [4.0, B4, 0.5], [4.75, A4, 0.5], [5.5, Fs4, 1.2],
    [8.0, D5, 1.0], [9.25, B4, 0.6], [10.0, A4, 1.0],
    [12.0, Fs4, 0.6], [12.75, E4, 0.6], [13.5, D4, 1.4],
    [16.0, A4, 0.8], [17.0, D5, 1.2], [18.5, Fs5, 1.0],
    [20.0, E5, 0.7], [20.75, D5, 0.7], [21.5, B4, 1.4],
  ];
  melody.forEach(([t, f, d]) => {
    addAt(out, pluck(f, d + 1.2, { gain: 0.2, damp: 0.9975, body: 0.25 }), t * beat + 0.02);
  });

  // 轻鼓：每小节第 1、3 拍，音量很低，只做律动暗示
  for (let b = 0; b < bars; b++) {
    [0, 2].forEach(k => {
      addAt(out, thump(k === 0 ? 105 : 92, 58, 0.5, { decay: 9, gain: k === 0 ? 0.16 : 0.1 }), b * 4 * beat + k * beat);
    });
  }

  const wet = reverb(out, 0.18, 0.95);
  wet.length = secToSamples(dur);
  applyEnv(wet, 0.25, 1.4, 1.4);
  return wet;
}

// ===================== 输出 =====================

function writeWav(file, samples) {
  const n = samples.length;
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0, 'ascii');
  b.writeUInt32LE(36 + n * 2, 4);
  b.write('WAVE', 8, 'ascii');
  b.write('fmt ', 12, 'ascii');
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); // PCM
  b.writeUInt16LE(1, 22); // mono
  b.writeUInt32LE(SR, 24);
  b.writeUInt32LE(SR * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36, 'ascii');
  b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    let v = Math.max(-1, Math.min(1, samples[i]));
    b.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  fs.writeFileSync(file, b);
}

function encode(wavPath, mp3Path, bitrate) {
  const r = spawnSync(
    'ffmpeg',
    ['-hide_banner', '-loglevel', 'error', '-y', '-i', wavPath, '-ac', '1', '-ar', String(SR), '-b:a', bitrate, mp3Path],
    { encoding: 'utf8' },
  );
  if (r.status !== 0) throw new Error('ffmpeg 转码失败：' + (r.stderr || r.error));
}

function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.mkdirSync(TMP_DIR, { recursive: true });

  const manifest = { version: 1, sampleRate: SR, generatedBy: 'scripts/mp/gen-audio.js', sounds: {}, bgm: null };
  let total = 0;

  const names = Object.keys(RECIPES);
  for (const name of names) {
    seed = 0x5a17c0de; // 每个音效独立种子，改一个不影响其他
    const raw = RECIPES[name]();
    const samples = polish(fadeOut(normalizeLoudness(raw, 0.13, 0.95), 0.015));
    const wav = path.join(TMP_DIR, name + '.wav');
    const mp3 = path.join(OUT_DIR, name + '.mp3');
    writeWav(wav, samples);
    encode(wav, mp3, '64k');
    const bytes = fs.statSync(mp3).size;
    total += bytes;
    manifest.sounds[name] = {
      file: name + '.mp3',
      duration: Number((samples.length / SR).toFixed(2)),
      bytes: bytes,
    };
    console.log(`  ${name.padEnd(12)} ${(samples.length / SR).toFixed(2)}s  ${(bytes / 1024).toFixed(1)} KB`);
  }

  // BGM 单声道 48 kbps，24 秒循环约 140 KB
  seed = 0x5a17c0de;
  const bgmSamples = polish(fadeOut(normalizeLoudness(bgm(), 0.14, 0.9), 0.35));
  const bgmWav = path.join(TMP_DIR, 'bgm.wav');
  const bgmMp3 = path.join(OUT_DIR, 'bgm.mp3');
  writeWav(bgmWav, bgmSamples);
  encode(bgmWav, bgmMp3, '48k');
  const bgmBytes = fs.statSync(bgmMp3).size;
  total += bgmBytes;
  manifest.bgm = { file: 'bgm.mp3', duration: Number((bgmSamples.length / SR).toFixed(2)), bytes: bgmBytes };
  console.log(`  ${'bgm'.padEnd(12)} ${(bgmSamples.length / SR).toFixed(2)}s  ${(bgmBytes / 1024).toFixed(1)} KB`);

  const js =
    '/**\n * 音效清单（由 scripts/mp/gen-audio.js 生成，勿手改）\n' +
    ' * 重新生成：npm run gen:audio\n */\n' +
    'module.exports = ' +
    JSON.stringify(manifest, null, 2) +
    ';\n';
  fs.writeFileSync(path.join(OUT_DIR, 'manifest.js'), js, 'utf8');

  fs.rmSync(TMP_DIR, { recursive: true, force: true });
  console.log(
    `\n[gen-audio] ${names.length} 个音效 + 1 段 BGM，合计 ${(total / 1024).toFixed(1)} KB → ${path.relative(ROOT, OUT_DIR)}/`,
  );
}

main();
