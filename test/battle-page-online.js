/**
 * 联机模式下的对局页：操作 → socket 事件参数校验
 *
 * 用假的 socket 模块替换掉 utils/socket，把页面跑起来后逐个点按钮，
 * 断言实际 emit 的事件名与 payload 与服务端 handler 完全对齐
 * （这类名字拼错在真机上只表现为「点了没反应」，很难定位）。
 *
 * 用法：node test/battle-page-online.js
 */
const path = require('path');
const assert = require('assert');

const sleep = ms => new Promise(r => setTimeout(r, ms));

// ===== wx 桩 =====
const calls = [];
const storage = new Map();
const screens = { keep: [], guard: [], vib: [] };
let modalConfirm = true;

global.wx = {
  getStorageSync: k => (storage.has(k) ? storage.get(k) : ''),
  setStorageSync: (k, v) => storage.set(k, v),
  removeStorageSync: k => storage.delete(k),
  showToast: () => {},
  showModal: o => {
    if (o && typeof o.success === 'function') o.success({ confirm: modalConfirm, cancel: !modalConfirm });
  },
  navigateBack: () => {},
  getWindowInfo: () => ({ statusBarHeight: 47, windowWidth: 375, windowHeight: 812 }),
  getMenuButtonBoundingClientRect: () => ({ top: 51, right: 368, bottom: 83, left: 281, width: 87, height: 32 }),
  setKeepScreenOn: o => screens.keep.push(!!(o && o.keepScreenOn)),
  enableAlertBeforeUnload: () => screens.guard.push('on'),
  disableAlertBeforeUnload: () => screens.guard.push('off'),
  vibrateShort: o => screens.vib.push(o && o.type),
};

// ===== 假 socket：记录所有 emit =====
function makeFakeSocket() {
  return {
    on: () => () => {},
    connect: async () => {},
    emit: async (event, payload) => {
      calls.push({ event, payload });
      return { ok: true, data: {} };
    },
    onStatusChange: null,
  };
}

// 在加载页面前，把 utils/socket 换成假的（battle.js 顶层 require 会命中缓存）
const socketPath = require.resolve(path.resolve(__dirname, '..', 'miniprogram', 'utils', 'socket.js'));
require.cache[socketPath] = {
  id: socketPath,
  filename: socketPath,
  loaded: true,
  exports: makeFakeSocket(),
};

let pageDef = null;
global.Page = def => {
  pageDef = def;
};

function setPath(obj, keyPath, value) {
  const parts = keyPath.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (cur[parts[i]] === undefined || cur[parts[i]] === null) cur[parts[i]] = {};
    cur = cur[parts[i]];
  }
  cur[parts[parts.length - 1]] = value;
}

let passed = 0;
const failures = [];
function check(name, cond, extra) {
  if (cond) {
    passed += 1;
    console.log('  ✓ ' + name);
  } else {
    failures.push(name + (extra !== undefined ? '  → ' + JSON.stringify(extra) : ''));
    console.log('  ✗ ' + name + (extra !== undefined ? '  → ' + JSON.stringify(extra) : ''));
  }
}

