# 套餐额度（@local/dsh-plan-quota）

把 **OpenCode Go** 和 **Kimi** 订阅额度收进**同一个入口**：左下角账号信息（头像 + 昵称）右侧一个小徽章，点开是一张与 DSH 原生浮层同风格的不透明面板，**最顶上用 Tab 切换不同套餐**。切到哪个套餐，徽章就显示哪个套餐的 5 小时剩余百分比，并记住你上次选的 Tab。

## 效果图

![Kimi 额度与左下角徽章](docs/preview.png)

*图：浅色主题下，徽章显示在左下角账号昵称（NnNeMo）右侧同一行；点开默认停在 Kimi Tab，列出滚动（5 小时）、每周、月度共享额度（附 Code / 其他功能占比拆分）与加油包余额；月度共享偏紧时剩余百分比、进度条与徽章圆环呈琥珀色提醒，脚注写明真实刷新间隔。*

![切换到 OpenCode Go 套餐](docs/preview-go.png)

*图：切到 OpenCode Go Tab 后，徽章同步显示 Go 的 5 小时剩余（图中 5 小时剩 100%，圆环因每月只剩 7% 而标红），面板列出滚动（5 小时）、每周、每月三个窗口的剩余、已用百分比与重置时间。*

![深色主题下的套餐额度](docs/preview-dark.png)

*图：深色主题下的 Kimi Tab（`--dsw-alias-bg-layer-2` 实色底），文字、分隔线与状态色全部取自 DSH 主题 token，底部徽章与账号昵称保持在同一行。*

## 为什么放在账号信息右侧

本插件只注册到官方 `sidebar.footer.action` 列表槽位（id `plan-quota`），**不占用也不替换** `settings.launcher` / `settings.trigger`（那两个 `single` 槽位顶掉后会让头像和账号菜单消失）。

- **宽屏侧栏**：徽章与自身锚点都以 `position: fixed` **脱离 `sidebar.footer.action` 的文档流**（锚点宽 0、高 0，完全不占流内 flex 空间，因此不会推高容器或推走同槽位的其他插件）。定位时从锚点向上跳过 `display: contents` 零宽包装层，找到第一个有宽度的槽位容器（`.footerActions`）矩形，用容器的 `bottom`（即账号区上缘，恒与账号行位置对应）和 `right` 计算徽章位置：`top = 容器 bottom + 14`（徽章高 24px，中心对齐 `NnNeMo` 所在行的中心），`right` 让徽章右缘落在侧栏内容右缘内侧 10px；`max-width: 128px` 文字省略。不读其他插件 DOM、不写宿主 CSS。
- **轨道模式（侧栏收起，`wide === false`）**：自动回退为 `sidebar.footer.action` 原生流内 24×24 圆环，不做悬浮覆盖。
- **已知边界（选型时已确认）**：宿主的账号 `<button>` 本身铺满整行（约 260px 宽，文字靠左），因此徽章覆盖的右侧那一小块区域点击会打开额度弹层而不是账号菜单；点头像与昵称所在的左侧区域仍正常打开账号菜单。桌面版「有更新」提示按钮偶尔也出现在该行右侧，极端情况下可能与徽章右侧相碰。

## 数据从哪来

```
浏览器（徽章 / Tab 弹层）
   │  GET /plugins/plan-quota/go     或     GET /plugins/plan-quota/kimi
   ▼  （同源、只读 GET/HEAD，只返回白名单字段）
Host 插件（index.js）
   ├─ ctx.credentials.resolve("OPENCODE_GO_API_KEY")
   │     → GET https://opencode.ai/zen/go/v1/usage
   └─ ctx.credentials.resolve("KIMI_API_KEY")
         → GET https://api.kimi.com/coding/v1/usages
```

- 两把 API key 只在 Host 进程内解析，**不会下发浏览器**；浏览器不会直接请求 `api.kimi.com` 或 `opencode.ai`。
- 下发字段严格白名单：窗口的 `usedPercent` / `remainingPercent` / `resetsAt`、Kimi 月度的 Code/其他占比、加油包的 `active` / `balanceCents` / `totalCents` / `currency`。**不下发** `userId`、钱包 ID、订阅 ID，也不把上游错误正文写进日志或响应（上游失败只记 HTTP 状态码）。
- 每个套餐独立缓存成功的结果 30 秒，冷缓存并发合并为一次上游调用；失败不缓存，下次点击/刷新立即重试；请求超时 12 秒。
- 仅接受 `GET` / `HEAD`（其他方法 405）。

### Kimi 字段口径（对照官方 `kimi-code` 源码核对）

| 上游字段 | 本插件展示 | 说明 |
| --- | --- | --- |
| `usages.limit_5h` | 滚动（5 小时） | `used_ratio`（0–1）换算为已用百分比，徽章数字默认预览它；缺失时退回 `limits[]` 中 300 分钟窗口 |
| `usages.limit_7d` | 每周（接口下发才显示） | 老套餐保留周限额，新套餐可能没有；若 `reset_time` 已过期超过 60 秒（新套餐偶发残留冻结的旧周窗口），自动不展示。缺失时退回顶层 `usage` 计数对象 |
| `usages.limit_month_total` | 月度共享额度 | 会员各功能共享的月度额度池（网页/Agent/深度研究/Kimi Code 等共用），**它用尽可能直接限流** |
| `usages.limit_month_code` | 月度行里的占比拆分 | **它是月度共享池里被 Code 用掉的比例，不是独立的 Code 月度上限**。副文案显示 `Code 占 X% · 其他功能 Y%`；上游没下发该字段时不显示拆分，不编造 `0%`。仅当 `monthTotal` 缺席时才退回单独展示 `每月（Code）` |
| `booster_wallet` | 加油包余额与状态 | `active` 取 `status === "STATUS_ACTIVE"`；金额按官方固定点换算 `amount / 1_000_000` 得「分」（例如 `amountLeft = 4421009900` → 4421 分 = ¥44.21），`amountLeft` 异常时退回 `combinedMoneyLeft.priceInCents` |

