/**
 * 微信小程序登录 · code2Session
 *
 * 真实模式：配置 WX_APP_ID + WX_APP_SECRET 后，调用微信接口换取 openid
 * Mock 模式：未配置上述环境变量（或显式 WX_MOCK=1）时，用 code 派生一个稳定的假 openid，
 *            便于没有 AppID 时先把登录闭环跑通（接口形状与真实模式完全一致）
 */
import * as crypto from 'crypto';
import * as https from 'https';

export interface WxSession {
  openid: string;
  unionid?: string;
  sessionKey?: string;
  /** 是否为 mock 模式（未配置 AppID/Secret） */
  mock: boolean;
}

let warnedMock = false;

export function isWxMockMode(): boolean {
  // WX_MOCK=1 可强制 mock：测试与本地联调不受本机 .env 里真实凭据的影响
  if (process.env.WX_MOCK === '1') return true;
  return !process.env.WX_APP_ID || !process.env.WX_APP_SECRET;
}

/** 微信返回体 */
interface Code2SessionResp {
  openid?: string;
  unionid?: string;
  session_key?: string;
  errcode?: number;
  errmsg?: string;
}

function getJson(url: string): Promise<any> {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout: 8000 }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => (body += chunk));
      res.on('end', () => {
        try {
          resolve(JSON.parse(body));
        } catch (e) {
          reject(new Error('微信接口返回非 JSON'));
        }
      });
    });
    req.on('timeout', () => req.destroy(new Error('微信接口超时')));
    req.on('error', reject);
  });
}

/** 用 wx.login 拿到的 code 换取 openid（服务端调用，AppSecret 不出服务端） */
export async function code2Session(code: string): Promise<WxSession> {
  if (!code) throw new Error('缺少 code');

  if (isWxMockMode()) {
    if (!warnedMock) {
      warnedMock = true;
      console.warn('[WX] 未配置 WX_APP_ID / WX_APP_SECRET，登录走 mock 模式（openid 由 code 派生）');
    }
    const openid = 'mock_' + crypto.createHash('sha256').update(String(code)).digest('hex').slice(0, 24);
    return { openid, mock: true };
  }

  const appid = process.env.WX_APP_ID as string;
  const secret = process.env.WX_APP_SECRET as string;
  const url =
    'https://api.weixin.qq.com/sns/jscode2session' +
    `?appid=${encodeURIComponent(appid)}` +
    `&secret=${encodeURIComponent(secret)}` +
    `&js_code=${encodeURIComponent(code)}` +
    '&grant_type=authorization_code';

  const data = (await getJson(url)) as Code2SessionResp;
  if (!data || data.errcode || !data.openid) {
    throw new Error(`微信登录失败：${data?.errcode ?? 'unknown'} ${data?.errmsg ?? ''}`.trim());
  }
  return { openid: data.openid, unionid: data.unionid, sessionKey: data.session_key, mock: false };
}