/** 构造一份服务端视角的状态（字段与 server.ts 的 buildRoomState 一致） */
function makeState(overrides) {
  const base = {
    roomId: 'room-1',
    started: true,
    yourSlot: 'p1',
    yourPid: 0,
    roundCount: 3,
    turnPhase: 'action',
    activePid: 0,
    defensePid: null,
    isReflect: false,
    emergencyHealPid: null,
    ultimateSavePid: null,
    firstPlayerPid: 0,
    guiBeiProtectorPid: null,
    guiBeiLayers: 0,
    guiBeiRemainingTurns: 0,
    combatScores: [10, 4],
    deckCount: 60,
    discardCount: 8,
    tableCount: 1,
    actionEnded: [false, false],
    you: {
      pid: 0,
      name: '我',
      hp: 2,
      hpMax: 12,
      qi: 6,
      handCount: 2,
      handCards: [
        { uid: 'c1', id: 'guanyu', name: '关羽', category: 'general', value: 5, cost: 3, desc: '' },
        { uid: 'c2', id: 'bagua', name: '八卦阵', category: 'formation', value: 0, cost: 0, desc: '' },
      ],
      strategies: [{ type: 'mengde', layers: 1, remainingTurns: 2, sourceCardUid: 'x' }],
      usedNormalQi: false,
      usedBigQi: false,
      pouches: [
        {
          strategistId: 'zhuge',
          strategistName: '诸葛亮',
          que: true,
          can: false,
          ji: false,
          options: [
            {
              pouch: 'que',
              pouchName: '缺锦囊',
              choices: [
                { choice: 'bagua', name: '八卦阵', desc: '反弹' },
                { choice: 'guibei', name: '龟背阵', desc: '减攻' },
                { choice: 'qimen', name: '奇门遁甲', desc: '换牌' },
              ],
            },
          ],
        },
      ],
      yulin: { active: false, remainingTurns: 0 },
    },
    opponent: {
      pid: 1,
      name: '对手',
      hp: 8,
      hpMax: 12,
      qi: 4,
      handCount: 3,
      handCards: [],
      strategies: [],
      usedNormalQi: true,
      usedBigQi: false,
      pouches: [],
      yulin: { active: true, remainingTurns: 2 },
    },
    gameOver: false,
    winner: null,
    gameOverDetail: null,
    logs: ['玩家1 打出【关羽】'],
  };
  return Object.assign(base, overrides || {});
}

