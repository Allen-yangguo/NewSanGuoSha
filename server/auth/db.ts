/**
 * 用户管理 · JSON 文件数据访问层（纯 JS，无原生模块依赖）
 * 单文件 data/users.json，首次启动自动创建
 */
import * as path from 'path';
import * as fs from 'fs';

const DB_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DB_DIR, 'users.json');

interface SmsCodeRow {
  id: number;
  phone: string;
  code: string;
  purpose: string;
  expires_at: string;
  consumed: boolean;
  created_at: string;
}

interface DBData {
  users: UserRow[];
  sms_codes: SmsCodeRow[];
  guests: { guest_id: string; created_at: string; last_active: string }[];
  records: Record<string, RecordRow>;
  nextId: { users: number; sms_codes: number };
}

export interface UserRow {
  id: number;
  phone: string;
  /** 用户名(用户名注册模式填写;手机号注册用户为空字符串) */
  username: string;
  password_hash: string;
  nickname: string;
  created_at: string;
  updated_at: string;
  /** 是否为模拟玩家(机器人) */
  isBot?: boolean;
  /** 微信小程序 openid(小程序注册用户才有) */
  wx_openid?: string;
  /** 微信 unionid(绑定开放平台后才有) */
  wx_unionid?: string;
  /** 微信头像 URL */
  avatar?: string;
  /** 注册来源:手机号 / 微信 / 游客 */
  login_type?: 'phone' | 'wx' | 'guest';
}

let _data: DBData | null = null;

function loadData(): DBData {
  if (_data) return _data;
  if (!fs.existsSync(DB_DIR)) fs.mkdirSync(DB_DIR, { recursive: true });
  if (!fs.existsSync(DB_PATH)) {
    const fresh: DBData = { users: [], sms_codes: [], guests: [], records: {}, nextId: { users: 1, sms_codes: 1 } };
    _data = fresh;
    saveData();
    return _data;
  }
  const raw = fs.readFileSync(DB_PATH, 'utf-8');
  let parsed: DBData;
  try {
    parsed = JSON.parse(raw);
    if (!parsed.users) parsed.users = [];
    if (!parsed.sms_codes) parsed.sms_codes = [];
    if (!parsed.guests) parsed.guests = [];
    if (!parsed.nextId) parsed.nextId = { users: 1, sms_codes: 1 };
    if (!parsed.records) parsed.records = {};
    // 兼容旧数据：为缺少 nickname/username 的用户补默认值
    for (const u of parsed.users) {
      if (!u.nickname) u.nickname = `玩家${u.id}`;
      if (u.username === undefined) u.username = '';
      if (u.login_type === undefined) u.login_type = u.wx_openid ? 'wx' : 'phone';
    }
  } catch {
    parsed = { users: [], sms_codes: [], guests: [], records: {}, nextId: { users: 1, sms_codes: 1 } };
  }
  _data = parsed;
  return _data;
}

function saveData(): void {
  if (!_data) return;
  fs.writeFileSync(DB_PATH, JSON.stringify(_data, null, 2), 'utf-8');
}

/** 初始化（兼容旧 getDb 调用，确保数据文件存在） */
export function getDb(): { ok: boolean } {
  loadData();
  return { ok: true };
}

// ===== 用户表 =====
export function findUserByPhone(phone: string): UserRow | undefined {
  return loadData().users.find(u => u.phone === phone);
}

export function findUserByUsername(username: string): UserRow | undefined {
  return loadData().users.find(u => u.username === username);
}

/** 按账号查找(手机号或用户名,用于登录) */
export function findUserByAccount(account: string): UserRow | undefined {
  return loadData().users.find(u => u.phone === account || u.username === account);
}

export function findUserById(id: number): UserRow | undefined {
  return loadData().users.find(u => u.id === id);
}

/** 按微信 openid 查找(小程序登录) */
export function findUserByOpenId(openid: string): UserRow | undefined {
  if (!openid) return undefined;
  return loadData().users.find(u => u.wx_openid === openid);
}

/** 创建微信小程序用户(无手机号/无密码,openid 唯一) */
export function createWxUser(openid: string, opts: { nickname?: string; avatar?: string; unionid?: string } = {}): UserRow {
  const data = loadData();
  const now = new Date().toISOString();
  const id = data.nextId.users++;
  const row: UserRow = {
    id,
    phone: '',
    username: '',
    password_hash: '',
    nickname: (opts.nickname || '').trim() || `玩家${id}`,
    created_at: now,
    updated_at: now,
    wx_openid: openid,
    wx_unionid: opts.unionid,
    avatar: opts.avatar || '',
    login_type: 'wx',
  };
  data.users.push(row);
  saveData();
  return row;
}

