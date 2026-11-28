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
  },

  onLoad(query) {
    const mode = query && query.mode === 'local' ? 'local' : 'online';
    this.setData({
      mode: mode,
      tableId: Number((query && query.tableId) || 0),
      slot: (query && query.slot) || 'p1',
    });
    this._unsubs = [];
    if (mode === 'local') this.initLocal();
    else this.initOnline();
  },

  onUnload() {
    (this._unsubs || []).forEach(fn => fn());
    if (this.data.mode === 'online') socket.onStatusChange = null;
    if (this.local) {
      this.local.destroy();
      this.local = null;
    }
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
      }),
    );
    this._unsubs.push(
      socket.on('eventPlayCard', data => {
        if (!data) return;
        const who = data.actorPid === (this.data.you && this.data.you.pid) ? '你' : '对手';
        this.pushLog(`${who} 打出「${data.card && data.card.name}」`);
      }),
    );
    this._unsubs.push(
      socket.on('eventDamage', data => {
        if (!data) return;
        this.pushLog(`伤害结算：${data.damage || 0}`);
      }),
    );
    this._unsubs.push(
      socket.on('eventGameOver', data => {
        if (!data) return;
        const win = data.winner === this.data.slot || (data.winner !== null && data.winner === this.data.yourPid);
        this.setData({ gameOver: true, winnerText: win ? '胜利' : '失败' });
        this.pushLog(`对局结束：${win ? '胜利' : '失败'}`);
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
          this.pushLog(`对局开始，先手：${data && data.firstPlayerPid === 0 ? '你' : '对手'}`);
        },
        onEventPlayCard: data => {
          if (!data) return;
          const who = data.actorPid === 0 ? '你' : '对手';
          this.pushLog(`${who} 打出「${data.card && data.card.name}」`);
        },
        onEventDamage: data => {
          if (data && data.message) this.pushLog(data.message);
        },
        onEventBuffChange: data => {
          if (data && data.message) this.pushLog(data.message);
        },
        onEventTurnEnd: data => {
          if (data && data.message) this.pushLog(data.message);
        },
        onEventGameOver: data => {
          const win = !!data && data.winner === 0;
          const draw = !!data && data.winner === null;
          this.setData({ gameOver: true, winnerText: draw ? '平局' : win ? '胜利' : '失败' });
          this.pushLog(`对局结束：${draw ? '平局' : win ? '胜利' : '失败'}`);
        },
        onEventGameSettlement: () => {},
        onEventRoomReset: () => this.setData({ gameOver: false, winnerText: '', logs: [] }),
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
      handCards: ((you && you.handCards) || []).map(c => ({
        ...c,
        categoryText: CATEGORY_TEXT[c.category] || c.category,
        playable: !state.gameOver && (state.activePid === myPid || state.defensePid === myPid),
      })),
      logs: (state.logs || []).slice(-8).reverse(),
      selectedUid:
        this.data.selectedUid && ((you && you.handCards) || []).some(c => c.uid === this.data.selectedUid)
          ? this.data.selectedUid
          : '',
    });
  },

  pushLog(text) {
    const logs = [text].concat(this.data.logs).slice(0, 8);
    this.setData({ logs });
  },

  // ================= 操作 =================

  toast(title) {
    wx.showToast({ title: title || '操作失败', icon: 'none' });
  },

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
    this.setData({ selectedUid: this.data.selectedUid === uid ? '' : uid });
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

  /** 结束行动（单机） */
  onEndAction() {
    if (!this.local) return;
    const r = this.local.endAction();
    if (!r.ok) this.toast(r.message);
  },

  /** 补气：normal / big / burst */
  onBonus(e) {
    if (!this.local) return;
    const type = (e.currentTarget.dataset && e.currentTarget.dataset.type) || 'normal';
    const r = this.local.useBonus(type);
    if (!r.ok) this.toast(r.message);
  },

  /** 防御阶段：不出防具，直接吃伤害 */
  onPassDefense() {
    if (!this.local) return;
    const r = this.local.confirmDefend();
    if (!r.ok) this.toast(r.message);
  },

  /** 紧急救血：放弃 */
  onGiveUpHeal() {
    if (!this.local) return;
    const r = this.local.giveUpHeal();
    if (!r.ok) this.toast(r.message);
  },

  /** 被绝杀击倒：使用急救锦囊 */
  onUltimatePouch() {
    if (!this.local) return;
    const r = this.local.useUltimatePouch();
    if (!r.ok) this.toast(r.message);
    else if (r.saved) this.pushLog('急救锦囊生效，抢回一命');
  },

  onGiveUpUltimate() {
    if (!this.local) return;
    const r = this.local.giveUpUltimateSave();
    if (!r.ok) this.toast(r.message);
  },

  /** 单机：再来一局 */
  onRestart() {
    if (!this.local) return;
    this.setData({ gameOver: false, winnerText: '', selectedUid: '' });
    this.local.startGame();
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