### OpenCode Go 字段

沿用 OpenCode Go 订阅接口的 `usage.rolling` / `usage.weekly` / `usage.monthly`（上游 `percent` 为已用百分比），面板显示剩余、已用百分比与重置时间；不做美元金额换算。

## 显示与刷新规则

| 项目 | 规则 |
| --- | --- |
| 顶部 Tab | `OpenCode Go` ｜ `Kimi`，`role="tablist"`，支持鼠标点击与 `←` / `→` 方向键切换；`localStorage` 记住上次选择（首次默认 `Kimi`），读写异常时安全回退 `Kimi` |
| 徽章文字 | 当前 Tab 套餐的滚动（5 小时）剩余百分比（如 `Kimi 99%` / `Go 100%`），四舍五入整数；无数据时只显示 `Kimi` / `Go` |
| 徽章圆环颜色 | 取当前套餐所有已下发窗口中**剩余最少**的那个档位：≥30% 品牌色，10–29% 琥珀 warn，<10% 红色 error。因此 Kimi 5h 还剩很多但月度共享不足 30% 时，圆环会呈琥珀色提醒 |
| 徽章悬停提示（与 `aria-label` 同步） | 列清各窗口剩余与 5 小时刷新时间；圆环非品牌色时附「圆环按最紧窗口标色」解释口径，例如 `Kimi · 5 小时剩 68% · 每周剩 89% · 月度共享剩 15% · 圆环按最紧窗口标色 · 17:17 刷新`；刷新失败时追加更新时间与失败提示 |
| 面板行 | 只渲染上游实际下发的窗口；剩余百分比 + 2px 进度条 + 已用百分比 + 重置时间（当天 `HH:mm`、跨天 `MM/DD HH:mm`、已到点显示「即将刷新」） |
| 刷新 | 两个源各自独立状态，一个失败不影响另一个 Tab；面板关闭时每 5 分钟拉一次，打开后每 60 秒拉一次（脚注如实标注「打开 60 秒 · 关闭 5 分钟刷新」）；`↻` 手动刷新当前 Tab；失败时保留上次成功数字并在脚注写「刷新失败，显示上次结果」 |
| 交互 | 点徽章开合，`Esc` 或点面板与徽章以外区域关闭；主题颜色全部取自 `--dsw-alias-*` token，实色底不透明 |

## 安装

在「插件 → 发现」里添加索引源 `https://15926719006.github.io/dsh-plugins-market/index.json`，搜索「套餐额度」点安装；也可以用 Git 源安装：

```sh
dsh plugin --profile desktop add "git+https://github.com/15926719006/dsh-plugins-market.git#main&path:/plugins/dsh-plan-quota"
```

安装后刷新页面，左下角账号信息右侧出现额度徽章。

### 与旧「OpenCode Go 额度」插件的关系

本插件已经内置 OpenCode Go Tab。如果本机同时启用旧的 `@local/dsh-opencode-quota`，账号行上方还会留着旧插件的 `Go NN% · HH:mm 刷新` 徽章——两者位置互不推挤：旧徽章留在它自己的上方槽位行，本插件徽章仍在账号昵称右侧同一行。

- 建议：在「插件 → 已安装」里把旧的 **OpenCode Go 额度** 设为**禁用**（不用卸载；以后想恢复，重新启用它即可，本插件的 Go Tab 与它互不影响）。
- 禁用本插件（套餐额度）后，新的右下侧徽章消失；重新启用即可恢复。

## 配置

没有自定义配置项。凭据引用固定为 `OPENCODE_GO_API_KEY` 与 `KIMI_API_KEY`（`~/.dsh/.credentials.yaml` 的 `refs` 中配置），上游地址固定为官方接口。要求 DSH `^0.3.0-rc.4`（P1 位置依赖 DSH 0.3 的页脚布局）。

## 目录

```
dsh-plan-quota/
├── package.json        # bundle patch + dsh.client（web）+ engines.dsh
├── cordis.patch.yml    # 插入 plan-quota Host 行
├── index.js            # Host：凭证解析 + 白名单投影 + 两条只读路由
├── client.js           # Client：顶部 Tab 弹层 + 账号行右侧徽章
├── locale/zh.json      # 插件列表标题/描述（中文）
├── locale/en.json      # 英文标题/描述
├── icon.svg            # 原创双段额度环图标
├── test/plugin.test.mjs
└── docs/               # 真实运行效果图（preview.png / preview-go.png / preview-dark.png）
```

`icon.svg` 为本插件原创（双同心额度环，透明中心，无底色方块），MIT，可随包分发。

## 已知边界

- `GET /plugins/plan-quota/go` 与 `/kimi` 继承 webServer 的绑定地址（默认 `127.0.0.1`），接口只返回百分比、重置时间与加油包金额，不含 key 或账号 ID。
- 仅适用于带 Web 服务的 profile；Host 行 `inject` 依赖 `webServer` 与 `credentials`。
- `/coding/v1/usages` 与 `/zen/go/v1/usage` 均为各平台面向订阅用量的只读接口，若上游调整字段结构，插件会走兜底或显示读取失败（不会用假数字顶替），需跟进适配。
