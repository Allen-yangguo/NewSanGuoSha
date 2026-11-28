/**
 * 小程序通道冒烟测试（原生 WS + 微信登录）
 *
 * 覆盖：
 *   1. POST /api/wx/login   code → token（mock 模式，同一 code 幂等复用同一账号）
 *   2. GET  /api/wx/config  返回 mock 标记
 *   3. /ws 鉴权（无 token 拒绝、有 token 放行）
 *   4. 双端坐下 → 准备 → 开局（事件推送）
 *   5. roomState 视角隔离（对手手牌为空）
 *   6. 出牌 ack + eventPlayCard 广播
 *   7. 断线重连（同一 token 回到原座位）
 *
 * 用法：node test/wx-ws-smoke.js
 * 说明：会自行拉起一个 PORT=3199 的服务端进程，结束后关闭。
 */
const { spawn } = require('child_process');
const path = require('path');
const WebSocket = require('ws');

const PORT = 3199;
const BASE = `http://127.0.0.1:${PORT}`;
const WS_BASE = `ws://127.0.0.1:${PORT}/ws`;
const ROOT = path.resolve(__dirname, '..');

let passed = 0;
const failures = [];

function check(name, cond, extra) {
  if (cond) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failures.push(name);
    console.log(`  ✗ ${name}${extra ? '  → ' + JSON.stringify(extra) : ''}`);
  }
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function waitForServer(timeoutMs = 40000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/__status`);
      if (res.ok) return true;
    } catch {
      /* 还没起来 */
    }
    await sleep(400);
  }
  throw new Error('服务端启动超时');
}

/** 极简 WS 客户端：emit 带 ack，on 收推送 */
class WxClient {
  constructor(token, opts) {
    this.token = token;
    /** true = 走 Authorization header（小程序端实际用法）；false = 走 ?token= 查询串 */
    this.useHeader = !!(opts && opts.useHeader);
    this.ackId = 1;
    this.pending = new Map();
    this.handlers = new Map();
    this.events = [];
  }

  connect() {
    return new Promise((resolve, reject) => {
      const byQuery = this.token && !this.useHeader;
      const url = byQuery ? `${WS_BASE}?token=${encodeURIComponent(this.token)}` : WS_BASE;
      const options = this.useHeader && this.token ? { headers: { Authorization: `Bearer ${this.token}` } } : undefined;
      this.ws = new WebSocket(url, options);
      const timer = setTimeout(() => reject(new Error('WS 连接超时')), 6000);
      this.ws.on('open', () => {
        clearTimeout(timer);
        resolve();
      });
      this.ws.on('error', err => {
        clearTimeout(timer);
        reject(err);
      });
      this.ws.on('message', raw => {
        let msg;
        try {
          msg = JSON.parse(raw.toString());
        } catch {
          return;
        }
        if (msg.a !== undefined) {
          const p = this.pending.get(msg.a);
          if (p) {
            this.pending.delete(msg.a);
            p(msg.ok, msg.data);
          }
          return;
        }
        if (msg.e) {
          this.events.push({ event: msg.e, data: msg.d });
          const list = this.handlers.get(msg.e) || [];
          for (const fn of list) fn(msg.d);
        }
      });
    });
  }

  on(event, fn) {
    const list = this.handlers.get(event) || [];
    list.push(fn);
    this.handlers.set(event, list);
  }

  waitEvent(event, timeoutMs = 6000) {
    const hit = this.events.find(e => e.event === event);
    if (hit) return Promise.resolve(hit.data);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`等待事件 ${event} 超时`)), timeoutMs);
      this.on(event, data => {
        clearTimeout(timer);
        resolve(data);
      });
    });
  }

  emit(event, payload, timeoutMs = 6000) {
    const id = this.ackId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`事件 ${event} ack 超时`));
      }, timeoutMs);
      this.pending.set(id, (ok, data) => {
        clearTimeout(timer);
        resolve({ ok, data });
      });
      const frame = { e: event, a: id };
      if (payload !== undefined) frame.d = payload;
      this.ws.send(JSON.stringify(frame));
    });
  }

  close() {
    return new Promise(resolve => {
      if (!this.ws || this.ws.readyState === WebSocket.CLOSED) return resolve();
      this.ws.once('close', () => resolve());
      this.ws.close();
    });
  }
}

/** 等一条 started=true 的 roomState（入座时也会推一条未开局的） */
function waitStartedState(client, timeoutMs = 6000) {
  const hit = client.events.find(e => e.event === 'roomState' && e.data && e.data.started === true);
  if (hit) return Promise.resolve(hit.data);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('等待开局 roomState 超时')), timeoutMs);
    client.on('roomState', data => {
      if (data && data.started === true) {
        clearTimeout(timer);
        resolve(data);
      }
    });
  });
}

async function wxLogin(code) {
  const res = await fetch(`${BASE}/api/wx/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  return res.json();
}