/** 把已有账号(手机号/用户名注册)绑定到某个微信 openid —— 二期「账号合并」用 */
export function bindWxOpenId(id: number, openid: string, unionid?: string): boolean {
  const data = loadData();
  const user = data.users.find(u => u.id === id);
  if (!user) return false;
  const occupied = data.users.find(u => u.wx_openid === openid && u.id !== id);
  if (occupied) return false;
  user.wx_openid = openid;
  if (unionid) user.wx_unionid = unionid;
  user.updated_at = new Date().toISOString();
  saveData();
  return true;
}

export function createUser(phone: string, passwordHash: string, nickname: string, username: string = ''): UserRow {
  const data = loadData();
  const now = new Date().toISOString();
  const row: UserRow = {
    id: data.nextId.users++,
    phone,
    username,
    password_hash: passwordHash,
    nickname: nickname || `玩家${data.nextId.users}`,
    created_at: now,
    updated_at: now,
  };
  data.users.push(row);
  saveData();
  return row;
}

// ===== 模拟玩家（机器人）=====
/** 创建模拟玩家（昵称由调用方生成；永不用于真实登录） */
export function createBotUser(nickname: string): UserRow {
  const data = loadData();
  const now = new Date().toISOString();
  const row: UserRow = {
    id: data.nextId.users++,
    phone: '',
    username: `bot_${Date.now()}_${data.nextId.users}`,
    password_hash: '$2b$10$botbotbotbotbotbotbotbotbotbotbotbotbotb', // 不可登录
    nickname,
    created_at: now,
    updated_at: now,
    isBot: true,
  };
  data.users.push(row);
  saveData();
  return row;
}

/** 所有模拟玩家 */
export function listBots(): UserRow[] {
  return loadData().users.filter(u => u.isBot);
}

/** 判断某用户是否为模拟玩家 */
export function isBotUser(uid: string): boolean {
  if (!uid.startsWith('u')) return false;
  const id = Number(uid.slice(1));
  const u = loadData().users.find(x => x.id === id);
  return !!u?.isBot;
}

export function updateUserNickname(id: number, nickname: string): void {
  const data = loadData();
  const user = data.users.find(u => u.id === id);
  if (user) {
    user.nickname = nickname;
    user.updated_at = new Date().toISOString();
    saveData();
  }
}

export function updateUserPassword(phone: string, passwordHash: string): void {
  const data = loadData();
  const user = data.users.find(u => u.phone === phone);
  if (user) {
    user.password_hash = passwordHash;
    user.updated_at = new Date().toISOString();
    saveData();
  }
}

// ===== 用户管理（管理后台）=====
/** 用户列表/搜索: 关键词匹配 id / 手机号 / 用户名 / 昵称 */
export function listUsers(keyword: string): UserRow[] {
  const data = loadData();
  const kw = (keyword || '').trim().toLowerCase();
  if (!kw) return [...data.users];
  return data.users.filter(u =>
    String(u.id) === kw ||
    u.phone.toLowerCase().includes(kw) ||
    (u.username || '').toLowerCase().includes(kw) ||
    (u.nickname || '').toLowerCase().includes(kw),
  );
}

/** 按 id 重置密码 */
export function updateUserPasswordById(id: number, passwordHash: string): boolean {
  const data = loadData();
  const user = data.users.find(u => u.id === id);
  if (!user) return false;
  user.password_hash = passwordHash;
  user.updated_at = new Date().toISOString();
  saveData();
  return true;
}

/** 删除用户(同时删除其战绩) */
export function deleteUser(id: number): boolean {
  const data = loadData();
  const idx = data.users.findIndex(u => u.id === id);
  if (idx < 0) return false;
  data.users.splice(idx, 1);
  delete data.records[`u${id}`];
  saveData();
  return true;
}

// ===== 游客表 =====
export function touchGuest(guestId: string): void {
  const data = loadData();
  const now = new Date().toISOString();
  const existing = data.guests.find(g => g.guest_id === guestId);
  if (existing) {
    existing.last_active = now;
  } else {
    data.guests.push({ guest_id: guestId, created_at: now, last_active: now });
  }
  saveData();
}

