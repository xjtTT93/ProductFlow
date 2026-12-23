# 变更证据契约（format 3，开发版）

由项目在获准范围内记录。项目事实留在原处，只用稳定 ID 关联。不要将本说明或示例原样当作决定。轻量维护可直接使用 route，不强制创建 change。

已有 OpenSpec 变更可在其 evidence/productflow.json 记录以下对象。字段名按下文小写或驼峰，列表允许为空但不得冒充通过。doctor 不检查签署人身份，也不会自行写入决定。

## 顶层

普通目录采用任务起点时，先列全本变更场景、必要来源和预计写入路径 targets（项目相对路径数组，含未来测试产物）；也可从实施决定 files 引用。targets 不授予写权。阶段性回执和 origin 在确认起点后填写，不能用当前结果补造旧起点。

| 字段 | 内容 |
| --- | --- |
| format、origin、head、owned | 3；Git 使用 origin.kind=git 和起点 head（无首次提交为 null，旧记录可省略 origin）；普通目录使用获准保存的 origin（kind=snapshot、digest），省略 head。owned 仅列归本任务的项目相对路径 |
| abilities、paths | 共享能力和路径数组，不适用可空。按 ID 关联，不为每个场景复制原文 |
| assets | 正式或候选资产目录。每项有 id、version、status（formal/candidate）、part、designSource、object、decision |
| designIndex | 安装时没有映射 design 的项目，确认后可为本变更引用独立 Markdown 或 JSON 索引的项目相对路径；不得覆盖既有映射 |
| cases、decisions、results | 场景、决定、验证数组；每条需唯一 id，限字母、数字、连字符、下划线 |

## cases 中的单个场景

- terminals：已有明确交付范围时列唯一的必验终端标识，对应分支 targets、surfaces、批准及实测中的 platform。界面影响未知不能填 none。实现栈和工具条件写在 plan.environment，不拿目录推定范围。

- id、task、revision：场景 ID、tasks.md 复选框后的任务编号、该场景依据版本。权限、范围、依赖或需求变化要更新版本并重新核实受影响决定。previous 可记录上次通过阶段与基线，不替代当前检查。
- impact：behavior 取 none/local/boundary/cross/permissions，ia 取 none/changed，ui 取 none/reuse/local/shared，engineering 取 docs/code，risks 为另行授权的操作名数组，reason 说明分级。组合影响 combination 取 none/priority/permissions/danger。
- impact.architecture、impact.ux 分别取 changed/reuse/none；unknown 或遗漏先补核实。能力边界变化为 changed，补记既有关系用 reuse。交互改变操作、确认或恢复语义时不能称行为不变。architecture、ia、ux、ui 中取 none 的项分别填 impact.reasons 下的同名理由。无新视觉决定但有界面用 reuse。
- 能力适用时填 ability（id、version）与 capability；有交互填 flows 数组，每项含 id、version、required（必要的 步骤ID.分支ID 列表）、decision（交互或明确覆盖交互的产品决定 ID）。未选分支列入 excluded 数组，逐项填 branch、reason。必要集合由人核实，不能从画面倒推。
- 需要产品确认时提供 capability，对应 specs/能力/spec.md。场景标题以 “#### Scenario: 场景ID 描述” 起始。IA 变化还需 ia、roles、entry、returnTo；ia 对应项目 IA 文档的独立标识。
- UI 场景提供 surfaces 数组，每项含 platform、page、state、viewport、ia、parts（所需部件名数组）和 assets。每个资产只引用 id、version。项目设计入口以 “正式 源标识#对象ID@版本” 独立行或有「状态」「正式引用」列的表格行记载正式引用。候选不算正式。同一所需部件存在多项互斥来源时不能任选。共享变化另填 consumers、checkedConsumers，列使用方及已核对项。
- plan 包含 scope、reuse、environment、recovery。decisions 为引用对象：按需给 product、ia、visual（组合决定）、implementation、acceptance 指定决定 ID，risks 用操作名映射到独立决定 ID。
- build 是实现版本；requiredLayers 可追加 controlled、real 等必验层，未授权真实条件不得执行。feedback 可取 none、architecture、behavior、ia、ux、ui、design、implementation 或这些反馈的数组，按最早依赖回退。

## 能力、路径和引用

能力与路径均有 id、version 和 source。ID 用字母数字、下划线或连字符，版本还可含点。source 取已映射的 product、ia、design，或 change:design.md、evidence:相对文件.md（也支持 txt）。来源需含唯一独立的 ID@版本 标记，或在记录中给 sha256（文件原文摘要）代替标记。外部材料引用本地核实记录，不自动联网。不可用占位符 UNKNOWN 等充当真实 ID。

