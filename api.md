# BAO 4.0 接口草案

下列接口是联调约定，当前还没有 HTTP 服务。统一前缀 `/v1`，活动内路径另加 `/events/{eventId}`。时间使用带时区的 ISO 8601，现场展示按北京时间。公开信息无需登录，私人接口从 Bearer 会话取得账号，忽略请求体中的用户标识、权限和分数。

## 观众端

| 方法与路径 | 谁能用 | 主要输入与返回 |
|---|---|---|
| `POST /v1/sessions/wechat` | 小程序 | 传 `code`，返回 `token, expiresAt`。该接口不加活动前缀 |
| `GET /public` | 游客 | 场次信息、阶段、场地、海报、购票跳转配置和配置版本 |
| `GET /dashboard` | 已登录 | 当前用户的绑定、个人进度、全场进度、章节权限、点位状态、模式、日程和通知。按身份和阶段裁剪 |
| `PATCH /me` | 已登录 | 可改昵称、签名、头像资源 ID 和本人社交资料。昵称最多 16 字，签名与每项社交资料最多 30 字 |
| `POST /me/avatar` | 已登录 | 上传图片，经类型、大小和归属检查后得到资源 ID。旧本地文件路径留在设备 |
| `POST /activation` | 展前或场内未封榜 | `{method, value}`，方法为 `qr` 或 `manual`，兑换码始终是字符串。返回 `pass.number` |
| `POST /checkins` | 场内已激活且未封榜 | 传 `value`，成功返回点位、两种分值和本次新开放的章节 ID |
| `POST /runs` | 模式可用且未封榜 | 传 `mode`，返回服务端生成的 `runId, challenge, expiresAt` |
| `PUT /runs/{runId}/result` | 本人、未封榜且未过期 | 传拼图操作或可复核结果，服务端判定成功与首通。已结算的本人局重试只读原结果 |
| `GET /records?cursor=…` | 已激活 | 按时间和稳定 ID 倒序分页的个人打卡、游戏记录及下一页游标 |
| `GET /chapters/{chapterId}` | 符合章节条件 | 返回 `meta, revision, frames` 以及本人断点。每次取正文都重新鉴权 |
| `PUT /chapters/{chapterId}/progress` | 符合章节条件 | 传 `revision, version, index, answers, complete`。按版本比较写入并返回新版本 |

