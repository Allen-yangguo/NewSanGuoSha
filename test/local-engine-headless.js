/**
 * 单机模式无头测试：在小程序之外跑通一整局人机对战
 *
 * 覆盖：打包产物可被 require、人类操作（出牌/结束行动/防御/救血/急救锦囊）可用、
 *       AI 能连续行动、对局能正常结束、状态视图字段齐全。
 *
 * 前置：先 npm run sync:core 生成 miniprogram/core/localEngine.js
 * 用法：npm run test:local
 */
const path = require('path');
const assert = require('assert');

const bundlePath = path.resolve(__dirname, '..', 'miniprogram', 'core', 'localEngine.js');

let mod;
try {
  mod = require(bundlePath);
} catch (e) {
  console.error('加载打包产物失败，先执行 npm run sync:core：', e.message);
  process.exit(1);
}

const { LocalEngine } = mod;
assert.ok(typeof LocalEngine === 'function', '产物应导出 LocalEngine');

const HUMAN = 0;
const PLAYABLE = ['general', 'function_qi', 'function_hp', 'ultimate', 'strategy'];

const stats = {
  states: 0,
  plays: 0,
  ends: 0,
  defends: 0,
  bonus: 0,
  healGiveUp: 0,
  ultimate: 0,
  maxRound: 1,
  hp: { me: 0, ai: 0 },
  gameOver: false,
  winner: null,
};

let latest = null;
let overResolve;
const overPromise = new Promise(resolve => (overResolve = resolve));

const engine = new LocalEngine(
  {
    onRoomState(s) {
      latest = s;
      stats.states += 1;
      stats.maxRound = Math.max(stats.maxRound, s.roundCount || 1);
      if (s.you) {
        stats.hp.me = s.you.hp;
        stats.hp.ai = s.opponent ? s.opponent.hp : 0;
      }
      if (s.gameOver) {
        stats.gameOver = true;
        stats.winner = s.winner;
        overResolve();
      }
    },
    onEventPlayCard(d) {
      stats.plays += 1;
      assert.ok(d && d.card && d.card.name, 'eventPlayCard 应带卡牌信息');
    },
    onEventDamage() {},
    onEventBuffChange() {},
    onEventGameOver(d) {
      stats.gameOver = true;
      stats.winner = d ? d.winner : null;
      overResolve();
    },
    onEventGameSettlement() {},
    onEventTurnEnd() {},
    onEventGameStart() {},
    onEventRoomReset() {},
  },
  '测试玩家',
);

const sleep = ms => new Promise(r => setTimeout(r, ms));

function pick(hand, categories, qi) {
  return hand.find(c => categories.indexOf(c.category) >= 0 && (c.cost || 0) <= qi);
}

/**
 * 结束行动
 *
 * 驱动按「最后收到的状态」决策，可能比引擎慢一拍：上一张牌刚把血打空，
 * 引擎已经切到「等待紧急救血」，这时再 endAction 会被拒。
 * 这不是 bug，交给下一轮（会走紧急救血/防御分支）即可。
 */
function tryEndAction() {
  const r = engine.endAction();
  if (!r.ok && /救血|防御|等待/.test(r.message || '')) return 'wait';
  assert.ok(r.ok, '结束行动应成功：' + r.message);
  stats.ends += 1;
  return 'endAction';
}

