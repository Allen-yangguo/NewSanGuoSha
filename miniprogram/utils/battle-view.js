/**
 * 对局页的纯展示逻辑（无 wx / 无页面依赖）
 *
 * 抽出来是为了能被 test/battle-view.js 直接 require 测，页面只管渲染。
 */

const CATEGORY_TEXT = {
  general: '武将',
  armor: '防具',
  function_qi: '补气',
  function_hp: '补血',
  strategy: '兵法',
  ultimate: '绝杀',
  formation: '阵法',
  charm: '魅惑',
  strategist: '智者',
};

const POUCH_LABEL = { que: '缺', can: '残', ji: '急' };
const POUCH_FULL = { que: '缺锦囊', can: '残锦囊', ji: '急锦囊' };
const POUCH_ORDER = ['que', 'can', 'ji'];

/**
 * 把 you.pouches 整理成「智者 → 标记」分组，并标出当前可用的标记。
 * 服务端与单机引擎都只在本人视角下发 options，对手视角只有 que/can/ji 布尔。
 */
function buildPouchGroups(you) {
  if (!you || !you.pouches || !you.pouches.length) return [];
  const groups = [];
  for (let i = 0; i < you.pouches.length; i++) {
    const p = you.pouches[i];
    const options = p.options || [];
    const usable = {};
    for (let j = 0; j < options.length; j++) usable[options[j].pouch] = true;
    const marks = [];
    for (let k = 0; k < POUCH_ORDER.length; k++) {
      const key = POUCH_ORDER[k];
      if (!p[key]) continue;
      marks.push({ pouch: key, label: POUCH_LABEL[key], usable: !!usable[key] });
    }
    if (marks.length) {
      groups.push({ strategistId: p.strategistId, strategistName: p.strategistName, marks: marks });
    }
  }
  return groups;
}

/** 是否存在任何可用锦囊（决定「锦囊」按钮是否高亮） */
function hasUsablePouch(groups) {
  for (let i = 0; i < groups.length; i++) {
    const marks = groups[i].marks;
    for (let j = 0; j < marks.length; j++) if (marks[j].usable) return true;
  }
  return false;
}

/** 找到第一个可用锦囊（快捷按钮用） */
function firstUsablePouch(groups) {
  for (let i = 0; i < groups.length; i++) {
    const marks = groups[i].marks;
    for (let j = 0; j < marks.length; j++) {
      if (marks[j].usable) {
        return { strategistId: groups[i].strategistId, pouch: marks[j].pouch };
      }
    }
  }
  return null;
}

/** 兵法层数合计 */
function totalLayers(player) {
  if (!player || !player.strategies) return 0;
  let n = 0;
  for (let i = 0; i < player.strategies.length; i++) n += player.strategies[i].layers || 0;
  return n;
}

/** 结算数据 → 面板视图；myPid 决定「你/对手」与胜负 */
function buildSettle(data, myPid) {
  if (!data) return null;
  const add = data.scores ? data.scores[0] + data.scores[1] : 0;
  const mine = (data.breakdown && data.breakdown[myPid]) || {};
  const rows = [
    { label: '战斗分', value: mine.combatScore || 0 },
    { label: '首杀', value: mine.firstBlood || 0 },
    { label: '胜利奖励', value: mine.victoryBonus || 0 },
    { label: '速胜奖励', value: mine.speedBonus || 0 },
    { label: '血量奖励', value: mine.hpBonus || 0 },
    { label: '失败扣分', value: mine.lossPenalty || 0 },
  ].map(function (r) {
    return { label: r.label, value: r.value > 0 ? '+' + r.value : String(r.value) };
  });
  const draw = data.winner === null || data.winner === undefined;
  const win = !draw && data.winner === myPid;
  return {
    win: win,
    draw: draw,
    title: draw ? '平局' : win ? '胜利' : '失败',
    myScore: (data.scores && data.scores[myPid]) || 0,
    oppScore: (data.scores && data.scores[1 - myPid]) || 0,
    rounds: data.roundCount || 0,
    rows: rows,
    // 供断言校验，不影响渲染
    totalScore: add,
  };
}

/** 桌面出牌区的一张小卡 */
function buildDeskCard(actorPid, card, attackPower, myPid) {
  if (!card) return null;
  const mine = myPid === null || myPid === undefined ? true : actorPid === myPid;
  return {
    key: `${Date.now()}_${Math.floor(Math.random() * 1000)}`,
    who: mine ? '我' : '对手',
    mine: mine,
    name: card.name || '',
    category: card.category || '',
    categoryText: CATEGORY_TEXT[card.category] || card.category || '',
    value: card.value || 0,
    attackPower: attackPower || 0,
  };
}

module.exports = {
  CATEGORY_TEXT,
  POUCH_LABEL,
  POUCH_FULL,
  POUCH_ORDER,
  buildPouchGroups,
  hasUsablePouch,
  firstUsablePouch,
  totalLayers,
  buildSettle,
  buildDeskCard,
};
