/**
 * 对局页（M1 · 能坐下、能准备、能出牌、能看日志）
 *
 * 数据全部来自服务端 roomState（已做视角隔离），页面只做展示与指令下发，
 * 不在本地跑规则，确保与 Web 端同一套逻辑。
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
    logs: [],
    deckCount: 0,
    roundCount: 1,
  },

  onLoad(query) {
    this.setData({ tableId: Number(query.tableId || 0), slot: query.slot || 'p1' });
    this._unsubs = [];
    this.bindEvents();
    socket.onStatusChange = connected => this.setData({ connected });
    this.enterTable();
  },

  onUnload() {
    (this._unsubs || []).forEach(fn => fn());
    socket.onStatusChange = null;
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

  applyState(state) {
    if (!state) return;
    const you = state.you || null;
    const opp = state.opponent || null;
    const myTurn =
      !!you &&
      state.activePid === state.yourPid &&
      state.turnPhase === 'action' &&
      !state.gameOver;
    const defenseNeeded = !!you && state.defensePid === state.yourPid;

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
      handCards: ((you && you.handCards) || []).map(c => ({
        ...c,
        categoryText: CATEGORY_TEXT[c.category] || c.category,
        playable: !state.gameOver && (state.activePid === state.yourPid || state.defensePid === state.yourPid),
      })),
      logs: (state.logs || []).slice(-8).reverse(),
      selectedUid: this.data.selectedUid && (you && you.handCards || []).some(c => c.uid === this.data.selectedUid)
        ? this.data.selectedUid
        : '',
    });
  },

  pushLog(text) {
    const logs = [text].concat(this.data.logs).slice(0, 8);
    this.setData({ logs });
  },

  async onReady() {
    try {
      const r = await socket.emit('ready', {});
      if (r.ok) this.setData({ ready: true });
      else wx.showToast({ title: (r.data && r.data.error) || '准备失败', icon: 'none' });
    } catch (e) {
      wx.showToast({ title: e.message || '网络异常', icon: 'none' });
    }
  },

  onSelectCard(e) {
    const uid = e.currentTarget.dataset.uid;
    this.setData({ selectedUid: this.data.selectedUid === uid ? '' : uid });
  },

  async onPlay() {
    const uid = this.data.selectedUid;
    if (!uid) {
      wx.showToast({ title: '先选一张牌', icon: 'none' });
      return;
    }
    try {
      const r = await socket.emit('playCard', { cardUid: uid });
      if (r.ok) this.setData({ selectedUid: '' });
      else wx.showToast({ title: (r.data && r.data.error) || '无法打出', icon: 'none' });
    } catch (e) {
      wx.showToast({ title: e.message || '网络异常', icon: 'none' });
    }
  },

  async onLeave() {
    try {
      await socket.emit('leaveGame', {});
    } catch (e) {
      /* 忽略 */
    }
    wx.navigateBack({ delta: 1 });
  },
});
