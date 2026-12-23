# 本地接入指南

仅面向已授权的隔离测试目录。需要 Node.js 22+ 和本地 POSIX 文件系统。无需联网、安装依赖或写入全局目录。以下命令从框架仓库运行，示例路径代表**另外准备的普通目录或合成 Git 工作树**，不能用框架仓库本身或真实业务仓库替代。自动演练用 `node --test`。

0.16.1 本地版（Git 可选）默认完整档包含[项目资产方法包](project-assets.md)、[日常变更与验收](daily-change.md)和[升级规则](upgrade.md)。0.1.0 至 0.16.0 项目可先只读诊断，再单独预览升级；init 不覆盖旧包。

## 还没决定是否安装

**知道要改什么，但不知道读哪些文件？** 把目标告诉 Agent。由 Agent 在已授权的本地夹具选一条变更或一个原件锚点：

```sh
node productflow.js estimate --suggest --change reseat --root ./scratch/legacy
node productflow.js estimate --suggest --include src/Seat.ts --root ./scratch/legacy --json
```

第一条沿变更文档、规格、Markdown 链接和反引号路径走查，第二条从源码找静态相对导入及同名测试。也能从已映射设计清单找到源与批准候选。只有一个可见活动变更且盘点完整时可省略标识；正式记录仍需显式 --change 解析。多个变更未选时先缩小问题，不合并全库。优先给已知任务锚点，不要求用户填写所有文件名。

默认摘要最多显示六项。JSON 的 suggestion.candidates 提供角色与引用来路，coverage 是候选下界，gaps 是待核项。该列与 ranges.task 分开；即使猜对也不自动纳入任务快照。先核对共享调用方、非同名测试、动态引用和必要截图，再按现有显式范围及授权保存。无安装、core 和 full 都能建议；建议不授予实施能力。

仅限本地静态线索，不执行源码、加载外链或读取二进制正文。建议扫描上限 80 个候选、4 层、400 次引用尝试、每份文本 128 KiB、文本合计 1 MiB；readBytes 只计成功读取的建议正文，不含安装核验、元数据扫描或独立的结构核读。命中同名文件可能误报，未命中不等于没有依赖。

先运行 `node productflow.js estimate --root ./scratch/legacy --json`。不需要 Git、安装记录或写入授权。以下示例假定有对应的合成资料；换成实际相对路径。引用历史截图时显式纳入，目标只是预计写入位置。

```sh
node productflow.js estimate --root ./scratch/legacy --source design=ui/catalog.json --include notes/session.md --include archive/retry.png --target src/retry.js --json
```

- 对照 ranges.full、design 和 task。设计列按指定入口、源和明确批准引用计算，不自动包含存档和相邻候选；手选时指定的设计也进入任务列。缺入口为未知。重复路径只计一次，absent 是预计新增，未来字节未知。手选只给下界，不替代正式起点。
- 已完整安装时用 `estimate --change 标识` 复用 format 3 范围，目标由记录声明，不再传 --target。额外设计列不改变现有声明。无效依赖看 gaps；Git 项目仍按 Git 对账。
- reviewSources 只给可能用途与出处，结构核读最多每份 256 KiB、合计 1 MiB（reviewBytes 不含盘点、索引和安装核验开销）。按场景复核实际原件。批准线索查 index.clues 或 doctor 的 design.clues，范围和私人消息只标字段；对象命中不证明批准、版本和实测。需要保护的相邻决定原件也要通过 --include 纳入。

## 只登记来源和交接

先运行 `init --read-only` 拿到 review。只在存量项目显式选 core，scope 仅 rules，可复用已有来源或用 --source none，不建空白事实：

```sh
node productflow.js init --root ./scratch/legacy --mode adopt --review REVIEW --scope rules --source product=README.md --profile core --read-only --json
```

先比较 profiles 中的零写入、轻接入和完整档，items 是所选档位实际计划。仅需走查就停在这里。确需持久交接再移除 --read-only，按下文另行预览和授权。core 仅登记映射、清单、入口、交接 Skill 及其规则和流程。保存起点、实施和签收前必须[补齐完整档](upgrade.md)。补齐本身不是授权实施。

诊断先看 reasonCode 与 next：transaction 先预览恢复，unknown 核对可读性，partial / damaged 核对残留或损坏，legacy 核对旧包，absent 先估算，core 先交接，broken-source 修复断链，missing-record / invalid-record 核对场景与记录。ready 仅指安装前置满足。不要把总容量、工具可见性或一项缺记录当作迁移依据。

## 只看差异，不探测写权限

先对合成存量目录运行 `node productflow.js init --root ./scratch/legacy --json`。查看 info.groups、info.assets 的用途、现行/存档线索与相对路径；info.terminals 只是工程目录，不能推定交付承诺。coverage 为当前现场估计，未安装时不含未来产物。incomplete 为真时只是下界。工具“当前不可见”或“检查受限”不代表未安装。缺少框架变更记录不影响先核对既有规格。

核实来源后，把以下 REVIEW 换成同环境的盘点摘要：

```sh
node productflow.js init --root ./scratch/legacy --review REVIEW --scope rules --source product=README.md --read-only --json
```

