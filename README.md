# ProductFlow

ProductFlow 是一套可在不同本地项目中初始化和升级的产品设计与开发套件，不是一个包办全流程的 Skill。**框架管理方法，项目拥有事实。**

目标是让不同会话能够从仓库判断：当前有哪些已确认的需求和设计，下一步该做什么，哪些决定仍需要人来做。

**0.16.1 首版已验收并归档，未发布。** 普通目录和 Git 项目都能接入，初始化不选平台。新安装使用 format 3，不自动改写历史证据。

## 从这里开始

第一次使用从[接入指南](docs/installation.md)开始。已有项目先只读盘点；需要升级时先预览，不用重新初始化。

这是 0.16.1 的公开源码快照，包含框架实现、使用指南、主规格与合成测试。不含私有项目记录、内部变更归档和历史提交。

- [开发规则](AGENTS.md)：本仓库的协作方式。
- [本地接入指南](docs/installation.md)：运行、盘点、授权、诊断和中断恢复。
- [建立项目资产](docs/project-assets.md)：从一句任务开始，核对来源、走查 IA 和体验路径、验证视觉复用和重构边界。
- [执行日常变更](docs/daily-change.md)：按场景确认影响、核实审批、诊断阻塞并复查归档。
- [升级方法包](docs/upgrade.md)：核对版本组合、保留项目定制、处理冲突与恢复。
- [产品定义](docs/product/README.md)：从开发者的第一步看资产归属、审批和恢复。
- [框架手册](docs/product/framework-handbook.md)：设计原意、完整工作方法和实验示例，不是生效规格或授权记录。
- 生效主规格：[项目生命周期](openspec/specs/project-lifecycle/spec.md) · [变更与决策](openspec/specs/product-workflow/spec.md) · [设计覆盖](openspec/specs/design-coverage/spec.md)

## 如何验证本地接入

CLI 使用 Node.js 22+，Git 可选，无需安装 npm 依赖。测试另需支持 stripTypeScriptTypes 的 Node.js、OpenSpec CLI 和 Chrome/Chromium（可用 CHROME_BIN 指定）。测试使用隔离普通目录与合成 Git 夹具；未启用 Codex 或缺浏览器会跳过对应验证，跳过不代表实测通过。

```sh
node productflow.js --help
node --test --test-skip-pattern='合成验收前阻塞' test/*.test.js
# 本地有 Codex 和浏览器时可加入离线发现验证。公开快照不含旧提交，不启用 PF_TEST_HISTORY。
PF_TEST_CODEX=1 node --test --test-reporter=spec --test-skip-pattern='合成验收前阻塞' test/*.test.js
```

下表中的 `productflow` 代表 `node productflow.js`。通过 `--root` 明确指定隔离夹具的项目根，不在真实项目试运行。

| 开发者要做什么 | 入口 | 第一步得到什么 |
| --- | --- | --- |
| 自动判断接入方式 | `productflow init` | 空目录预览，存量先盘点，已安装只比较；不选平台 |
| 只看差异 | 在 init、baseline 或 upgrade 后加 `--read-only` | 不探测写权限，没有应用令牌 |
| 先找本次任务涉及的资料 | `productflow estimate --suggest --change 变更标识` | 只读候选、引用理由和未覆盖项，不改正式范围 |
| 不安装，估算接手成本 | `productflow estimate --include notes.md --target new.js` | 全量、设计与任务的可见范围，未知依赖和核读线索 |
| 仅登记原件与交接 | 在 adopt 选源时加 `--profile core` | 预览精简入口及延后内容；补齐前不能保存起点或签收 |
| 补齐完整方法 | `productflow upgrade --profile full --read-only` | 只比较，不重装、不自动改变来源 |
| 限定任务范围 | `productflow baseline --change 变更标识 --task-scope --read-only` | 核对场景、目标、依赖、容量和未覆盖边界 |
| 普通目录任务起点 | `productflow baseline --change 变更标识` | 预览范围与文件摘要；授权后才保存 |
| 从零开始 | `productflow init --mode bootstrap` | 查看将安装的方法和空白入口，确认后才写入 |
| 接入已有项目 | `productflow init --mode adopt` | 只读盘点已有资产、冲突与缺口，先选可信来源 |
| 检查本地接入 | `productflow doctor` | 查看安装状态、来源、工具缺口和下一步 |
| 继续指定变更 | `productflow doctor --change 变更标识` | 查看场景分级、依赖、证据与待决问题 |
| 升级已安装的方法 | `productflow upgrade` | 比较原版本、现状与目标版本，有冲突则整份停止 |
| 从中断中恢复 | `productflow recover` | 查看哪些改动能恢复，哪些需要人工处理 |

把日常需求直接告诉 Agent，例如「给订单列表增加空状态」。Agent 按工作流核对能力与规格、信息架构（IA）、体验分支和已批准设计，只请求尚缺的决定。CLI 核对结构化记录，不自行解释自然语言或批准业务行为。旧版证据可查，不自动升级为三层已核实。

## 第一版范围

首版覆盖普通目录和 Git 项目，以 Codex、OpenSpec、Pencil 和 Web 为验证场景。设计工具依项目约定和用户选择；不自动更换工具。写入回归只在隔离夹具中进行，不迁移真实项目。

在本仓库根目录，使用已安装的 OpenSpec CLI 核查现行规格及文档引用：

```sh
openspec validate --all --strict
node fixtures/foundation-links.mjs
```
