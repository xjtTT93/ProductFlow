# Pencil MCP 适配说明

仅由拥有 MCP 权限的宿主执行，不是后台服务。先 get_app_state 和 read_skill，核对当前 execute、schema、组件接口与确切文档 URI。只用 MCP 打开和读写设计，不读磁盘源码，不按焦点选文档。断开时先排查连接、文件和授权，不换工具或猜测覆盖。

## 读取与预览

从目标项目根以 Node.js 导入 .productflow/adapters/pencil.mjs。将 get_app_state 中已核对的 URI 数组传给 target(项目相对路径, 对象 ID, URI 数组)。将 inspectNode(ref) 返回的参数交给 MCP execute；解析 Print 返回的对象并调用 snapshot(ref, node)。inspectNode(ref, true) 返回截图请求。截图不是结构证据。

用 observation(base, 已实测能力) 将相对源标识、对象 ID 和 version 映射到通用 observed。版本仅对应该节点序列化快照，不代表整个文档、依赖变量或其他组件。用 GetVariables、Get 的 resolveVariables 和 resolveInstances 对比变量、实例、变体、插槽与局部覆盖；未核实的能力（包括导出）不要填 true。远程源仅保留引用，不能使用本地写入助手。

## 受限写入

1. 仅支持独立候选区的普通文本。宿主必须核验祖先不是共享组件、目标不在正式范围、可写权限、文档单写者和审批依据。无法保证独占则只读；模块不会替宿主获取跨进程锁。
2. previewChange(base, 新文案) 返回原值、目标和摘要。事先在获准的证据位置保存计划与授权引用，核对差异，不能将摘要当授权。
3. 明确授权后，使用 executeEdit(plan, grant, execute) 限制同宿主单文档并发。手动桥接时由宿主确保串行，将 editRequest(plan, grant) 返回的参数交给 execute。grant 含 uri、object、token、zone（candidate）、action（apply）、writable、writer 和已核实的 exclusiveWriter。同一次执行重查快照、限定字段并复读。changed 或 unchanged 后重查对象和画面。conflict 停止，不能无条件重发。
4. 中断或结果未知：先重新确认 URI 与单写者，读对象并用 reconcile(plan, node) 判断 original、applied 或 conflict。仅当确认属于本次修改并单独获准恢复，才传 action 为 restore 的授权给 editRequest(plan, grant, true)。其他版本保留现场。保存整个文档需独立确认没有无关编辑；只关闭本次打开的文档。
