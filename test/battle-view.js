/**
 * 对局页展示逻辑的单元测试（不需要微信环境）
 *
 *   node test/battle-view.js
 *
 * 覆盖 miniprogram/utils/battle-view.js 的纯函数，以及「真实单机引擎 → 视图 → 锦囊使用」
 * 这条链路，确保页面消费的字段与引擎产出一致。
 */
const assert = require('assert');
const path = require('path');
const fs = require('fs');

const view = require(path.resolve(__dirname, '..', 'miniprogram', 'utils', 'battle-view.js'));

let passed = 0;
const cases = [];
function check(name, fn) {
  cases.push({ name, fn });
}

// ===== 锦囊标记分组 =====

check('无锦囊时返回空分组', () => {
  assert.deepStrictEqual(view.buildPouchGroups(null), []);
  assert.deepStrictEqual(view.buildPouchGroups({ pouches: [] }), []);
});

check('缺血(hp=2) 只有「缺」可用，残/急置灰', () => {
  const you = {
    pouches: [
      {
        strategistId: 'zhuge',
        strategistName: '诸葛亮',
        que: true,
        can: true,
        ji: true,
        options: [
          {
            pouch: 'que',
            pouchName: '缺锦囊',
            choices: [
              { choice: 'bagua', name: '八卦阵', desc: '反弹' },
              { choice: 'guibei', name: '龟背阵', desc: '减攻' },
              { choice: 'qimen', name: '奇门阵', desc: '换牌' },
            ],
          },
        ],
      },
    ],
  };
  const groups = view.buildPouchGroups(you);
  assert.strictEqual(groups.length, 1);
  assert.strictEqual(groups[0].strategistName, '诸葛亮');
  assert.deepStrictEqual(
    groups[0].marks.map(m => `${m.pouch}:${m.usable}`),
    ['que:true', 'can:false', 'ji:false'],
  );
  assert.strictEqual(view.hasUsablePouch(groups), true);
  assert.deepStrictEqual(view.firstUsablePouch(groups), { strategistId: 'zhuge', pouch: 'que' });
});

check('只有标记没有 options 时全部不可用', () => {
  const groups = view.buildPouchGroups({
    pouches: [{ strategistId: 'zhouyu', strategistName: '周瑜', que: true, can: false, ji: false }],
  });
  assert.deepStrictEqual(groups[0].marks.map(m => m.usable), [false]);
  assert.strictEqual(view.hasUsablePouch(groups), false);
  assert.strictEqual(view.firstUsablePouch(groups), null);
});

check('标记位为 false 的不出现在分组里', () => {
  const groups = view.buildPouchGroups({
    pouches: [{ strategistId: 'simayi', strategistName: '司马懿', que: false, can: true, ji: false }],
  });
  assert.deepStrictEqual(groups[0].marks.map(m => m.label), ['残']);
});

check('多个智者各自成组', () => {
  const groups = view.buildPouchGroups({
    pouches: [
      { strategistId: 'zhuge', strategistName: '诸葛亮', que: true, can: false, ji: false },
      { strategistId: 'zhouyu', strategistName: '周瑜', que: true, can: false, ji: false },
    ],
  });
  assert.strictEqual(groups.length, 2);
  assert.deepStrictEqual(groups.map(g => g.strategistId), ['zhuge', 'zhouyu']);
});

// ===== 兵法层数 =====

check('兵法层数累加', () => {
  assert.strictEqual(view.totalLayers(null), 0);
  assert.strictEqual(view.totalLayers({ strategies: [] }), 0);
  assert.strictEqual(
    view.totalLayers({ strategies: [{ layers: 1 }, { layers: 2 }, { layers: 0 }] }),
    3,
  );
});

// ===== 桌面出牌 =====

check('桌面小卡：我/对手归属与类别文案', () => {
  const mine = view.buildDeskCard(0, { name: '关羽', category: 'general', value: 5 }, 6, 0);
  assert.strictEqual(mine.mine, true);
  assert.strictEqual(mine.who, '我');
  assert.strictEqual(mine.categoryText, '武将');
  assert.strictEqual(mine.attackPower, 6);

  const theirs = view.buildDeskCard(1, { name: '大乔', category: 'charm', value: 0 }, 0, 0);
  assert.strictEqual(theirs.mine, false);
  assert.strictEqual(theirs.who, '对手');
  assert.strictEqual(theirs.categoryText, '魅惑');

  assert.strictEqual(view.buildDeskCard(0, null, 0, 0), null);
});

// ===== 结算 =====

const SETTLE = {
  winner: 0,
  scores: [120, -20],
  breakdown: [
    { combatScore: 60, firstBlood: 10, victoryBonus: 50, speedBonus: 20, hpBonus: 0, lossPenalty: 0 },
    { combatScore: 30, firstBlood: 0, victoryBonus: 0, speedBonus: 0, hpBonus: 0, lossPenalty: -20 },
  ],
  roundCount: 7,
};

check('我方获胜：标题/分数/明细符号', () => {
  const s = view.buildSettle(SETTLE, 0);
  assert.strictEqual(s.title, '胜利');
  assert.strictEqual(s.win, true);
  assert.strictEqual(s.draw, false);
  assert.strictEqual(s.myScore, 120);
  assert.strictEqual(s.oppScore, -20);
  assert.strictEqual(s.rounds, 7);
  assert.deepStrictEqual(
    s.rows.map(r => `${r.label}${r.value}`),
    ['战斗分+60', '首杀+10', '胜利奖励+50', '速胜奖励+20', '血量奖励0', '失败扣分0'],
  );
});

