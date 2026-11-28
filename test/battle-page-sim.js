/**
 * 对局页的「伪小程序运行时」测试
 *
 * 用最小的 Page / wx 桩把 miniprogram/pages/battle/battle.js 真跑起来，驱动完整流程：
 * 单机开局 → 造缺血局面 → 打开锦囊弹层 → 选牌 → 出牌入区 → 触发结算 → 过场 → 再来一局。
 *
 * 目的：在没有微信开发者工具的环境里，抓 setData 字段错配、事件处理未定义、
 *      弹层/过场状态机卡死这类只在运行期才暴露的问题。
 *
 * 用法：npm run sync:core && node test/battle-page-sim.js
 */
const path = require('path');
const assert = require('assert');

const sleep = ms => new Promise(r => setTimeout(r, ms));

// ===== 最小 wx 桩 =====
const storage = new Map();
const toasts = [];
const modals = [];
let navigatedBack = 0;

// 原生能力调用记录（导航栏尺寸 / 常亮 / 返回拦截 / 震动）
const screens = { keep: [], guard: [], vib: [] };
let modalConfirm = true;

global.wx = {
  getStorageSync: k => (storage.has(k) ? storage.get(k) : ''),
  setStorageSync: (k, v) => storage.set(k, v),
  removeStorageSync: k => storage.delete(k),
  showToast: o => toasts.push(o && o.title),
  showModal: o => {
    modals.push(o);
    if (o && typeof o.success === 'function') o.success({ confirm: modalConfirm, cancel: !modalConfirm });
  },
  navigateBack: () => {
    navigatedBack += 1;
  },
  // iPhone X 尺寸：状态栏 47，胶囊 51~83（高 32）
  getWindowInfo: () => ({ statusBarHeight: 47, windowWidth: 375, windowHeight: 812 }),
  getMenuButtonBoundingClientRect: () => ({ top: 51, right: 368, bottom: 83, left: 281, width: 87, height: 32 }),
  setKeepScreenOn: o => screens.keep.push(!!(o && o.keepScreenOn)),
  enableAlertBeforeUnload: () => screens.guard.push('on'),
  disableAlertBeforeUnload: () => screens.guard.push('off'),
  vibrateShort: o => screens.vib.push(o && o.type),
};

// ===== 最小 Page 桩 =====
let pageDef = null;
global.Page = def => {
  pageDef = def;
};

/** 支持 'a.b.c' 路径的 setData */
function setPath(obj, keyPath, value) {
  const parts = keyPath.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (cur[parts[i]] === undefined || cur[parts[i]] === null) cur[parts[i]] = {};
    cur = cur[parts[i]];
  }
  cur[parts[parts.length - 1]] = value;
}

function createPage(query) {
  const inst = Object.assign({}, pageDef);
  inst.data = JSON.parse(JSON.stringify(pageDef.data));
  inst.setData = function (patch) {
    Object.keys(patch || {}).forEach(k => setPath(this.data, k, patch[k]));
  };
  inst.onLoad(query);
  return inst;
}

// ===== 断言收集 =====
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