init、baseline、upgrade 的 `--read-only` 比较不探测写权限、不创建缓存，不与 `--apply` 合用。比较结果没有应用令牌。若正常预览因权限受限被阻止，检查返回的可见差异与 next，不能据此写入。确认需要写入后，在获准环境从盘点和正常预览重新开始；只有可应用的 preview 才能提交该计划 token。恢复仍按独立 recover 流程。JSON 失败时检查退出码和 next。

## 新建：先看清单，再明确写入

```sh
node productflow.js init --root ./scratch/blank
```

不选平台，旧脚本请移除 `--platform` 和它的值并重新预览，不沿用旧摘要。仅空目录（可含 .git）自动预览 bootstrap。有文件先只读盘点，已安装只比较，中断先 recover。显式 `--mode bootstrap` 允许已有普通 AGENTS.md，会保留原文并追加一段托管入口。其他存量业务内容需要改走接管。使用 `--json` 查看新增内容，核对根、版本、现有差异、文件和权限。若同意，在**同一命令**后加 `--apply <预览中的计划摘要>`。摘要不是签名或业务批准。前置条件变化先重新预览。

## 接管：选来源和范围

```sh
node productflow.js init --mode adopt --root ./scratch/legacy
```

先看根目录与排除范围；有 Git 时再核对分支、提交、已有改动、来源候选、规则与工具。清单不是语义审查，请人工核对角色、本地限制、冲突和可信来源。以下仅示范已有产品文档、希望补 IA 入口的无界面夹具；把 REVIEW 换成盘点摘要：

```sh
node productflow.js init --mode adopt --root ./scratch/legacy --review REVIEW --scope rules,ia --source product=notes/context.md
```

- `--review` 绑定盘点结果；上述命令仍是预览，不是写入。确认逐项差异后才在该命令后加 `--apply <计划摘要>`。
- `rules` 包含项目入口、方法包、交接 Skill、映射与清单。按需追加 `product`、`ia`、`design` 以创建缺失的空文档。纯服务不必选择 design，统一方法包不会安装外部设计工具。
- 每个 `--source 类型=相对路径` 引用已有 Markdown，design 也可引用已有 JSON 设计索引，可重复传入不同类型。没有可信来源时显式用 `--source none`。同类资产不能既复用又新建。接入不覆盖 OpenSpec，不迁移配置，不修改设计源。
- 相同选择重复执行无写入。发现漂移、异常标记、不可写目标或不一致映射时停止，不提供强制覆盖。更换接入范围、主规格同步和升级不属于 init。

### 已有设计清单

例如合成移动项目先执行 `node productflow.js init --root ./scratch/demo`。确认候选和本期范围后再预览：

```sh
node productflow.js init --root ./scratch/demo --review REVIEW --scope rules --source product=README.md --source design=design/current/demo/design-manifest.json
```

会话状态表不一定是 IA，宁可暂缺。JSON 索引以这些字段定位对象：清单相对路径 source、非重复 roots[].id、可选 version 和 approvalFile（同目录下的独立 JSON 相对引用）。省略版本以清单文本摘要定位，不证明源文件版本；批准另查具体决定、终端和状态。最多 512 KiB、12 层、2000 个节点。不支持的结构先核对字段，不迁移原文。资产的 designSource 使用项目相对路径。工具离线不假定节点存在于当前源稿。

设计清单还会检查 approval、loadingOverlayApproval、明确引用和同目录 approval.json 的 revisions，仅输出安全字段、缺口与出处。重复文件只解析一次，按终端和状态判断冲突。未知结构、错版、撤回或冲突要回到原件核对，不跟随外链。清单未给版本时的摘要不能证明编辑源版本。候选线索不产生正式决定。不能把历史截图、加载态批准或一端的实测转用到另一状态或终端。

### 文件盘点的边界

只选明确的独立项目根，不能指定其他仓库的子目录。普通目录不调用 Git；缺 Git 程序时不要求安装。Git 能用时保留分支、HEAD 和索引检查，损坏元数据不当成空目录。名称盘点最多 5 万项、40 层，见 info.scan 的排除及未完成标记；依赖、构建、链接、嵌套仓库和常见凭据路径不作为自动候选。排除不解除同名目标冲突。目录盘点不是凭据检测器，不要把家目录、混合敏感资料或未经授权的目录作为项目根。

## 诊断与恢复

```sh
node productflow.js doctor --root ./scratch/legacy
node productflow.js recover --root ./scratch/legacy
```

平时只运行 doctor。它核对方法包和引用，分列安装、建档、基线和实施状态；不会根据文件存在自动批准。工具可见仅表示在 PATH 中可发现，未运行工具、验证宿主加载或连接设计源。OpenSpec 缺失时另行准备并复查。

只在写入中断时使用 recover。先确认原进程已停止，核对恢复项，再在同一命令后加 `--apply <恢复摘要>`。只恢复本次可确认归属的变化，其他编辑保留。遇到冲突，请先人工核对并另存自己的修改，处理冲突后重新预览。不要提交或分享 `.productflow-txn/`：它可能包含原有私有规则。记录损坏、来源不明或恢复本身中断时停止自动操作，保留现场人工核对。

工具不暂存、不提交。仅支持本地可信工作树；依靠项目内互斥和写前复核协调协作进程，不提供对恶意并发目录替换、网络文件系统或断电的事务保证。仅处理小型 UTF-8 文档（入口上限 1 MiB，单个来源 2 MiB），拒绝链接和路径别名。运行失败会返回非零退出码；doctor 报告的待确认项不是授权。