- abilities 每项列 capability（规格能力）、object、owner、dependencies、prohibited（后两者为字符串数组）和 roles 数组。角色项含 role、allow、deny；动作名要一致。相同对象不可指向不同责任模块。
- paths 每项列 ability（能力 ID）、abilityVersion、role、entry、ia（可见路径必填）、start（起点步骤 ID）、steps。不同入口或角色分开走查。步骤列 id、priority（信息主次）和 branches。
- 每个分支列 id、condition、trigger、allow 和 deny 动作列表、feedback、recovery（含焦点和上下文）；next 指向下一步，或用 end 说明终点和返回，二选一。重试循环必须能退出。visible 为 true 时列 targets 数组，每项列 platform、page、state、viewport、parts；false 时给 reason，不要求画面，但仍要行为实测。
- 完整分支引用 ref 写作 路径ID@版本/步骤ID.分支ID。每项 surface 另列 uses 数组，每项含 ref、actions（实际可用动作列表）。可多对多关联；同一分支在一个适配条件下只列一次，核实必需部件和实际动作。

### 仅有恢复歧义时补充

当同名动作可能重试不同对象时，在相关路径分支补 recoveryScope，例如 {"kind":"local","object":"slot","keep":["held"],"clear":["error"],"repeat":"等待期间禁用","stale":"忽略过期响应"}。kind 为 local、context 或 empty，keep 和 clear 不相交，local 必须明确保留项；与 transitions 共用字段标识。按原流程更新受影响路径版本与决定，不改写旧记录。

对应 checks 在原入口、角色和目标条件外加 scope（同 kind）、object；design 检查用 design 指向覆盖该分支的 源#对象@版本，目标声明 theme 时须匹配。另以 interaction 层实测该分支，检查项的 actions 列实际操作，implementation 定位实现，产物为可核实操作记录而非单幅截图。结果仍须匹配构建、前提和实际结果。仅对声明的恢复分支要求此补充，不要求无关分支新增层次。doctor 的 delivery 是对照索引，不能证明图像内容或人的理解。

## decisions 与 results

每个决定记录 id、type、object、version、scenarios（包含的 ID 数组）、exclude（排除 ID 数组）、actor（人工决定为 human）、by、time（日期时间）、source（证据文件）、result（只有 approved 可用）。拒绝或撤回时保留真实结论，名称与版本不能代替明确批准。

| type | object | version |
| --- | --- | --- |
| product、composition | 场景 ID | 场景 revision |
| ux | 路径 ID | 路径版本 |
| ia、implementation、risk | 分别为 IA 标识、任务编号、风险操作名 | 场景 revision |
| visual | 源标识#对象ID | 资产版本；另附 surfaces 数组，逐项声明 platform、page、state、viewport、ia、part、refs（获准的完整分支引用数组）、exclude（排除优先） |
| acceptance | 场景 ID | 本次 build，另填 revision 对应场景版本 |

有有效期的决定填 expiresAt（含时区的日期时间）。新决定替换旧决定时用 supersedes 指向旧 ID，并保留历史。撤回同样需声明受影响场景。

交互决定（ux 或明确包含体验的 product）还需 flows 数组：每项含 path（路径 ID）、version、role、entry、branches 与 exclude（步骤ID.分支ID 数组，排除优先）。同一产品决定可直接复用，无需重复签署；仅视觉批准不能替代。

每个结果记录 id、scenarios、revision、build、test（稳定测试标识）、environment、data（数据类型）、precondition、action、expected、actual、layer、method、outcome、artifact（产物路径）。文档核对 links，工程验证 build，UI 另需 design；controlled 指受控集成，real 指真实业务。只有当前版本所需层的 actual + pass 可作为实测通过，模拟写 simulated，未验写 unverified。失败、偏差与旧版本证据均需保留。

source 和 artifact 相对该变更 evidence/，使用不含空格的英文文件名或子目录和 md、txt、json、png、webp、log 扩展名，禁止越界和链接。记录脱敏结果，不保存敏感原文。重构时保留场景、对象、构建和测试标识，路径只是辅助信息。归档后按 change ID 重新诊断。

体验实测结果还需 checks 数组：每项填 ref、role、entry；可见分支再填 platform、page、state、viewport。每个必验层对齐当前版本与适配条件；不可见分支免 design 层。只记录该次确实测过的项。

上述 source 相对 evidence/ 的约束适用于决定来源，不是能力和路径的 source。旧 format 1、2 保留原诊断，不代表 format 3 就绪。禁止只改版本号、自动迁移、改写历史验收或用低层检查器直接判定新格式。

