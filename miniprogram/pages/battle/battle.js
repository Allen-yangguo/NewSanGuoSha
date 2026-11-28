/**
 * 对局页
 *
 * 两种模式，共用同一套状态视图（RoomStateView）与界面：
 *   mode=local  单机人机对战：本地跑 Core 引擎（miniprogram/core/localEngine.js）
 *   mode 省略   联机对战：从服务端 roomState 拿已做视角隔离的状态
 * 页面只做展示与指令下发，不在页面里实现规则。
 */
const socket = require('../../utils/socket');
const storage = require('../../utils/storage');
const sfx = require('../../utils/sfx');
const battleSfx = require('../../utils/battle-sfx');

const view = require('../../utils/battle-view');

const { CATEGORY_TEXT, POUCH_FULL, buildPouchGroups, hasUsablePouch, firstUsablePouch, totalLayers, buildSettle, buildDeskCard } = view;

const DESK_LIMIT = 8;
/** 过场动画时长（ms），播完再显示结算面板 */
const OVERLAY_MS = 1800;

Page({
  data: {
    mode: 'online',
    tableId: 0,
    slot: '',
    connected: false,
    started: false,
    ready: false,
    waiting: true,
    gameOver: false,
    winnerText: '',
    you: null,
    opp: null,
    handCards: [],
    selectedUid: '',
    myTurn: false,
    defenseNeeded: false,
    canEnd: false,
    emergency: false,
    ultimatePending: false,
    logs: [],
    deckCount: 0,
    roundCount: 1,

    // ===== 以下为完整对局 UI 新增 =====
    /** 智者锦囊标记：[{ strategistId, strategistName, marks:[{pouch,label,usable}] }] */
    pouchGroups: [],
    /** 是否有可用锦囊（决定「锦囊」按钮是否高亮） */
    pouchReady: false,
    /** 锦囊选择弹层 */
    pouchPanel: { visible: false, title: '', strategistId: '', pouch: '', choices: [] },
    /** 本回合桌面已打出的牌 */
    deskCards: [],
    /** 出牌/效果飘字 */
    effectVisible: false,
    effectText: '',
    effectKind: 'normal',
    /** 过场：win / lose / draw / '' */
    overlay: '',
    /** 结算面板 */
    settle: null,
    settleVisible: false,
    /** 面板徽标 */
    myLayers: 0,
    oppLayers: 0,
    myStatus: '',
    /** 音效开关（顶栏小按钮） */
    soundOn: true,
  },

  onLoad(query) {
    const mode = query && query.mode === 'local' ? 'local' : 'online';
    this.setData({
      mode: mode,
      tableId: Number((query && query.tableId) || 0),
      slot: (query && query.slot) || 'p1',
      soundOn: sfx.isEnabled(),
    });
    this._unsubs = [];
    this._timers = {};
    // 对局里用到的音效提前建好实例，避免第一次出牌有明显延迟
    sfx.warmup(['play', 'tap', 'hitLight', 'hitHeavy', 'armorLight', 'qi', 'heal', 'strategy', 'ultimate', 'turn']);
    sfx.startBgm();
    if (mode === 'local') this.initLocal();
    else this.initOnline();
  },

  onShow() {
    sfx.resumeBgm();
  },

  onHide() {
    sfx.suspendBgm();
  },

  onUnload() {
    (this._unsubs || []).forEach(fn => fn());
    if (this.data.mode === 'online') socket.onStatusChange = null;
    Object.keys(this._timers || {}).forEach(k => clearTimeout(this._timers[k]));
    this._timers = {};
    clearTimeout(this._hitTimer);
    if (this.local) {
      this.local.destroy();
      this.local = null;
    }
    // 离开对局就停音乐；音效实例留着，下次进对局直接复用
    sfx.stopBgm();
  },

  // ================= 联机模式 =================

  initOnline() {
    this.bindEvents();
    socket.onStatusChange = connected => this.setData({ connected });
    this.enterTable();
  },

  bindEvents() {
    this._unsubs.push(socket.on('roomState', state => this.applyState(state)));
    this._unsubs.push(
      socket.on('eventGameStart', data => {
        const firstIsMe = !!data && !!this.data.you && data.firstPlayerPid === this.data.you.pid;
        this.pushLog(`对局开始，先手：${firstIsMe ? '你' : '对手'}`);
        sfx.play('deal');
      }),
    );
    this._unsubs.push(
      socket.on('eventPlayCard', data => {
        if (!data) return;
        this.addDeskCard(data.actorPid, data.card, data.attackPower);
        // 引擎在服务端，音效只能在这里按事件补；口径与 localEngine.sfxForCard 一致
        sfx.play(battleSfx.forCategory(data.card && data.card.category));
        const hit = battleSfx.delayedHitOf(data.result);
        if (hit) {
          clearTimeout(this._hitTimer);
          this._hitTimer = setTimeout(() => sfx.play(hit.type), hit.delay);
        }
      }),
    );
    this._unsubs.push(
      socket.on('eventDamage', data => {
        if (!data) return;
        this.pushLog(`伤害结算：${data.damage || 0}`);
        sfx.play('hitHeavy');
      }),
    );
    this._unsubs.push(
      socket.on('eventBuffChange', data => {
        if (data) sfx.play(battleSfx.forBuff(data.type));
      }),
    );
    this._unsubs.push(
      socket.on('eventTurnEnd', data => {
        if (data && data.nextRoundCount) this.pushLog(`第 ${data.nextRoundCount} 回合开始`);
      }),
    );
    this._unsubs.push(
      socket.on('eventGameOver', data => {
        if (!data) return;
        const myPid = this.data.you ? this.data.you.pid : null;
        const draw = data.winner === null || data.winner === undefined;
        const win = !draw && data.winner === myPid;
        this.setData({ gameOver: true, winnerText: draw ? '平局' : win ? '胜利' : '失败' });
        sfx.play(battleSfx.forOutcome(draw ? 'draw' : win ? 'win' : 'lose'));
        this.playOverlay(draw ? 'draw' : win ? 'win' : 'lose');
      }),
    );
    this._unsubs.push(socket.on('eventGameSettlement', data => this.applySettlement(data)));
    this._unsubs.push(
      socket.on('eventRoomReset', () => {
        this.resetLocalView({ keepLog: false });
      }),
    );
    this._unsubs.push(
      socket.on('eventPlayerLeave', () => {
        wx.showToast({ title: '对手已离开', icon: 'none' });
      }),
    );
  },

  async enterTable() {
    try {
      await socket.connect();
      const user = storage.getUser() || {};
      const r = await socket.emit('sitDown', {
        tableId: this.data.tableId,
        slot: this.data.slot,
        name: user.nickname || '',
      });
      if (!r.ok) {
        wx.showToast({ title: (r.data && r.data.error) || '入座失败', icon: 'none' });
      }
    } catch (e) {
      wx.showToast({ title: e.message || '连接失败', icon: 'none' });
    }
  },

  // ================= 单机模式 =================

  initLocal() {
    let LocalEngine;
    try {
      LocalEngine = require('../../core/localEngine').LocalEngine;
    } catch (e) {
      wx.showModal({
        title: '单机引擎未构建',
        content: '请先在项目根目录执行 npm run sync:core，再用开发者工具重新编译。',
        showCancel: false,
      });
      return;
    }

    const user = storage.getUser() || {};
    this.setData({ connected: true });
    this.local = new LocalEngine(
      {
        onRoomState: state => this.applyState(state),
        onEventGameStart: data => {
          const firstIsMe = !!data && data.firstPlayerPid === 0;
          this.pushLog(`对局开始，先手：${firstIsMe ? '你' : '对手'}`);
          sfx.play('deal');
        },
        onEventPlayCard: data => {
          if (!data) return;
          this.addDeskCard(data.actorPid, data.card, data.attackPower);
          // 单机模式 result 里带完整 message，直接当效果提示用
          if (data.result && data.result.message) {
            this.showEffect(data.result.message, this.effectKindOf(data.result));
          }
        },
        onEventDamage: data => {
          if (data && data.message) this.pushLog(data.message);
        },
        onEventBuffChange: data => {
          if (data && data.message) this.pushLog(data.message);
        },
        onEventTurnEnd: data => {
          if (data && data.message) this.pushLog(data.message);
          if (data && data.nextRoundCount) this.pushLog(`第 ${data.nextRoundCount} 回合开始`);
          this.setData({ deskCards: [] });
        },
        onEventGameOver: data => {
          const draw = !!data && data.winner === null;
          const win = !!data && data.winner === 0;
          this.setData({ gameOver: true, winnerText: draw ? '平局' : win ? '胜利' : '失败' });
          this.playOverlay(draw ? 'draw' : win ? 'win' : 'lose');
        },
        onEventGameSettlement: data => this.applySettlement(data),
        onEventRoomReset: () => this.resetLocalView({ keepLog: false }),
      },
      user.nickname || '我',
    );
    this.local.startGame();
  },

  // ================= 状态映射 =================

  applyState(state) {
    if (!state) return;
    const you = state.you || null;
    const opp = state.opponent || null;
    const myPid = state.yourPid;
    const myTurn =
      !!you && state.activePid === myPid && state.turnPhase === 'action' && !state.gameOver;
    const defenseNeeded = !!you && state.defensePid === myPid;
    const canEnd = myTurn && !(state.actionEnded && state.actionEnded[myPid]);
    const pouchGroups = buildPouchGroups(you);

    // 回合变化时清空桌面出牌区
    const roundChanged = this.data.roundCount !== (state.roundCount || 1);

    this.setData({
      started: !!state.started,
      waiting: !state.started,
      gameOver: !!state.gameOver,
      roundCount: state.roundCount || 1,
      deckCount: state.deckCount || 0,
      you,
      opp,
      myTurn,
      defenseNeeded,
      canEnd,
      emergency: !!you && state.emergencyHealPid === myPid,
      ultimatePending: !!you && state.ultimateSavePid === myPid,
      pouchGroups: pouchGroups,
      pouchReady: hasUsablePouch(pouchGroups),
      myLayers: totalLayers(you),
      oppLayers: totalLayers(opp),
      myStatus: this.buildStatusText(you, state, myPid),
      handCards: ((you && you.handCards) || []).map(c => ({
        ...c,
        categoryText: CATEGORY_TEXT[c.category] || c.category,
        playable: !state.gameOver && (state.activePid === myPid || state.defensePid === myPid),
      })),
      logs: (state.logs || []).slice(-4).reverse(),
      deskCards: roundChanged ? [] : this.data.deskCards,
      selectedUid:
        this.data.selectedUid && ((you && you.handCards) || []).some(c => c.uid === this.data.selectedUid)
          ? this.data.selectedUid
          : '',
      // 弹层里的锦囊若已不可用（用掉/血量变化），自动关闭
      'pouchPanel.visible': this.data.pouchPanel.visible ? hasUsablePouch(pouchGroups) : false,
    });

    // 轮到我方：一声轻提示（只在 false → true 的瞬间响）
    if (myTurn && this._lastMyTurn === false) sfx.play('turn');
    this._lastMyTurn = myTurn;

    // 新获得锦囊时提示一次（打出智者牌、或被孙尚香偷取）
    let markCount = 0;
    for (let i = 0; i < pouchGroups.length; i++) markCount += pouchGroups[i].marks.length;
    if (this._lastMarkCount !== undefined && markCount > this._lastMarkCount) {
      this.showEffect('获得锦囊 · ' + (pouchGroups[0] ? pouchGroups[0].strategistName : ''), 'normal');
    }
    this._lastMarkCount = state.started ? markCount : undefined;
  },

  /** 我方状态徽标文案（缺血/残血/龟背/鱼鳞） */
  buildStatusText(you, state, myPid) {
    if (!you) return '';
    const tags = [];
    if (you.hp === 1) tags.push('残血');
    else if (you.hp === 2) tags.push('缺血');
    if (state.guiBeiProtectorPid === myPid && state.guiBeiLayers > 0) {
      tags.push(`龟背 ${state.guiBeiLayers} 层/${state.guiBeiRemainingTurns} 回合`);
    }
    if (you.yulin && you.yulin.active) tags.push(`鱼鳞 ${you.yulin.remainingTurns} 回合`);
    if (you.usedNormalQi) tags.push('补气已用');
    if (you.usedBigQi) tags.push('大补气已用');
    return tags.join(' · ');
  },

  pushLog(text) {
    const logs = [text].concat(this.data.logs).slice(0, 4);
    this.setData({ logs });
  },

  /** 桌面出牌区追加一张牌 */
  addDeskCard(actorPid, card, attackPower) {
    const myPid = this.data.you ? this.data.you.pid : null;
    const item = buildDeskCard(actorPid, card, attackPower, myPid);
    if (!item) return;
    this.setData({ deskCards: this.data.deskCards.concat([item]).slice(-DESK_LIMIT) });
    if (!item.mine) this.pushLog(`对手打出「${item.name}」`);
  },

  /** 根据效果类型挑飘字配色 */
  effectKindOf(result) {
    if (!result) return 'normal';
    if (result.triggeredUltimate) return 'ultimate';
    if (result.triggeredReflect) return 'reflect';
    if (result.triggeredDamage) return 'damage';
    if (result.triggeredHeal) return 'heal';
    if (result.triggeredQi) return 'qi';
    if (result.triggeredCharm) return 'charm';
    return 'normal';
  },

  /** 飘字提示（1.6s 后自动消失） */
  showEffect(text, kind) {
    if (!text) return;
    clearTimeout(this._timers.effect);
    this.setData({ effectVisible: true, effectText: text, effectKind: kind || 'normal' });
    this._timers.effect = setTimeout(() => this.setData({ effectVisible: false }), 1600);
  },

  /** 播放胜负过场，结束后自动弹出结算面板 */
  playOverlay(kind) {
    clearTimeout(this._timers.overlay);
    this.setData({ overlay: kind, settleVisible: false, pouchPanel: { visible: false } });
    this._timers.overlay = setTimeout(() => {
      this.setData({ settleVisible: true });
    }, OVERLAY_MS);
  },

  applySettlement(data) {
    if (!data) return;
    const myPid = this.data.you ? this.data.you.pid : 0;
    const settle = buildSettle(data, myPid);
    this.setData({ settle: settle });
    // 没走到过场（例如断线重连回来）也把面板显示出来
    if (!this.data.overlay) {
      this.playOverlay(settle.draw ? 'draw' : settle.win ? 'win' : 'lose');
    }
  },

  /** 重开局/重置房间：清空本局残留 UI */
  resetLocalView(opts) {
    const keepLog = !!(opts && opts.keepLog);
    this._lastMarkCount = undefined;
    this._lastMyTurn = undefined;
    this.setData({
      gameOver: false,
      winnerText: '',
      overlay: '',
      settle: null,
      settleVisible: false,
      deskCards: [],
      selectedUid: '',
      pouchPanel: { visible: false },
      effectVisible: false,
      ready: false,
      logs: keepLog ? this.data.logs : [],
    });
  },

  // ================= 操作 =================

  toast(title) {
    wx.showToast({ title: title || '操作失败', icon: 'none' });
  },

  /** 阻止弹层内部点击冒泡到遮罩 */
  noop() {},

  async onReady() {
    try {
      const r = await socket.emit('ready', {});
      if (r.ok) this.setData({ ready: true });
      else this.toast((r.data && r.data.error) || '准备失败');
    } catch (e) {
      this.toast(e.message || '网络异常');
    }
  },

  onSelectCard(e) {
    const uid = e.currentTarget.dataset.uid;
    sfx.play('tap');
    this.setData({ selectedUid: this.data.selectedUid === uid ? '' : uid });
  },

  /** 顶栏音效开关：关掉即时生效，无需退出对局 */
  onToggleSound() {
    const on = sfx.toggleSfx();
    this.setData({ soundOn: on });
    if (on) sfx.play('tap');
  },

  async onPlay() {
    const uid = this.data.selectedUid;
    if (!uid) {
      this.toast('先选一张牌');
      return;
    }
    if (this.data.mode === 'local') {
      const r = this.local.playCard(uid);
      if (r.ok) this.setData({ selectedUid: '' });
      else this.toast(r.message);
      return;
    }
    try {
      const r = await socket.emit('playCard', { cardUid: uid });
      if (r.ok) this.setData({ selectedUid: '' });
      else this.toast((r.data && r.data.error) || '无法打出');
    } catch (e) {
      this.toast(e.message || '网络异常');
    }
  },

  // ---------- 锦囊 ----------

  /** 点锦囊标记 → 打开候选牌弹层 */
  onPouchTap(e) {
    const ds = e.currentTarget.dataset;
    const strategistId = ds.strategist;
    const pouch = ds.pouch;
    const you = this.data.you;
    if (!you || !you.pouches) return;
    const group = you.pouches.filter(p => p.strategistId === strategistId)[0];
    if (!group) return;
    const opt = (group.options || []).filter(o => o.pouch === pouch)[0];
    if (!opt) {
      this.toast(`${group.strategistName}的${POUCH_FULL[pouch]}当前不可用`);
      return;
    }
    this.setData({
      pouchPanel: {
        visible: true,
        title: `${group.strategistName} · ${opt.pouchName || POUCH_FULL[pouch]}`,
        strategistId: strategistId,
        pouch: pouch,
        choices: opt.choices || [],
      },
    });
  },

  /** 顶部「锦囊」快捷按钮：直接打开第一个可用锦囊 */
  onQuickPouch() {
    const hit = firstUsablePouch(this.data.pouchGroups);
    if (!hit) {
      this.toast('当前没有可用的锦囊');
      return;
    }
    this.onPouchTap({
      currentTarget: { dataset: { strategist: hit.strategistId, pouch: hit.pouch } },
    });
  },

  onPouchClose() {
    this.setData({ 'pouchPanel.visible': false });
  },

  /** 选中候选牌 → 使用锦囊 */
  async onPouchChoose(e) {
    const choice = e.currentTarget.dataset.choice;
    const panel = this.data.pouchPanel;
    if (!choice) return;
    this.setData({ 'pouchPanel.visible': false });

    if (this.data.mode === 'local') {
      const r = this.local.usePouch(panel.strategistId, panel.pouch, choice);
      if (!r.ok) this.toast(r.message);
      return;
    }
    try {
      const r = await socket.emit('usePouch', {
        strategistId: panel.strategistId,
        pouch: panel.pouch,
        choice: choice,
      });
      if (!r.ok) this.toast((r.data && r.data.error) || '使用失败');
    } catch (err) {
      this.toast(err.message || '网络异常');
    }
  },

  /** 结束行动（单机 endAction / 联机 readyNextTurn） */
  async onEndAction() {
    if (this.data.mode === 'local') {
      if (!this.local) return;
      const r = this.local.endAction();
      if (!r.ok) this.toast(r.message);
      return;
    }
    try {
      const r = await socket.emit('readyNextTurn', {});
      if (!r.ok) this.toast((r.data && r.data.error) || '无法结束行动');
    } catch (e) {
      this.toast(e.message || '网络异常');
    }
  },

  /** 补气：normal / big / burst */
  async onBonus(e) {
    const type = (e.currentTarget.dataset && e.currentTarget.dataset.type) || 'normal';
    if (this.data.mode === 'local') {
      if (!this.local) return;
      const r = this.local.useBonus(type);
      if (!r.ok) this.toast(r.message);
      return;
    }
    try {
      const r = await socket.emit('useBonus', { type: type });
      if (!r.ok) this.toast((r.data && r.data.error) || '无法补气');
    } catch (err) {
      this.toast(err.message || '网络异常');
    }
  },

  /** 防御阶段：不出防具，直接吃伤害 */
  async onPassDefense() {
    if (this.data.mode === 'local') {
      if (!this.local) return;
      const r = this.local.confirmDefend();
      if (!r.ok) this.toast(r.message);
      return;
    }
    try {
      const r = await socket.emit('confirmDefend', {});
      if (!r.ok) this.toast((r.data && r.data.error) || '无法放弃防御');
    } catch (e) {
      this.toast(e.message || '网络异常');
    }
  },

  /** 紧急救血：放弃 */
  async onGiveUpHeal() {
    if (this.data.mode === 'local') {
      if (!this.local) return;
      const r = this.local.giveUpHeal();
      if (!r.ok) this.toast(r.message);
      return;
    }
    try {
      const r = await socket.emit('giveUpEmergencyHeal', {});
      if (!r.ok) this.toast((r.data && r.data.error) || '无法放弃救血');
    } catch (e) {
      this.toast(e.message || '网络异常');
    }
  },

  /** 被绝杀击倒：使用急救锦囊 */
  async onUltimatePouch() {
    if (this.data.mode === 'local') {
      if (!this.local) return;
      const r = this.local.useUltimatePouch();
      if (!r.ok) this.toast(r.message);
      else this.showEffect(r.saved ? '急救锦囊生效，抢回一命' : '丹药无效', 'heal');
      return;
    }
    try {
      const r = await socket.emit('useUltimatePouch', {});
      if (!r.ok) {
        this.toast((r.data && r.data.error) || '无法使用急救锦囊');
        return;
      }
      const saved = r.data && r.data.saved;
      this.showEffect(saved ? '急救锦囊生效，抢回一命' : '丹药无效', 'heal');
      // 抽丹后需要单独确认结算（服务端分两步，便于前端做过场）
      await socket.emit('settleUltimateSave', {});
    } catch (e) {
      this.toast(e.message || '网络异常');
    }
  },

  async onGiveUpUltimate() {
    if (this.data.mode === 'local') {
      if (!this.local) return;
      const r = this.local.giveUpUltimateSave();
      if (!r.ok) this.toast(r.message);
      return;
    }
    try {
      const r = await socket.emit('giveUpUltimateSave', {});
      if (!r.ok) this.toast((r.data && r.data.error) || '操作失败');
    } catch (e) {
      this.toast(e.message || '网络异常');
    }
  },

  /** 结算面板：再来一局 */
  async onRematch() {
    if (this.data.mode === 'local') {
      this.resetLocalView({ keepLog: false });
      if (this.local) this.local.startGame();
      return;
    }
    try {
      await socket.emit('prepareNextRound', {});
      this.resetLocalView({ keepLog: false });
    } catch (e) {
      this.toast(e.message || '网络异常');
    }
  },

  /** 结算面板：先不打了，回大厅 */
  async onBackLobby() {
    if (this.data.mode === 'local') {
      this.resetLocalView({ keepLog: true });
      wx.navigateBack({ delta: 1 });
      return;
    }
    try {
      await socket.emit('leaveGame', {});
    } catch (e) {
      /* 忽略 */
    }
    wx.navigateBack({ delta: 1 });
  },

  async onLeave() {
    if (this.data.mode === 'local') {
      wx.navigateBack({ delta: 1 });
      return;
    }
    try {
      await socket.emit('leaveGame', {});
    } catch (e) {
      /* 忽略 */
    }
    wx.navigateBack({ delta: 1 });
  },
});