check('我方失败：标题失败、失败扣分为负', () => {
  const s = view.buildSettle(SETTLE, 1);
  assert.strictEqual(s.title, '失败');
  assert.strictEqual(s.win, false);
  assert.strictEqual(s.myScore, -20);
  assert.strictEqual(s.rows[0].value, '+30');
  assert.strictEqual(s.rows[5].value, '-20');
});

check('平局：winner 为 null', () => {
  const s = view.buildSettle({ winner: null, scores: [0, 0], breakdown: [{}, {}], roundCount: 20 }, 0);
  assert.strictEqual(s.title, '平局');
  assert.strictEqual(s.draw, true);
  assert.strictEqual(s.win, false);
});

check('结算数据缺失时返回 null', () => {
  assert.strictEqual(view.buildSettle(null, 0), null);
});

// ===== 真实引擎 → 视图字段 =====

/** 单机引擎要求 9 个回调齐全，这里给默认空实现，测试只关心传入的那几个 */
function makeCb(overrides) {
  const base = {
    onRoomState: () => {},
    onEventPlayCard: () => {},
    onEventDamage: () => {},
    onEventBuffChange: () => {},
    onEventGameOver: () => {},
    onEventGameSettlement: () => {},
    onEventTurnEnd: () => {},
    onEventGameStart: () => {},
    onEventRoomReset: () => {},
  };
  return Object.assign(base, overrides || {});
}

const corePath = path.resolve(__dirname, '..', 'miniprogram', 'core', 'localEngine.js');
if (fs.existsSync(corePath)) {
  const { LocalEngine } = require(corePath);

  check('引擎视图里的 pouches 结构可被页面直接消费', () => {
    let last = null;
    const eng = new LocalEngine(makeCb({ onRoomState: v => (last = v) }), '测试');
    eng.startGame();
    // 造一个「诸葛亮 + 缺血」的局面
    const p0 = eng.engine.state.players[0];
    p0.hp = 2;
    p0.pouches = { zhuge: { que: true, can: true, ji: false } };
    // 固定成人类行动阶段（先手随机，测试不依赖运气）
    eng.engine.turn.setFirstPlayer(0);
    eng.engine.turn.phase = 'action';
    eng.engine.turn.subPhase = 'idle';
    eng.pushState();

    assert.ok(last && last.you, '应收到状态推送');
    const groups = view.buildPouchGroups(last.you);
    assert.strictEqual(groups.length, 1);
    assert.strictEqual(groups[0].strategistName, '诸葛亮');
    assert.deepStrictEqual(
      groups[0].marks.map(m => `${m.pouch}:${m.usable}`),
      ['que:true', 'can:false'],
      'hp=2 时应只有缺锦囊可用（ji 未持有，不显示）',
    );

    // 缺锦囊三选一，选项应齐全
    const opt = last.you.pouches[0].options.filter(o => o.pouch === 'que')[0];
    assert.ok(opt, '缺锦囊应有选项');
    assert.strictEqual(opt.choices.length, 3, '缺锦囊应为三选一');
    assert.deepStrictEqual(opt.choices.map(c => c.name), ['八卦阵', '龟背阵', '奇门遁甲']);

    // 选中一张 → 入手牌，标记消失
    const handBefore = p0.hand.length;
    const r = eng.usePouch('zhuge', 'que', 'bagua');
    assert.ok(r.ok, '使用缺锦囊应成功：' + r.message);
    assert.strictEqual(p0.hand.length, handBefore + 1);
    assert.strictEqual(p0.hand[p0.hand.length - 1].def.name, '八卦阵');
    assert.strictEqual(p0.pouches.zhuge.que, false, '用掉后标记应为 false');

    eng.pushState();
    const after = view.buildPouchGroups(last.you);
    const queMark = after[0] ? after[0].marks.filter(m => m.pouch === 'que')[0] : null;
    assert.ok(!queMark, 'que 标记已消失');
    eng.destroy();
  });

  check('残血(hp=1) 时缺/残两个锦囊都可用', () => {
    let last = null;
    const eng = new LocalEngine(makeCb({ onRoomState: v => (last = v) }), '测试');
    eng.startGame();
    const p0 = eng.engine.state.players[0];
    p0.hp = 1;
    p0.pouches = { zhuge: { que: true, can: true, ji: false } };
    eng.pushState();
    const groups = view.buildPouchGroups(last.you);
    assert.deepStrictEqual(groups[0].marks.map(m => m.usable), [true, true]);
    assert.strictEqual(view.firstUsablePouch(groups).pouch, 'que');
    eng.destroy();
  });

  check('结算：真实引擎产出的数据结构与页面视图一致', () => {
    let settle = null;
    const eng = new LocalEngine(makeCb({ onEventGameSettlement: s => (settle = s) }), '测试');
    eng.startGame();
    // 直接把对手血量打空，触发结束
    eng.engine.state.players[1].hp = 0;
    eng.engine.state.gameOver = true;
    eng.engine.state.result = { winner: 0, reason: 'hp', detail: '测试' };
    eng.fireGameOver();
    assert.ok(settle, '应收到结算数据');
    const v = view.buildSettle(settle, 0);
    assert.strictEqual(v.title, '胜利');
    assert.strictEqual(v.rows.length, 6);
    assert.strictEqual(v.rounds >= 1, true);
    eng.destroy();
  });
} else {
  console.log('  · 跳过引擎集成用例（未找到 miniprogram/core/localEngine.js，先执行 npm run sync:core）');
}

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
if (process.exitCode) console.log('存在失败用例');
else console.log('全部通过');
