# AppID 与微信登录配置

当前项目使用 **小程序测试号**（AppID `wxc828c1c0066909a4`）。测试号与正式号的能力差别很大，
先看清边界，再决定什么时候必须换成正式号。

## 一、测试号能做什么、不能做什么

| 能力 | 测试号 | 正式小程序 |
|---|---|---|
| `wx.login` + 服务端 `jscode2session` 换 openid | ✅ | ✅ |
| 获取 `access_token`、调用服务端接口 | ✅ | ✅ |
| 微信开发者工具「预览」→ 手机扫码真机运行 | ✅ | ✅ |
| 云开发 / 云托管 | ✅ | ✅ |
| **代码上传密钥 → `miniprogram-ci` 命令行上传** | ❌ 无此入口 | ✅ |
| **体验版 / 提交审核 / 发布上线** | ❌ | ✅ |
| 微信支付、部分需资质接口 | ❌ | ✅（需开通） |
| 主体资质、年审、300 元认证费 | 不需要 | 需要（快速注册可免） |

> 结论：测试号足够**开发和真机验证**，但**上线必须正式号**。
> `docs/mp-upload-guide.md` 那套 CI 上传流程在测试号下走不通 —— 测试号后台没有
> 「开发管理 → 开发设置 → 小程序代码上传密钥」这一项，只能用开发者工具点「预览」。

## 二、服务端配置（已就绪）

凭据放在项目根目录 `.env`（已被 `.gitignore` 忽略，不入库；模板见 `.env.example`）：

```
WX_APP_ID=wxc828c1c0066909a4
WX_APP_SECRET=***
```

`server/env.ts` 在启动时自动加载 `.env` → `.env.local`，**系统环境变量优先级最高**
（部署到云平台时用平台注入的变量即可覆盖，不用改代码）。

未配置时服务端走 mock 模式：openid 由 code 派生，仅用于本地联调，客户端会提示「模拟登录」。

## 三、验证

```bash
npm run wx:check
```

三步检查：配置是否存在 → AppID 形态 → 用 `client_credential` 换一次 `access_token`。
能拿到 token 就说明**凭据有效、出网正常、当前出口 IP 未被限制**。

想看服务端是否真的走了微信接口（而不是 mock）：

```bash
curl -s http://127.0.0.1:3000/api/wx/config          # → {"ok":true,"mock":false}
curl -s -X POST http://127.0.0.1:3000/api/wx/login \
  -H "Content-Type: application/json" -d '{"code":"fake"}'
# → {"ok":false,"message":"微信登录失败：40029 invalid code, rid: ..."}
```

`40029 invalid code` 是**好消息**：说明请求确实打到了微信 `jscode2session`，只差一个真 code。

## 四、一致性约定

`project.config.json` 的 `appid` 必须与 `.env` 的 `WX_APP_ID` 相同。
`test/mp-static-check.js` 已加断言（有 `.env` 时比对，CI 无 `.env` 则跳过），
两处不一致会直接让 `npm run test:mpstatic` 失败 —— 这类错在真机上表现为 `40013` 或 openid 对不上。

## 五、换正式号时要改什么

1. `project.config.json` 的 `appid` → 新 AppID
2. `.env` 的 `WX_APP_ID` / `WX_APP_SECRET` → 新值
3. `scripts/mp/.env` 写入 `MP_APPID` + `MP_KEY_PATH`，并把 `private.key` 放到 `scripts/mp/`
4. `npm run test:mpstatic && npm run wx:check` 全绿后再 `npm run mp:upload`