## 按需补关系，不复制原文

1. **已有结构化事实**：abilities、paths、assets 的任一项可改用 id、version、from、sha256 四个字段引用原定义。from 仅限 docs/product/ 下的 JSON 或 evidence:文件.json；源文件同名数组中只有一条对应 ID 的完整定义，不再写 source、sha256 或二次 from。摘要为该项 JSON.stringify 后的 UTF-8 SHA-256，不是整个文件。先用 doctor --change 查看 preview.origins 的指针和现场摘要，核实事实后再记录；摘要不能证明批准。
2. **复用路径**：保留完整基线，另在 paths 声明差异项 id、version、source、base（id、version）、role、entry、可选 ia 及 edits。每个差异用 branch、reason 定位，按需填 end、recovery、deny（从原允许集合移除）、excludeTargets（精确平台、页面、状态、视口）。同分支只列一次，不能放宽权限或删光适配；新增动作另审基础路径。flows 和画面引用实际差异 ID 和版本。交互决定的 flows 与结果的 checks 还需 base（基础ID@版本）和 binding（预览 paths 中该差异的范围摘要）；变动后不能自动转抄旧批准。
3. **跨模块**：behavior 为 cross 的场景用 handoffs 列 to（参与能力 id、version）、path（适用路径ID@版本）、entry、branch（步骤.分支）、action。动作同时满足主责路径和参与角色权限。由 trace 的 fact:类别:ID@版本 查所有使用场景。
4. **任务**：主实施 task 不重复填。顶层 taskLinks 逐项填 task、scenario、stage（design/implementation/verification）、basis。附加实施填独立 decision，验证填 result；独立准备只填 task、stage 为 independent 和 reason。共享测试逐场景引用。提交对账可附 review.files（file、before、after、cases；Git 用模式:对象ID，普通目录用 baseline 预览的八进制权限:SHA-256，不存在用 null，改名拆两端），路径须在主实施决定 files 和 owned 中，证据文件本身单列在 owned。review.inputs 是记录排除该字段、递归排序对象键后 JSON.stringify 的 SHA-256。Git 下只核对已暂存或已提交的成果，不代为暂存。
5. **隔离原型**：可选 cases[].trial 包含 candidate（id、version）、scope、environment 为 isolated、build、decision 和独立 results。许可决定 type 为 isolation，object 为候选ID@版本，version 为场景 revision，另填 task、scope、environment；仍须明确人工决定。原型产物用 trial.artifact 指向 trial/ 下的本地记录；每个试验结果补 candidate（ID@版本），artifact 位于 trial/ 子目录。实际失败也保留。模拟、未验、试验成果和写入许可不进入正式验收。许可失效即停写；不得外发。

## 按需声明业务转换与联合评审

涉及新写入、派生或责任争议时，先在权威来源解释关系。能力的 fields 列 id、source、mode（owned 指定 writer 为 owner，derived 给 rule，readonly 不声明写入方）。transitions 列 id、action、writer、before、after、result 和 writes（自有字段 ID 列表）。路径分支的 effects 引用 transition（能力ID@版本/转换ID），列 entry、before、after、result、recovery；retry 为 true 时不得重放 saved 或 unknown。多个结果需说明 consistency 或拆开恢复。未声明的语义由人复核，提示不是自动拒绝。

场景 reviews 逐条记录 observation、assumption、option、cost、scope、reason、retest、layers（behavior/architecture/ia/ux/ui/implementation 的数组）和 status（open/accepted/rejected）。open 回最早受影响门禁。接受或拒绝记录不替代独立批准。doctor 的 preview.journey 列动作及待问项，preview.reviews 保留复核范围。

## 最小诊断样例（无任何批准）

已有变更中的维护项示意；纯维护不必创建此记录。此例故意没有授权和测试，不能实施。

```json
{
  "format": 3, "head": null, "owned": [],
  "abilities": [], "paths": [], "assets": [], "decisions": [], "results": [],
  "cases": [{
    "id": "Copy", "task": "1.1", "revision": "r1",
    "impact": {
      "behavior": "none", "architecture": "none", "ia": "none", "ux": "none", "ui": "none",
      "engineering": "docs", "risks": [], "reason": "只修正文档错字",
      "reasons": { "architecture": "能力不变", "ia": "导航不变", "ux": "流程不变", "ui": "无画面变化" }
    },
    "plan": { "scope": "更正错字", "reuse": "沿用原文", "environment": "本地", "recovery": "撤回该处差异" }
  }]
}
```