(async () => {
  require(path.resolve(__dirname, '..', 'miniprogram', 'pages', 'battle', 'battle.js'));
  assert.ok(pageDef, 'battle.js 应调用 Page()');

  const page = Object.assign({}, pageDef);
  page.data = JSON.parse(JSON.stringify(pageDef.data));
  page.setData = function (patch) {
    Object.keys(patch || {}).forEach(k => setPath(this.data, k, patch[k]));
  };
  page.onLoad({ mode: 'online', tableId: 1, slot: 'p1' });
  await sleep(50);

  console.log('\n=== 1. 入座 ===');
  const sit = calls.filter(c => c.event === 'sitDown')[0];
  check('进桌时 emit sitDown', !!sit, calls.map(c => c.event));
  check('sitDown 带桌号与座位', !!sit && sit.payload.tableId === 1 && sit.payload.slot === 'p1', sit && sit.payload);

  console.log('\n=== 2. 状态映射 ===');
  page.applyState(makeState());
  check('手牌带类别文案', page.data.handCards[0].categoryText === '武将', page.data.handCards[0].categoryText);
  check('兵法层数徽标', page.data.myLayers === 1 && page.data.oppLayers === 0);
  check('锦囊分组可用', page.data.pouchGroups.length === 1 && page.data.pouchGroups[0].marks[0].usable === true);
  check('状态徽标含缺血', /缺血/.test(page.data.myStatus), page.data.myStatus);
  check('我的回合可结束行动', page.data.myTurn === true && page.data.canEnd === true);

  console.log('\n=== 3. 操作事件名与载荷 ===');
  await page.onBonus({ currentTarget: { dataset: { type: 'normal' } } });
  check('补气 → useBonus{normal}', calls[calls.length - 1].event === 'useBonus' &&
    calls[calls.length - 1].payload.type === 'normal', calls[calls.length - 1]);

  await page.onBonus({ currentTarget: { dataset: { type: 'burst' } } });
  check('大补气 → useBonus{burst}', calls[calls.length - 1].event === 'useBonus' &&
    calls[calls.length - 1].payload.type === 'burst', calls[calls.length - 1]);

  await page.onEndAction();
  check('结束行动 → readyNextTurn', calls[calls.length - 1].event === 'readyNextTurn', calls[calls.length - 1].event);

  await page.onSelectCard({ currentTarget: { dataset: { uid: 'c1' } } });
  await page.onPlay();
  check('出牌 → playCard{cardUid}', calls[calls.length - 1].event === 'playCard' &&
    calls[calls.length - 1].payload.cardUid === 'c1', calls[calls.length - 1]);

  console.log('\n=== 4. 锦囊面板 ===');
  page.onQuickPouch();
  check('快捷按钮打开弹层', page.data.pouchPanel.visible === true);
  check('弹层带三选一', page.data.pouchPanel.choices.length === 3);
  await page.onPouchChoose({ currentTarget: { dataset: { choice: 'guibei' } } });
  const pouchCall = calls[calls.length - 1];
  check('选锦囊 → usePouch 三字段齐全', pouchCall.event === 'usePouch' &&
    pouchCall.payload.strategistId === 'zhuge' && pouchCall.payload.pouch === 'que' &&
    pouchCall.payload.choice === 'guibei', pouchCall);

  console.log('\n=== 5. 防御 / 救血 / 急救 ===');
  page.applyState(makeState({ defensePid: 0 }));
  check('防御态已识别', page.data.defenseNeeded === true);
  await page.onPassDefense();
  check('不出防具 → confirmDefend', calls[calls.length - 1].event === 'confirmDefend', calls[calls.length - 1].event);

  page.applyState(makeState({ emergencyHealPid: 0 }));
  check('救血态已识别', page.data.emergency === true);
  await page.onGiveUpHeal();
  check('放弃救血 → giveUpEmergencyHeal', calls[calls.length - 1].event === 'giveUpEmergencyHeal', calls[calls.length - 1].event);

  page.applyState(makeState({ ultimateSavePid: 0 }));
  check('绝杀急救态已识别', page.data.ultimatePending === true);
  await page.onGiveUpUltimate();
  check('放弃急救 → giveUpUltimateSave', calls[calls.length - 1].event === 'giveUpUltimateSave', calls[calls.length - 1].event);

  await page.onUltimatePouch();
  const ultCalls = calls.slice(-2).map(c => c.event);
  check('用急救锦囊 → useUltimatePouch + settleUltimateSave',
    ultCalls[0] === 'useUltimatePouch' && ultCalls[1] === 'settleUltimateSave', ultCalls);

  console.log('\n=== 6. 结算与再来一局 ===');
  page.applyState(makeState({ gameOver: true, winner: 0, turnPhase: 'settle' }));
  page.applySettlement({
    winner: 0,
    scores: [120, -20],
    breakdown: [
      { combatScore: 60, firstBlood: 10, victoryBonus: 50, speedBonus: 20, hpBonus: 0, lossPenalty: 0 },
      { combatScore: 30, firstBlood: 0, victoryBonus: 0, speedBonus: 0, hpBonus: 0, lossPenalty: -20 },
    ],
    roundCount: 3,
  });
  check('联机结算先把分数存起来', page.data.settle && page.data.settle.title === '胜利');
  check('联机结算分数取自 myPid', page.data.settle.myScore === 120 && page.data.settle.oppScore === -20);
  check('结算触发胜利过场', page.data.overlay === 'win', page.data.overlay);
  await sleep(2000);
  check('过场结束后弹出结算面板', page.data.settleVisible === true);

  await page.onRematch();
  check('再来一局 → prepareNextRound', calls[calls.length - 1].event === 'prepareNextRound', calls[calls.length - 1].event);
  check('重开后回到未准备', page.data.gameOver === false && page.data.settleVisible === false);

  page.onReady();
  await sleep(30);
  check('准备 → ready', calls[calls.length - 1].event === 'ready', calls[calls.length - 1].event);

  page.onLeave();
  await sleep(30);
  check('离开 → leaveGame', calls[calls.length - 1].event === 'leaveGame', calls[calls.length - 1].event);

  console.log(`\n通过：${passed} · 失败：${failures.length}`);
  if (failures.length) {
    console.log('失败项：\n - ' + failures.join('\n - '));
    process.exitCode = 1;
  } else {
    console.log('🎉 联机操作契约全部对齐');
  }
  process.exit(process.exitCode || 0);
})();