微信登录建议由小程序调用 `wx.login`，服务端用临时凭据调用 `code2Session`，按应用和 OpenID 查找账号，签发自己的随机会话。应用密钥和会话密钥留在服务端。登录失败仍能看公开信息。流程可参照[微信小程序登录说明](https://developer.cloud.tencent.com/article/2481825?policyId=1004)。

### 一个容易误判的扫码结果

第一幕已发布，第二幕达标但尚未发布。某位已激活观众首次扫到 `signal`，假设该点只计入全场。下面是一次示例返回。

```json
{
  "status": "ok",
  "id": "signal",
  "points": 0,
  "globalPoints": 20,
  "unlockedChapterIds": ["signal"],
  "unlockedModes": ["story"],
  "controlVersion": 2
}
```

如果主办方还没有发布第一幕，`unlockedChapterIds` 就是空数组。前端显示已找到线索，开放剧情挑战，等到发布后再显示新章节。重扫返回 `duplicate` 和零增量，页面重新取快照。超时后从快照和记录确认是否成功，避免本地再加一次。

### 快照的边界

- `dashboard` 至少返回 `phase, activated, canEnter, canArchive, scoringOpen, pass, profile, personal, global, chapters, modes, clues, tasks, controlVersion, contentVersion, serverTime`。`global` 包含 `points, goal, percent, frozenAt`。`phase` 和 `controlVersion` 无法描述所有个人变化，个人写入成功后也要刷新。
- `canEnter` 表示场内且已激活，`canArchive` 表示已存档且已激活。`scoringOpen` 还要求未封榜。当前读者在封榜后能继续阅读。
- 章节卡保留 `id, no, title, description, cover, allowed, complete, percent`。锁定时给出 `lockReason`，区分 `NOT_RELEASED` 与 `SIGNAL_REQUIRED`。目录不含未发布结局。`post` 只带一个已公布结局，避免 `lifecycle/index.js` 从多个结局中取错。
- 游客、现场人员和已存档用户看到不同字段。私人响应禁止共享缓存，不返回兑换码、点位原码、OpenID、其他观众的资料或内部剧情。个人设置、动画和底栏状态留在设备。
- `401` 表示需重新登录，`403` 表示缺少激活或访问权限，`409` 表示时段、配置或进度版本冲突，`422` 表示内容无效，`429` 表示需要放慢请求。错误体带 `code, message, requestId`。同人重复激活、重复打卡和同局重试是已处理结果，返回 200。跨封榜重试先查本人已有记录，禁止新增计分。

## 工作人员端

活动内路径加 `/ops`。后台有独立登录和角色，操作人由服务端会话提供。预演与真实操作分开授权，观众会话不能访问。

| 方法与路径 | 操作 | 限制 |
|---|---|---|
| `GET /ops/state` | 查看阶段、实际总分、门槛、已发布状态、下一幕、版本和最近操作 | 不含原始卡码 |
| `POST /ops/preview` | 输入假设分数和目标，返回每幕所需点数、是否够分、已发布和下一幕 | 只读调用 `preview_acts`，参数须为非负整数，目标须大于零 |
| `POST /ops/open` | 展前进入场内 | 检查卡批次、五幕清单、点位、资源和规则版本。单独的开场事务待实现 |
| `POST /ops/control` | 传 `action, target, controlVersion, reason` | `release` 只发布达标的下一幕，`override` 可提前开放下一幕，`freeze` 停止计分，`archive` 封榜后公布结局 |
| `POST /ops/cards/replace` | 核验后换卡 | 保留参与记录，撤销旧绑定并停用旧码，记录操作人和原因 |

示例请求 `POST /v1/events/bao4/ops/control` 如下。

```json
{
  "action": "release",
  "target": "signal",
  "controlVersion": 1,
  "reason": "第一幕舞台提示已结束"
}
```

正式接口不接收试算分数、工作人员 ID 或任意章节正文。封榜时 `target` 为空，归档时为 `ending-a`。控台显示将要发布的章节和受影响范围，提前放行、封榜和归档二次确认。版本过期后刷新实际状态，不自动重放下一条命令。当前 SQL 演示了这四种操作的事务，生产接口还需鉴权、请求验证和异常映射。

## 接到现有小程序

| 现有位置 | 改动建议 |
|---|---|
| `utils/activity.js`、`utils/presentation.js` | 保留同步 `account() / dashboard()` 读取本地快照。新增异步刷新与写入，首屏先展示公开信息，登录态恢复后再判断私有直达页。不要把现有同步调用整体换成 Promise |
| `pages/sections.js`、`utils/detail.js` | 进入前台、提交成功、回到首页或剧情页时刷新。场内可见时建议每 10–15 秒带随机偏移轻量刷新，隐藏时暂停。按请求序号丢弃过期响应，保留原底栏、滚动位置和二级页动画 |
| `pages/activation/*` | 手输改用可输入字母的文本框。与扫码共用兑换请求，等待确认后播放动画。收到本人已有绑定时显示原展示号。原型随机 `profile.code` 不再用于正式身份 |
| `pages/scan/*`、`pages/story/content.wxml`、`pages/player/controller.js` | 扫码结果按实际解锁列表展示。等舞台发布时不再引导反复扫码，只有缺线索才引导探索。封榜后隐藏计分操作 |
| `utils/catalog.js`、`tools/compile-story.cjs` | 正式构建拆分目录和受限正文。目录及统计不再依赖全量 `frames`。服务端只分发当前批准的章节和素材，开发预览保留本地完整流程 |
| `pages/game/controller.js` | 移除正式环境对 `gameResult` 和客户端生成局号的依赖。当前游戏为演示，服务端验算完成前不计正式分 |
| `pages/profile/*`、`pages/info/*` | 头像上传后再保存资源 ID，社交字段默认仅本人可见。旧本地资料由本人选择是否同步，旧打卡可展示但不抵扣正式点位或导入贡献 |

阅读时本地逐句保存，选择分支、切后台、读完和间隔检查点再合并同步。按 `story-route.js` 校验原帧键、选项、未答分支和终点。相同版本允许回看时当前位置后退，最远进度与完成状态保留。旧剧本版本不写入新断点，跨设备版本冲突取回服务端断点，分支不同时不盲合并。重温使用独立临时状态。

弱网时允许查看缓存和已获准的本章，显示上次同步时间。身份激活、打卡、结算未确认前不显示成功。离线进度按账号、场次和版本隔离。正式环境禁止读取预览开关，禁止将本地模拟数据当作线上成功回执。
