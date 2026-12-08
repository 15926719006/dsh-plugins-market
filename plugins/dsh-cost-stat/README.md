# 任务花费（@local/cost-stat）

在会话里直接看到「这条任务花了多少钱」：输入框下方的统计栏显示当前会话的模型调用花费估算，每条助手回复的底部操作行显示本轮花费，单位人民币（¥）。

计费规则与「上下文」（dsh-context）插件完全对齐：同一份 models.dev 价目、同一套高峰判定、同一种人民币折算，两个插件对同一条会话给出的金额一致。

## 效果图

![任务花费效果图](docs/preview.png)

*图：助手回复底部显示本轮花费 ¥0.11，输入框下方统计栏显示当前会话累计 ¥0.85。*

## 两个显示位置

| 位置 | 内容 |
| --- | --- |
| 输入框下方统计栏（token 统计之后） | 当前会话累计花费；鼠标悬停展开分项明细 |
| 每条助手回复的底部操作行 | 本轮（Turn）花费，与复制、点赞等按钮同一行 |

悬停明细里可以看到：总花费、输入（未命中缓存）、输入（命中缓存）、缓存写入、输出各自的 token 数与花费，高峰 / 标准价两段的费用拆分，以及本次会话用到的 provider · model 与其挂牌单价。

## 计价方式

与「上下文」插件同一套规则：

- **价目来自 models.dev**，按每条请求实际使用的 provider 与 model 取价（USD / 百万 token），不假设「都是 DeepSeek Flash」。
- **只有 DeepSeek 官方区分高峰**：北京时间（UTC+8，无夏令时）工作日 **09:00–12:00、14:00–18:00** 为高峰，按挂牌价的 **2 倍**计费；其余时段与周末按挂牌价。
  - 经网关调用 DeepSeek 模型（例如 `opencode-go`、`llm-router`）按该网关的挂牌价计费，**不会**被当成 DeepSeek 官方翻倍。
  - 法定节假日**不**特殊处理（与「上下文」插件一致）；models.dev 上 DeepSeek 的挂牌价本身是谷时价。
- **人民币按 1 元 = 0.15 美元折算**，与「上下文」插件的 CNY 显示一致。
- 缓存写入取价目里的 `cache_write`，价目没有该字段时按未命中输入价；缓存命中按 `cache_read`。
- 按**每条计费请求自身的用量与时间戳**逐条计价，会话跨高峰 / 空闲分界时数字依然准确。

金额显示与「上下文」插件一致：≥¥1 保留两位小数，<¥1 保留两位有效数字（如 `¥0.85`、`¥0.11`）。

## 价目来源与降级

按顺序取第一个可用的价目表：

1. `$DSH_HOME/storages/dsh-context/price-book.v1.json` —— 「上下文」插件的 models.dev 缓存。读它就能保证两个插件同源同值。
2. `$DSH_HOME/storages/cost-stat/price-book.v1.json` —— 本插件自己的缓存（从 models.dev 下载后写入，默认一天后才会尝试更新）。
3. 内置的 DeepSeek 价目（Flash / V4 Pro），保证没有网络、没有缓存时 DeepSeek 官方模型仍能计算；此时悬停里会注明「内置 DeepSeek 价目」。

价目里找不到、或存在多个互相冲突的候选价目时，该模型**不计费**，悬停明细里以「未定价」列出，而不是拍一个价格。

## 数据来源

Host 侧的 `index.js` 注册 `costUsage` 会话投影：把会话日志里每条 `assistant/message` 的 usage 与当时的 provider / model 记录到分桶里，组装视图时再按当前价目计价；同时维护按 Turn、按消息的累计值，供回复底部显示本轮花费。

客户端不再用宿主自带的 `tokenUsage` 做近似折算：那条路径只有总 token、没有模型与时段信息，按它折算会和「上下文」插件对不上。投影不可用时（Host 侧插件未加载）只是不显示数字。

## 安装

在「插件 → 发现」里添加索引源 `https://15926719006.github.io/dsh-plugins-market/index.json`，搜索「任务花费」点安装即可；也可以直接用 Git 源安装：

```sh
dsh plugin --profile desktop add "git+https://github.com/15926719006/dsh-plugins-market.git#main&path:/plugins/dsh-cost-stat"
```

安装后刷新页面。本地开发时可以把目录 link 安装（`dsh plugin --profile desktop add /path/to/dsh-cost-stat`），改代码后刷新页面即可生效。

## 配置与维护

没有配置项，也没有界面设置。价目自动跟随「上下文」插件的 models.dev 缓存；没装那个插件时，本插件会在后台从 models.dev 拉一份并缓存到自己的 storage 目录。

跨年后不需要补节假日表：高峰判定只看星期与钟点。

## 测试

```sh
node --test test/pricing.test.mjs
```

覆盖：价目解析（直接命中 / provider 别名 / canonical 回退）、DeepSeek 专属 2 倍高峰、网关不打折、周末与节假日判定、人民币折算、投影逐条计价与 Turn 汇总。

## 实现

- `index.js`（Host）：`inject: ['sessionProjections']`，注册 `costUsage` 投影（stateVersion 3），`wire.view` 输出纯 JSON 快照；插件卸载时投影随之撤销。
- `pricing.js`（Host）：models.dev 价目读取与解析、provider 别名、高峰判定、分桶计价。解析链与「上下文」插件保持一致（直接命中 → provider 别名 → org 分支 → canonical 厂商 → 家族 → 全目录同名）。
- `client.js`（浏览器）：用 `useProjection('costUsage')` 读数据；向 `conversation.composer.dock`（id `cost`，order 2）和 `conversation.chat.assistant-actions`（id `turn-cost`）两个槽位注册组件；界面文案以中英文字典内置在文件里。
- `locale/zh.json`、`locale/en.json`：插件列表里的标题与描述。
- 无额外运行时依赖，React 等直接取宿主提供的模块。

## 目录

```
dsh-cost-stat/
├── package.json          # dsh.bundle patch + dsh.client（web）
├── cordis.patch.yml      # 插入 cost-stat 一行 Host 插件
├── index.js              # Host：costUsage 会话投影（分桶 + 逐条计价）
├── pricing.js            # Host：models.dev 价目解析与计费规则
├── client.js             # Client：输入框统计栏 + 回复底部花费
├── test/pricing.test.mjs # 计价规则与投影测试
├── locale/zh.json        # 插件列表标题/描述
├── locale/en.json
├── icon.svg              # 收据图标
└── docs/preview.png      # 效果图
```