/** 人类玩家的一步决策 */
function actOnce() {
  const s = latest;
  if (!s || s.gameOver) return 'over';

  // 1. 绝杀急救
  if (s.ultimateSavePid === HUMAN) {
    engine.useUltimatePouch();
    stats.ultimate += 1;
    return 'ultimate';
  }

  // 2. 紧急救血：有补血牌就打，没有就放弃
  if (s.emergencyHealPid === HUMAN) {
    const heal = pick((s.you && s.you.handCards) || [], ['function_hp'], 99);
    if (heal) {
      const r = engine.playCard(heal.uid);
      assert.ok(r.ok, '补血牌应可打出：' + r.message);
      stats.plays += 1;
      return 'heal';
    }
    engine.giveUpHeal();
    stats.healGiveUp += 1;
    return 'giveUpHeal';
  }

  // 3. 防御：优先防具，其次八卦阵（其余阵法在防御阶段不可用）
  if (s.defensePid === HUMAN) {
    const hand = (s.you && s.you.handCards) || [];
    const armor =
      hand.find(c => c.category === 'armor') ||
      hand.find(c => c.category === 'formation' && c.subtype === 'bagua');
    if (armor) {
      const r = engine.playCard(armor.uid);
      if (r.ok) {
        stats.plays += 1;
        return 'armor';
      }
    }
    const r = engine.confirmDefend();
    assert.ok(r.ok, '放弃防御应成功：' + r.message);
    stats.defends += 1;
    return 'defend';
  }

  // 4. 自己的行动阶段
  if (s.activePid === HUMAN && s.turnPhase === 'action' && !(s.actionEnded && s.actionEnded[HUMAN])) {
    const hand = (s.you && s.you.handCards) || [];
    const qi = (s.you && s.you.qi) || 0;
    let card = pick(hand, PLAYABLE, qi);
    if (!card) return tryEndAction();
    const r = engine.playCard(card.uid);
    if (!r.ok) {
      // 个别牌型在该阶段不可主动打出（如阵法需条件），换一张或直接结束
      const idx = hand.indexOf(card);
      const alt = hand.slice(idx + 1).find(c => PLAYABLE.indexOf(c.category) >= 0 && (c.cost || 0) <= qi);
      if (alt && engine.playCard(alt.uid).ok) {
        stats.plays += 1;
        return 'play';
      }
      return tryEndAction();
    }
    stats.plays += 1;
    return 'play';
  }

  return 'wait';
}

async function main() {
  engine.startGame();

  const deadline = Date.now() + 120000;
  let spins = 0;
  while (Date.now() < deadline) {
    if (stats.gameOver) break;
    const step = actOnce();
    if (step === 'over') break;
    // AI 有 300~600ms 的思考延迟，等待状态推进
    await sleep(step === 'wait' ? 100 : 60);
    spins += 1;
    if (spins > 3000) break;
  }

  engine.destroy(); // 清掉 AI 定时器

  console.log('\n=== 单机无头对局 ===');
  const rows = [
    ['状态推送次数', stats.states],
    ['出牌次数', stats.plays],
    ['结束行动', stats.ends],
    ['放弃防御', stats.defends],
    ['放弃救血', stats.healGiveUp],
    ['绝杀急救', stats.ultimate],
    ['最大回合数', stats.maxRound],
    ['最终血量（我/对手）', stats.hp.me + ' / ' + stats.hp.ai],
    ['对局结束', stats.gameOver ? '是' : '否'],
    ['胜者 pid', stats.winner === null ? 'null' : stats.winner],
  ];
  for (const [k, v] of rows) console.log(`  ${k}：${v}`);

  let failed = 0;
  const check = (name, cond, extra) => {
    if (cond) {
      console.log('  ✓ ' + name);
    } else {
      failed += 1;
      console.log('  ✗ ' + name + (extra === undefined ? '' : '  → ' + JSON.stringify(extra)));
    }
  };

  console.log('\n=== 断言 ===');
  check('状态视图至少推送 10 次', stats.states >= 10, stats.states);
  check('发生过出牌', stats.plays > 0, stats.plays);
  check('回合数推进到 2 以上', stats.maxRound >= 2, stats.maxRound);
  check('双方血量都在 0~12 之间', stats.hp.me >= 0 && stats.hp.me <= 12 && stats.hp.ai >= 0 && stats.hp.ai <= 12, stats.hp);
  check('对局在 120 秒内结束（无死锁）', stats.gameOver, { states: stats.states });
  check('结束时有人胜出或平局', stats.winner === 0 || stats.winner === 1 || stats.winner === null, stats.winner);

  console.log(`\n${failed === 0 ? '全部通过' : failed + ' 项失败'}`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch(e => {
  console.error('测试异常：', e);
  process.exit(1);
});
