# 项目交接与上下文快照

> 用途：任何一台新电脑、任何一次新会话，读这一份就能接上进度，不必翻历史对话。
> 最后更新：2026-11-28，对应提交 `5a386dc`

## 一、一句话现状

三国 1V1 卡牌对战项目，Web 版（Vue 3 + Express + Socket.IO）已在 `main`；**微信小程序版已在 `feat/wechat-miniprogram` 分支完成到"可玩、可测、可上传"的程度**，单机模式开箱即玩，联机需要服务端；当前唯一硬阻塞是**正式 AppID + 上传密钥**（测试号不能上传代码）。

## 二、分支与提交

| 分支 | 状态 | 说明 |
|---|---|---|
| `main` | 已推送 | 仓库卫生、LICENSE、CI 绿 |
| `feat/wechat-miniprogram` | 已推送，HEAD `5a386dc` | 小程序全部工作，17 个提交 |

`main` 上 CI 配置在 `.github/workflows/ci.yml`，跑 `typecheck` + 引擎/牌库测试 + `test:wx` 静态检查。

## 三、技术栈与目录

```
assets/scripts/core/     核心引擎（与渲染无关，小程序和 Web 共用同一份）
server/                  Express 5 + Socket.IO 4
  transport/wsGateway.ts 原生 WebSocket 网关（/ws，帧格式 {e,d,a}）
  auth/wx.ts             jscode2session 换取 openid，支持 WX_MOCK=1
  auth/wxRoutes.ts       POST /api/wx/login、GET /api/wx/config
  env.ts                 零依赖加载 .env / .env.local
client/                  Vue 3 + Vite 6（Web 版）
miniprogram/             微信小程序（原生，非 Taro）
  core/                  引擎产物，gitignore，由 npm run sync:core 生成
  utils/sfx.js           音效播放层（InnerAudioContext 池 + 节流）
  assets/audio/          18 个音效 + 24s BGM，共 282KB，程序化合成
scripts/mp/gen-audio.js  音效合成脚本（纯 Node + ffmpeg，固定随机种子）
scripts/mp/upload.js     miniprogram-ci 上传（preview / upload）
test/                    全部测试，node 直跑，无测试框架
docs/                    设计与决策文档
```

## 四、已完成能力

**服务端**

- 原生 WebSocket 与 Socket.IO 双通道，共用同一套对局广播逻辑
- 微信登录：真实调用 `jscode2session`；未配置凭据或 `WX_MOCK=1` 时走 mock，接口形状一致
- `npm run wx:check` 自检凭据、出网、token 换取，报错按 errcode 给中文解释

**小程序**

- 微信登录、大厅、对局、战绩、联机地址运行时可切换（局域网 IP 直连）
- 单机人机对战：esbuild 把 `assets/scripts/core` + `localEngine.ts` 打成 103KB 产物，直接 `require`
- 完整对局 UI：锦囊三选一、桌面出牌区、飘字、过场（1800ms）、结算面板、全部联机操作
- 音效：18 个音效 + BGM，程序化合成压进主包；同类 50~160ms 节流；BGM 随生命周期挂起恢复
- 原生能力：自定义导航栏（按胶囊位置反推行高）、`setKeepScreenOn`、震动、`enableAlertBeforeUnload`、分享、下拉刷新、`getUpdateManager`、网络状态监听
- 上传链路：`miniprogram-ci`，`npm run mp:preview` / `mp:upload`

## 五、关键决策（重新讨论前先看这里）

| 决策 | 理由 |
|---|---|
| **小程序，不是小游戏** | `compileType: miniprogram`。小游戏唯一独占的是开放数据域（好友排行），本项目走服务端全局榜用不上。同一 AppID 注册时二选一，选了不能改 |
| **不搬 Web 的 2.8MB mp3，改程序化合成** | 主包体积限制 2MB。合成后 282KB，且音色可按需调。**引擎逻辑完全沿用原版**，只有素材层换了实现 |
| **原生小程序，不用 Taro** | 引擎是纯 TS，esbuild 一次打包即可，引入框架层没有收益，反而多一层构建和调试成本 |
| **服务端与 Web 共用一套 core** | 单机对局在本地跑引擎，联机由服务端跑引擎推状态，两端行为一致，不需要维护两份规则 |
| **上传走 miniprogram-ci 而非开发者工具** | 沙箱是无 GUI 的 Linux，微信开发者工具只有 Windows/macOS 版 |
| **地址存在 storage 而非编译进包** | 局域网调试时手机 IP 会变，改一行代码就要重新上传，代价太高 |
| **不做 Worker 跑引擎** | 单次 AI 决策 < 5ms，放进 Worker 反而增加消息序列化开销 |