// ===== 短信验证码表 =====
export function insertSmsCode(phone: string, code: string, purpose: string, expiresAt: string): void {
  const data = loadData();
  const createdAt = new Date().toISOString();
  data.sms_codes.push({
    id: data.nextId.sms_codes++,
    phone, code, purpose, expires_at: expiresAt,
    consumed: false, created_at: createdAt,
  });
  saveData();
}

export function findLatestSmsCode(phone: string, purpose: string): { id: number; code: string; expires_at: string } | undefined {
  const data = loadData();
  // 倒序找最新一条未消费的
  for (let i = data.sms_codes.length - 1; i >= 0; i--) {
    const row = data.sms_codes[i];
    if (row.phone === phone && row.purpose === purpose && !row.consumed) {
      return { id: row.id, code: row.code, expires_at: row.expires_at };
    }
  }
  return undefined;
}

export function markSmsCodeConsumed(id: number): void {
  const data = loadData();
  const row = data.sms_codes.find(s => s.id === id);
  if (row) {
    row.consumed = true;
    saveData();
  }
}

// ===== 用户战绩表 =====
export interface RecordRow {
  uid: string;
  totalGames: number;
  wins: number;
  losses: number;
  draws: number;
  totalScore: number;
  firstBloods: number;
  successfulAttacks: number;
  ultimateKills: number;
  /** 当天对局数(今日活跃榜用,跨日重置) */
  todayGames: number;
  /** todayGames 对应的日期(YYYY-MM-DD,本地时区) */
  todayKey: string;
}

function emptyRecord(uid: string): RecordRow {
  return {
    uid, totalGames: 0, wins: 0, losses: 0, draws: 0,
    totalScore: 0, firstBloods: 0, successfulAttacks: 0, ultimateKills: 0,
    todayGames: 0, todayKey: '',
  };
}

export function getRecord(uid: string): RecordRow {
  const data = loadData();
  if (!data.records[uid]) {
    data.records[uid] = emptyRecord(uid);
    saveData();
  }
  return data.records[uid];
}

export function updateRecord(uid: string, patch: Partial<RecordRow>): void {
  const data = loadData();
  if (!data.records[uid]) data.records[uid] = emptyRecord(uid);
  Object.assign(data.records[uid], patch);
  saveData();
}

// ===== 排行榜 =====

/** 北京时间日期 YYYY-MM-DD(固定 UTC+8,不随服务器时区变化;活跃榜按北京"今天"统计) */
export function localDateStr(d: Date = new Date()): string {
  const bj = new Date(d.getTime() + 8 * 3600 * 1000);
  const m = String(bj.getUTCMonth() + 1).padStart(2, '0');
  const day = String(bj.getUTCDate()).padStart(2, '0');
  return `${bj.getUTCFullYear()}-${m}-${day}`;
}

export interface LeaderboardRow {
  rank: number;
  uid: string;
  nickname: string;
  isBot: boolean;
  totalScore: number;
  totalGames: number;
  wins: number;
  todayGames: number;
}

/**
 * 排行榜前十
 * @param type 'score' = 累计积分榜; 'active' = 今日活跃榜(当天对局数,跨日自动归零)
 * @param limit 数量(默认 10)
 */
export function getLeaderboard(type: 'score' | 'active', limit = 10): LeaderboardRow[] {
  const data = loadData();
  const today = localDateStr();
  const userByUid = new Map<string, UserRow>();
  for (const u of data.users) userByUid.set(`u${u.id}`, u);
  const rows: LeaderboardRow[] = [];
  for (const r of Object.values(data.records)) {
    const user = userByUid.get(r.uid);
    if (!user) continue; // 记录对应用户已删除
    const todayGames = r.todayKey === today ? (r.todayGames || 0) : 0;
    rows.push({
      rank: 0,
      uid: r.uid,
      nickname: user.nickname,
      isBot: !!user.isBot,
      totalScore: r.totalScore || 0,
      totalGames: r.totalGames || 0,
      wins: r.wins || 0,
      todayGames,
    });
  }
  rows.sort((a, b) =>
    type === 'score' ? b.totalScore - a.totalScore : b.todayGames - a.todayGames,
  );
  return rows.slice(0, limit).map((r, i) => ({ ...r, rank: i + 1 }));
}