(async () => {
  require(path.resolve(__dirname, '..', 'miniprogram', 'pages', 'battle', 'battle.js'));
  assert.ok(pageDef, 'battle.js 应调用 Page()');
  check('页面定义加载成功', !!pageDef && typeof pageDef.applyState === 'function');

  console.log('\n=== 1. 单机开局 ===');
  const page = createPage({ mode: 'local' });
  await sleep(600);
  check('已进入本地对局', page.data.mode === 'local' && page.data.started === true);
  check('拿到手牌', Array.isArray(page.data.handCards) && page.data.handCards.length > 0, page.data.handCards.length);
  check('手牌带类别文案', !!page.data.handCards[0] && !!page.data.handCards[0].categoryText, page.data.handCards[0] && page.data.handCards[0].categoryText);
  check('面板血量字段就绪', page.data.you && page.data.you.hpMax === 12, page.data.you && page.data.you.hp);

  console.log('\n=== 1b. 小程序原生能力 ===');
  // 状态栏 47 + 行高 (51-47)*2+32 = 40 → 总高 87
  check('导航栏高度按胶囊反推（47 + 40）', page.data.navTop === 47 && page.data.navTotal === 87,
    { top: page.data.navTop, total: page.data.navTotal });
  check('右侧给胶囊让位（375-281+8 = 102）', page.data.navGap === 102, page.data.navGap);
  check('进对局开启屏幕常亮', screens.keep[0] === true, screens.keep);
  check('开局后启用返回拦截', screens.guard.indexOf('on') >= 0, screens.guard);
  const share = page.onShareAppMessage();
  check('分享落到大厅而非半场对局', share.path === '/pages/index/index', share.path);

  console.log('\n=== 2. 造缺血局面 → 锦囊三选一 ===');
  const eng = page.local.engine;
  const p0 = eng.state.players[0];
  p0.hp = 2;
  p0.pouches = { zhuge: { que: true, can: true, ji: false } };
  eng.turn.setFirstPlayer(0);
  eng.turn.phase = 'action';
  eng.turn.subPhase = 'idle';
  page.local.pushState();

  check('锦囊标记已渲染', page.data.pouchGroups.length === 1, page.data.pouchGroups);
  check('缺锦囊高亮可用', page.data.pouchGroups[0].marks[0].usable === true);
  check('残锦囊置灰', page.data.pouchGroups[0].marks[1].usable === false);
  check('顶部锦囊按钮可用', page.data.pouchReady === true);

  page.onQuickPouch();
  check('弹层已打开', page.data.pouchPanel.visible === true);
  check('弹层标题含智者与锦囊名', /诸葛亮/.test(page.data.pouchPanel.title) && /缺锦囊/.test(page.data.pouchPanel.title), page.data.pouchPanel.title);
  check('候选牌为三选一', page.data.pouchPanel.choices.length === 3, page.data.pouchPanel.choices.length);

  const handBefore = page.data.handCards.length;
  await page.onPouchChoose({ currentTarget: { dataset: { choice: 'bagua' } } });
  await sleep(50);
  check('选牌后弹层关闭', page.data.pouchPanel.visible === false);
  check('八卦阵已入手牌', page.data.handCards.length === handBefore + 1 &&
    page.data.handCards.some(c => c.name === '八卦阵'), page.data.handCards.map(c => c.name));
  check('缺锦囊标记已消失', page.data.pouchGroups.length === 0 ||
    !page.data.pouchGroups[0].marks.some(m => m.pouch === 'que'), page.data.pouchGroups);

  console.log('\n=== 3. 出牌 → 桌面区 ===');
  // 首发手牌是随机抽的，可能一张武将都没有；从牌库补一张，避免偶发失败
  if (!page.data.handCards.some(c => c.category === 'general')) {
    const deck = eng.state.deck || [];
    const idx = deck.findIndex(c => c.def && c.def.category === 'general');
    if (idx >= 0) {
      p0.hand.push(deck.splice(idx, 1)[0]);
      page.local.pushState();
    }
  }
  const attackCard = page.data.handCards.filter(c => c.category === 'general')[0];
  if (attackCard) {
    page.onSelectCard({ currentTarget: { dataset: { uid: attackCard.uid } } });
    check('选中卡片', page.data.selectedUid === attackCard.uid);
    await page.onPlay();
    await sleep(120);
    // 对手可能先打出同名牌（如「士兵」），所以必须按归属筛
    check('桌面区出现该牌', page.data.deskCards.some(c => c.name === attackCard.name && c.mine === true),
      page.data.deskCards.map(c => c.name + '/' + c.who));
    const mineCard = page.data.deskCards.filter(c => c.name === attackCard.name && c.mine === true).pop();
    check('该牌归属为「我」', !!mineCard && mineCard.mine === true && mineCard.who === '我', mineCard);
  } else {
    check('手牌中存在武将牌（出牌用例）', false, page.data.handCards.map(c => c.category));
  }

  console.log('\n=== 4. 结算 → 过场 → 再来一局 ===');
  eng.state.players[1].hp = 0;
  eng.state.gameOver = true;
  eng.state.result = { winner: 0, reason: 'hp', detail: '测试击杀' };
  page.local.fireGameOver();
  await sleep(60);
  check('触发胜利过场', page.data.overlay === 'win', page.data.overlay);
  check('过场时结算面板尚未出现', page.data.settleVisible === false);
  check('胜者文案为胜利', page.data.winnerText === '胜利', page.data.winnerText);

  await sleep(2000);
  check('过场结束自动弹结算', page.data.settleVisible === true);
  check('结算标题正确', page.data.settle && page.data.settle.title === '胜利', page.data.settle && page.data.settle.title);
  const winShare = page.onShareAppMessage();
  check('结算分享带比分与回合数', /胜利/.test(winShare.title) && /:\s-?\d+/.test(winShare.title) && /回合/.test(winShare.title), winShare.title);
  check('结算后解除返回拦截', screens.guard[screens.guard.length - 1] === 'off', screens.guard);
  check('结算明细为 6 行', page.data.settle && page.data.settle.rows.length === 6);
  check('结算含双方分数', page.data.settle && typeof page.data.settle.myScore === 'number' &&
    typeof page.data.settle.oppScore === 'number', page.data.settle && [page.data.settle.myScore, page.data.settle.oppScore]);

  const oldDeskKeys = page.data.deskCards.map(c => c.key);
  await page.onRematch();
  check('再来一局：过场与结算清空', page.data.overlay === '' && page.data.settleVisible === false && page.data.settle === null);
  check('再来一局：桌面区立即清空', page.data.deskCards.length === 0, page.data.deskCards.length);
  await sleep(400);
  check('再来一局：重新发牌', page.data.handCards.length > 0 && page.data.gameOver === false, page.data.handCards.length);
  check('再来一局：新桌面不含上一局的牌', page.data.deskCards.every(c => oldDeskKeys.indexOf(c.key) < 0),
    page.data.deskCards.map(c => c.name));

  console.log('\n=== 5. 收尾 ===');
  page.onUnload();
  check('卸载后本地引擎已释放', page.local === null);
  check('离开后关闭屏幕常亮', screens.keep[screens.keep.length - 1] === false, screens.keep);
  check('未出现异常弹窗', modals.length === 0, modals.map(m => m.title));

  console.log(`\n通过：${passed} · 失败：${failures.length}`);
  if (failures.length) {
    console.log('失败项：\n - ' + failures.join('\n - '));
    process.exitCode = 1;
  } else {
    console.log('🎉 对局页运行时流程通过');
  }
  process.exit(process.exitCode || 0);
})();