## 六、当前阻塞

| 阻塞 | 影响 | 解法 |
|---|---|---|
| **测试号不能上传代码** | 产不出体验版二维码，只能开发者工具「预览」（25 分钟有效） | 注册正式小程序号 |
| **正式 AppID + `private.key` 未获取** | `mp:upload` 跑不通 | 公众号后台「小程序管理 → 添加 → 快速注册并认证」，复用主体资质免 300 元 |
| **登录页扫码在沙箱不可用** | 微信对 IDC 网段风控，`scanloginqrcode` 返回 retkey 11、0 字节 | 注册/登录这类需要扫码的动作必须在非机房网络完成 |
| **公网部署未定** | 体验版要求 HTTPS + 备案域名 | 三选一：局域网（调试够用）/ Zeabur / 备案域名 |

## 七、待办（按优先级）

1. 拿正式 AppID + 上传密钥 → 上传 → 后台「选为体验版」→ 固定二维码
2. 真机验收三项主观项：**出牌节奏、AI 强度、音效与震动手感**
3. 配置真实 `jscode2session`（正式号后换 `WX_APP_ID` / `WX_APP_SECRET` 即可，代码无需改）
4. 游客登录入口（当前只有 `wx.login` + 单机免登录）
5. 合规线：企业主体、游戏类目、软著、ICP 备案，棋牌类可能还要版号

## 八、新电脑环境重建（四步，缺一步就跑不起来）

```bash
git clone https://github.com/Allen-yangguo/NewSanGuoSha.git
cd NewSanGuoSha && git checkout feat/wechat-miniprogram
npm ci                     # Node 20（.nvmrc），22 亦可，18 会有 ts-node ESM 问题
```

```bash
cp .env.example .env
# 填 WX_APP_ID 与 WX_APP_SECRET；AppSecret 在小程序后台「开发管理 → 开发设置」查看
# 不填也能跑，服务端会自动走 mock 登录
```

```bash
npm run sync:core          # 必做！miniprogram/core/ 是 gitignore 的产物
npm run wx:check           # 自检：应打印 token 换取成功
npm run typecheck          # 应 0 错误
npm run test:wx            # 静态 90 / 地址 9 / 原生 9 / 音效 22 / 通道 26
```

## 九、已知坑

- **忘了 `sync:core`**：小程序报模块找不到，`miniprogram/core/localEngine.js` 不存在。改引擎后也要重跑，否则跑的还是旧逻辑。
- **`.env` 不在仓库里**：新克隆必须建，否则静默走 mock 登录，真机上 `wx.login` 换不到真 openid。
- **`project.config.json` 的 appid 必须与 `.env` 的 `WX_APP_ID` 一致**，静态检查会断言这一条。
- **体验版必须备案域名 + HTTPS**；开发者工具里勾「不校验合法域名」只在调试阶段有效。
- **`wx.setKeepScreenOn` 要在 `onHide` 关闭**，否则退出后屏幕仍常亮。
- **音效首次不响**：微信要求用户交互后才能播放，点一下屏幕即可。
- **`battle-page-sim` 曾有偶发失败**：首手无武将时要从牌库补牌，桌面牌按归属匹配，已修，改动时别回退这两处。
- **牌库口径统一 135 张**，README 与代码不要再出现 104 这个数字。

## 十、测试清单

```bash
npm run typecheck      # 0 错误
npm run test:deck      # 牌库 135
npm run test:engine    # 引擎 92
npm run test:v43       # v4.3 规则 73
npm run test:view      # 对局视图逻辑 14
npm run test:page      # 对局页 39 + 联机 29
npm run test:wx        # 小程序全套：静态 90 + 地址 9 + 原生 9 + 音效 22 + 通道 26
npm run test:mpstatic  # 仅静态检查
```