async function main() {
  const child = spawn(process.execPath, ['-r', 'ts-node/register', 'server/server.ts'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), NODE_ENV: 'development', BIND_HOST: '127.0.0.1', WX_MOCK: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const serverLog = [];
  child.stdout.on('data', d => serverLog.push(d.toString()));
  child.stderr.on('data', d => serverLog.push(d.toString()));

  let clients = [];
  try {
    await waitForServer();
    console.log('\n=== 1. 微信登录 ===');

    const cfg = await (await fetch(`${BASE}/api/wx/config`)).json();
    check('config 返回 mock 标记', cfg.ok === true && cfg.mock === true, cfg);

    const a1 = await wxLogin('smoke-code-A');
    check('首次登录签发 token', a1.ok === true && typeof a1.token === 'string' && a1.token.length > 20, a1);
    check('uid 沿用 u<id> 规则', typeof a1.user?.uid === 'string' && a1.user.uid.startsWith('u'), a1.user);

    const a2 = await wxLogin('smoke-code-A');
    check('同一 code 幂等复用同一账号', a2.user?.uid === a1.user?.uid, { first: a1.user?.uid, second: a2.user?.uid });

    const b1 = await wxLogin('smoke-code-B');
    check('另一 code 得到不同账号', b1.ok && b1.user?.uid !== a1.user?.uid, b1.user);

    console.log('\n=== 2. WS 鉴权 ===');
    // 无 token：握手应失败
    let rejected = false;
    try {
      const bad = new WxClient('');
      await bad.connect();
      await bad.close();
    } catch {
      rejected = true;
    }
    check('无 token 拒绝握手', rejected);

    const ca = new WxClient(a1.token);
    const cb = new WxClient(b1.token);
    clients = [ca, cb];
    await ca.connect();
    await cb.connect();
    check('携带 token 握手成功', ca.ws.readyState === WebSocket.OPEN && cb.ws.readyState === WebSocket.OPEN);

    // 小程序端把 token 放在 header 里（不再拼 URL），这条覆盖该路径
    let headerOk = false;
    try {
      const ch = new WxClient(a1.token, { useHeader: true });
      await ch.connect();
      headerOk = ch.ws.readyState === WebSocket.OPEN;
      await ch.close();
    } catch {
      headerOk = false;
    }
    check('Authorization header 鉴权可用', headerOk);

    console.log('\n=== 3. 大厅与入座 ===');
    const list1 = await ca.emit('getTableList');
    check('getTableList 返回 10 张桌', list1.ok && Array.isArray(list1.data) && list1.data.length === 10, list1);

    // 机器人可能占座，挑一张两座皆空的桌
    const free = list1.data.find(t => !t.p1.name && !t.p2.name && !t.started);
    check('存在空桌可用', !!free, list1.data?.map(t => ({ id: t.id, p1: t.p1.name, p2: t.p2.name })));
    const tableId = free ? free.id : 1;

    const sitA = await ca.emit('sitDown', { tableId, slot: 'p1', name: a1.user.nickname });
    check('A 落座 p1', sitA.ok === true, sitA);
    const sitB = await cb.emit('sitDown', { tableId, slot: 'p2', name: b1.user.nickname });
    check('B 落座 p2', sitB.ok === true, sitB);

    console.log('\n=== 4. 准备开局 ===');
    const startAPromise = ca.waitEvent('eventGameStart', 8000);
    const startBPromise = cb.waitEvent('eventGameStart', 8000);
    const rA = await ca.emit('ready', {});
    const rB = await cb.emit('ready', {});
    check('双方 ready 均 ack 成功', rA.ok === true && rB.ok === true, { rA, rB });

    const startA = await startAPromise;
    const startB = await startBPromise;
    check('双端收到 eventGameStart', !!startA && !!startB, { startA, startB });
    check('开局事件带先手方(0/1)', startA && (startA.firstPlayerPid === 0 || startA.firstPlayerPid === 1), startA);

    const stateA = await waitStartedState(ca);
    const stateB = await waitStartedState(cb);
    check('roomState 到达', !!stateA && !!stateB);
    check('A 视角初始血量 8/12', stateA?.you?.hp === 8 && stateA?.you?.hpMax === 12, { hp: stateA?.you?.hp, hpMax: stateA?.you?.hpMax });
    check('A 视角对手手牌被隔离', Array.isArray(stateA?.opponent?.handCards) && stateA.opponent.handCards.length === 0, stateA?.opponent?.handCards);
    check('A 视角自己手牌可见', Array.isArray(stateA?.you?.handCards) && stateA.you.handCards.length >= 4, stateA?.you?.handCards?.length);

    console.log('\n=== 5. 出牌与广播 ===');
    const firstPid = startA.firstPlayerPid;
    const actor = stateA.yourPid === firstPid ? ca : cb;
    const watcher = actor === ca ? cb : ca;
    const actorState = actor === ca ? stateA : stateB;

    const hand = actorState?.you?.handCards || [];
    const qi = actorState?.you?.qi ?? 0;
    const order = ['general', 'ultimate', 'function_qi', 'function_hp'];
    const playable = order
      .map(cat => hand.find(c => c.category === cat && (c.cost || 0) <= qi))
      .find(Boolean);
    if (!playable) {
      check('手牌中存在可打出的武将牌', false, actorState?.you?.handCards);
    } else {
      const playWatcher = watcher.waitEvent('eventPlayCard', 6000);
      const playRes = await actor.emit('playCard', { cardUid: playable.uid });
      check('playCard ack 成功', playRes.ok === true, playRes);
      const evt = await playWatcher;
      check('对端收到 eventPlayCard', !!evt && !!evt.card?.name, evt);
      check('打出的是同一张牌', evt?.card?.name === playable.name, { played: playable.name, event: evt?.card?.name });
    }

    console.log('\n=== 6. 锦囊事件通道 ===');
    // 页面按 you.pouches 渲染锦囊标记，字段缺失会直接白屏
    check('roomState 带 pouches 数组', Array.isArray(actorState?.you?.pouches), actorState?.you?.pouches);
    try {
      const noPouch = await actor.emit('usePouch', { strategistId: 'zhuge', pouch: 'que', choice: 'bagua' });
      // 没有锦囊标记时应返回业务错误；能收到 ack 即说明事件在 WS 通道被路由
      check('usePouch 经 WS 通道被路由（返回业务错误）', !!noPouch && noPouch.ok === false, noPouch);
    } catch (e) {
      check('usePouch 经 WS 通道被路由（返回业务错误）', false, e.message);
    }

    console.log('\n=== 7. 断线重连 ===');
    await ca.close();
    const ca2 = new WxClient(a1.token);
    await ca2.connect();
    clients.push(ca2);
    const sitAgain = await ca2.emit('sitDown', { tableId, slot: 'p1', name: a1.user.nickname });
    check('同 token 重连回到原座位', sitAgain.ok === true, sitAgain);
    const stateAfter = await ca2.waitEvent('roomState', 5000);
    check('重连后恢复对局状态', stateAfter?.started === true, stateAfter?.started);
  } finally {
    for (const c of clients) {
      try {
        await c.close();
      } catch {
        /* ignore */
      }
    }
    child.kill('SIGTERM');
    await sleep(500);
  }

  console.log('\n=== 测试结果 ===');
  console.log(`通过：${passed} · 失败：${failures.length}`);
  if (failures.length) {
    console.log('失败项：\n - ' + failures.join('\n - '));
    console.log('\n--- 服务端日志尾部 ---');
    console.log(serverLog.join('').split('\n').slice(-25).join('\n'));
    process.exit(1);
  }
  console.log('🎉 小程序通道冒烟测试通过！');
  process.exit(0);
}

main().catch(err => {
  console.error('测试异常：', err);
  process.exit(1);
});
