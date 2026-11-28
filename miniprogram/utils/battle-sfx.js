/**
 * 「对局事件 → 音效」映射（纯函数，无 wx 依赖）
 *
 * 单机模式的音效由核心引擎自己播（client/src/engine/localEngine.ts → sfx-stub → wx.__sgsSfx）；
 * 联机模式引擎在服务端，页面只能从事件里推断，所以这里集中一份映射表，
 * 保证两种模式听感一致。
 *
 * 映射口径与引擎的 sfxForCard 完全对齐，改这里也要改那边（test/wx-sfx.js 有断言）。
 */

const CATEGORY_SFX = {
  general: 'play',
  armor: 'armorLight',
  function_qi: 'qi',
  function_hp: 'heal',
  strategy: 'strategy',
  formation: 'formation',
  ultimate: 'ultimate',
  charm: 'strategy',
};

/** 出牌音效：按卡牌分类 */
function forCategory(category) {
  return CATEGORY_SFX[category] || 'play';
}

/** 补气音效：普通/大补气是气声，爆气用锦囊音 */
function forBuff(type) {
  return type === 'burst' ? 'strategy' : 'qi';
}

/** 胜负音效 */
function forOutcome(kind) {
  if (kind === 'win') return 'win';
  if (kind === 'lose') return 'lose';
  return 'draw';
}

/**
 * 出牌后是否要延迟补一声受击音
 * 引擎在触发伤害时 +200ms 播 hitLight，联机模式由页面照做
 */
function delayedHitOf(result) {
  return result && result.triggeredDamage ? { type: 'hitLight', delay: 200 } : null;
}

module.exports = {
  CATEGORY_SFX,
  forCategory,
  forBuff,
  forOutcome,
  delayedHitOf,
};
