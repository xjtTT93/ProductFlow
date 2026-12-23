# ProductFlow

ProductFlow 是一套在本地项目中使用的 AI 协作开发工具。它把产品需求、交互流程、界面设计和验收依据放在同一条任务线上，让你和 Codex 换个会话也能接着做。

比如你说「给订单列表加个筛选」，写代码之前有三个问题值得先弄清楚：

- **产品规则**：客服能筛选全部订单，还是只能看自己负责的订单？
- **交互体验**：筛选没有结果时怎么清除条件？从详情返回时还保留筛选吗？
- **界面设计**：现有列表和空状态能不能复用？哪些状态还缺设计？

ProductFlow 让 Codex 先查项目里已有的依据，只把缺口和冲突交给你决定。开发后，再对照同一组场景核查实现和测试结果。**命令行负责接入和检查，Codex 按项目规则协助设计与开发，最终决定由人做。**

[安装](#安装) · [新项目](#新项目) · [存量项目](#存量项目) · [日常使用](#日常使用)

## 安装

需要 **Node.js 22 或更高版本**。当前版本 0.16.1 从源码直接运行，不需要 `npm install`，也不需要全局安装 Skill。

下面以 macOS / Linux 终端为例。在存放各个项目的**父目录**执行，后续示例沿用同一个终端：

```sh
node --version
git clone https://github.com/xjtTT93/ProductFlow.git
PF="$PWD/ProductFlow/productflow.js"
node "$PF" --help
```

看到 `init`、`doctor` 等命令就说明 CLI 可以运行了。**这一步只下载工具，还没有修改你的业务项目。** 换终端后重新设置 `PF`，让它指向 `productflow.js` 的绝对路径。

- 没有 Git 也可以[下载 ZIP](https://github.com/xjtTT93/ProductFlow/archive/refs/heads/main.zip)，解压后按实际目录设置 `PF`。目标项目不要求使用 Git。
- 要在 Codex 中使用项目级 Skill，请自行准备 Codex。需要管理规格变更时再准备 OpenSpec CLI。设计工具沿用项目约定，初始化不要求选择平台，也不会安装这些外部工具。

接下来按项目情况选一条路径。**`--root` 指向你要开发的项目，不是 ProductFlow 源码目录。**

## 新项目

适合从空目录开始。以下示例创建一个与 ProductFlow 并列的订单应用目录。

**1. 预览要创建的文件。**

```sh
mkdir orders-app
node "$PF" init --root ./orders-app --mode bootstrap
```

查看文件清单。确认目标目录和内容无误后，复制输出末尾 `--apply` 后面的**计划摘要**，替换下一条命令中的 `PLAN`。

**2. 确认写入，再检查接入状态。**

```sh
node "$PF" init --root ./orders-app --mode bootstrap --apply PLAN
node "$PF" doctor --root ./orders-app
```

你会在项目里看到：

| 位置 | 用途 |
| --- | --- |
| `AGENTS.md` | 告诉 Codex 进入项目后先读什么、如何继续任务 |
| `.agents/skills/`、`.productflow/` | 项目级 Skill、规则、工作流、模板和检查器 |
| `docs/product/README.md`、`docs/product/ia.md` | 记录产品目标、功能归属、页面和入口 |
| `design/README.md` | 指向实际设计源、版本和适用范围 |

初始化只建立骨架，不生成业务代码，也不代表需求或设计已经获批。`doctor` 提示产品资料待补充时，下一步是明确需求，而不是重新安装。

**3. 用 Codex 打开 `orders-app`，开始第一条任务。**

> 我要做一个给客服用的订单查询工具。先帮我梳理第一版的用户、权限、页面入口和查询流程，包含查不到订单的情况。列出需要我决定的问题，先不写代码。

## 存量项目

适合已有代码、文档或设计稿的项目。**先只读盘点，不必搬迁资料或重建目录。** 把下面的 `./existing-app` 换成你的项目路径。

**1. 只读查看已有资料。**

```sh
node "$PF" init --root ./existing-app --mode adopt --read-only
```

检查找到的文档、已有规则和冲突。文件被找到不代表它是最新或已批准的。只想了解项目现状，可以停在这一步。

**2. 指定可信来源，预览接入计划。**

假设你已确认项目根目录的 `README.md` 就是产品说明。把上一步输出的**盘点摘要**填入 `REVIEW`：

```sh
node "$PF" init --root ./existing-app --mode adopt \
  --review REVIEW --scope rules --source product=README.md
```

- `--scope rules` 安装项目入口和方法包，不额外创建产品、页面或设计文档。
- `--source` 引用原件，路径相对于目标项目根目录。如果产品说明在 `docs/product.md`，改用 `--source product=docs/product.md`；没有可信来源时用 `--source none`。
- 只想登记资料、方便交接，可在预览和写入时都加 `--profile core`。[轻量接入与补齐](docs/installation.md)说明了与默认完整档的区别。

**3. 核对新增、复用和冲突项，确认后写入。**

沿用第二步的所有参数，在末尾加上 `--apply` 和第二步输出的**计划摘要**。下面仍以复用根目录的 `README.md` 为例：

```sh
node "$PF" init --root ./existing-app --mode adopt \
  --review REVIEW --scope rules --source product=README.md --apply PLAN
node "$PF" doctor --root ./existing-app
```

`REVIEW` 对应第一次盘点，`PLAN` 对应选好来源后的写入计划，不能混用。若文件发生变化或摘要过期，重新盘点和预览，不要强行覆盖。

**4. 在 Codex 中打开原项目，先核对一条真实需求。**

> 给订单列表增加状态筛选。先只读检查现有权限、列表实现和设计稿，告诉我可以复用什么、哪些地方不一致，以及最小改动范围。先不要修改文件。

## 日常使用

接入后，直接在目标项目里向 Codex 描述任务，不必每次运行 `init` 或手动串联 Skill。换会话时，可以先问：「上次哪些决定已经确认？还有哪些场景没有验证？下一步能做什么？」

以下以 `orders-app` 为例，按需使用：

| 我想做什么 | 命令 |
| --- | --- |
| 查看接入状态、缺口和下一步 | `node "$PF" doctor --root ./orders-app` |
| 检查指定变更的进度和证据（替换变更 ID） | `node "$PF" doctor --root ./orders-app --change add-order-filter` |
| 只读比较已安装版本和当前源码 | `node "$PF" upgrade --root ./orders-app --read-only` |
| 写入中断后预览恢复方案 | `node "$PF" recover --root ./orders-app` |

## 进一步阅读

- [接入指南](docs/installation.md)：只读诊断、选源、范围估算和常见问题
- [项目资产](docs/project-assets.md)：产品架构、页面入口、UX 和设计稿如何协同
- [日常变更与验收](docs/daily-change.md)：从需求到实现对账、验收与交接
- [升级指南](docs/upgrade.md)：保留项目定制、处理冲突与恢复
- [框架手册](docs/product/framework-handbook.md) · [产品定义](docs/product/README.md) · [主规格](openspec/specs)

<details>
<summary>开发 ProductFlow 本身：验证源码</summary>

在 ProductFlow 源码目录运行。测试使用隔离夹具，需要支持 `stripTypeScriptTypes` 的 Node.js、Git、OpenSpec CLI 和 Chrome/Chromium。已安装 Codex 时可设置 `PF_TEST_CODEX=1` 验证离线 Skill 发现。公开快照不包含内部验收归档及原始提交历史。

```sh
node --test --test-skip-pattern='合成验收前阻塞' test/*.test.js
openspec validate --all --strict
node fixtures/foundation-links.mjs
```

</details>
