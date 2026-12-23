import { createHash } from 'node:crypto'
import { check, cost, digest, inspect, relative, scanFiles, snapshot, limits } from './workspace.js'
import { resolveTask } from './task-scope.js'
import { doctor, journal, plannedWrite, verify } from './plan.js'
import { version } from './assets.js'

const prefix = '.productflow/baselines/'
const idPattern = /^[a-zA-Z0-9][\w-]*$/
function capture(id, task) {
  let sizes, excluded
  if (task) sizes = task.sizes
  else {
    const scan = scanFiles()
    check(!scan.incomplete, '文件盘点不完整，先缩小项目范围')
    excluded = scan.excluded
    sizes = scan.sizes
    for (const file of sizes.keys()) {
      if (file.startsWith(prefix) || file === 'openspec/changes/' + id + '/evidence/productflow.json') sizes.delete(file)
    }
  }
  const coverage = cost(sizes)
  check(!coverage.overBudget, '快照超限：' + coverage.count + ' 文件、' + coverage.bytes +
    ' 字节；单文件 16 MiB、总量 128 MiB、10000 项。核对范围：' +
    (coverage.oversized.join('、') || coverage.largest.map(g=>g.path).join('、')))
  const rows = []
  for (const [file,size] of sizes) {
    const data = snapshot(file, { binary: true, limit:limits.file })
    if (task?.absent.includes(file)) {
      check(!data,'快照期间目标已出现：'+file)
      rows.push([file,null])
      continue
    }
    check(data?.bytes.length === size, '快照期间文件变化：' + file)
    rows.push([file, data.mode.toString(8) + ':' + createHash('sha256').update(data.bytes).digest('hex')])
  }
  if (task) return {format:2, kind:'snapshot', id, scope:task.scope, rows}
  return { format: 1, kind: 'snapshot', id, excluded, rows }
}

export function validateBaselineFile(file, text) {
  const data = JSON.parse(text)
  check(idPattern.test(data?.id) && typeof data.id === 'string' && data.kind === 'snapshot' &&
    (data.format === 1 || data.format === 2 && data.scope?.policy === 'task-v1' && Array.isArray(data.scope.include)) &&
    Array.isArray(data.rows) && file === prefix + data.id + '/' + digest(data) + '.json', '任务快照路径、类型或摘要不符')
  return data
}

export function verifyCapture(file) {
  const base = validateBaselineFile(file, snapshot(file).text)
  const task = base.format === 2 ? resolveTask(base.id,verify(),base.scope.include,base.scope) : null
  const current = capture(base.id,task)
  if (!task) current.excluded = current.excluded.filter(name => name !== journal)
  check(digest(current) === digest(base), '写入期间任务范围变化，请重审起点')
}

export function baselinePlan(id, {taskScope,include,readOnly} = {}) {
  check(typeof id === 'string' && idPattern.test(id) && id !== 'archive', '请用 --change 指定活跃变更')
  const state = doctor(id)
  if (state.reasonCode !== 'ready') return {...state,action:'blocked'}
  const {project,info} = state
  check(info.kind === 'snapshot', 'Git 可用，请保留 Git 起点和索引复核')
  check(inspect('openspec/changes/' + id)?.isDirectory(), '找不到活跃变更')
  const task = taskScope ? resolveTask(id,project,include) : null
  const coverage = task?.coverage ?? info.coverage
  if (coverage.overBudget || coverage.incomplete) {
    const problem = coverage.incomplete ? '盘点不完整' :
      '快照超限：单文件 16 MiB、总量 128 MiB、10000 项；' +
      (coverage.oversized.join('、') || coverage.largest.map(g=>g.path).join('、'))
    return { info, project, version, coverage, scope: task?.scope, action:readOnly ? 'diagnostic' : 'blocked',
      next:problem+'。先核对范围和必需依据，不保存不完整起点' }
  }
  const data = capture(id,task)
  const origin = { kind: 'snapshot', digest: digest(data) }
  const file = prefix + id + '/' + origin.digest + '.json'
  const text = JSON.stringify(data) + '\n'
  check(Buffer.byteLength(text) <= 2097152, '任务快照清单超过 2 MiB')
  const result = { info, version, project, origin, file, count: data.rows.length,
    scope:data.scope, coverage,
    boundary:task ? '只核对成员；范围外内容及未声明的动态依赖未验' : '整目录（见排除项）',
    next: '仅在确认起点后引用 origin；新起点不继承旧批准' }
  const old = snapshot(file)
  if (old) {
    check(old.text === text, '既有任务快照冲突，禁止覆盖')
    return { ...result, action: 'unchanged' }
  }
  const changes = [plannedWrite(file, text, null, readOnly)]
  const token = readOnly ? undefined : digest({ info, version, changes })
  return { ...result, action: 'preview', baseline: true, changes, refs: {}, token,
    items: [{file, action:'新增任务快照', rows:data.rows}],
    permission:'仅新建所列摘要清单及必要父目录、事务文件', recovery:'失败逆序恢复，中断后 recover' }
}

export function compareSnapshot(record, folder, file, users, report, inputs, info) {
  const id = folder.split('/').at(-1)
  if (info.kind !== 'snapshot') report.issues.push('Git 已出现，请核对文件差异后另行确认起点')
  check(record.format === 3 && record.head === undefined && /^[a-f0-9]{64}$/.test(record.origin.digest),
    '快照证据需 format 3 和明确摘要，不得混用 head')
  const path = prefix + id + '/' + record.origin.digest + '.json'
  const old = snapshot(path)
  check(old, '缺少原任务快照，不可用当前结果倒推')
  const base = validateBaselineFile(path, old.text)
  const task = base.format === 2 ? resolveTask(id,verify(),base.scope.include,base.scope) : null
  const current = capture(id,task)
  if (task) {
    report.scope = task.scope
    report.coverage = task.coverage
    report.boundary = '仅任务范围；外部未验'
    for (const member of task.scope.members) users.set(member.file,new Set(member.cases))
  } else check(digest(base.excluded) === digest(current.excluded), '排除范围变化，需核对受影响文件')
  const start = new Map(base.rows), now = new Map(current.rows)
  const owned = new Set(record.owned.map(relative))
  const rows = new Map()
  if (record.review) {
    check(owned.has(file) && record.review.inputs === inputs(record), '证据归属或输入摘要变化')
    for (const item of record.review.files) {
      const name = relative(item.file)
      const member = task?.scope.members.find(m=>m.file===name)
      check(name !== file && owned.has(name) && !rows.has(name) && (!task || member?.roles.includes('预计目标')) &&
        (start.get(name) ?? null) === item.before && item.before !== item.after &&
        Array.isArray(item.cases) && item.cases.length, '成果起点或归属异常：' + name)
      for (const key of item.cases) {
        check(!task || member.cases.includes(key),'成果超出任务场景：'+name)
        const row = record.cases.find(c => c.id === key)
        const decision = record.decisions.find(d => d.id === row?.decisions?.implementation)
        check(row && Array.isArray(decision?.files) && decision.files.includes(name), '成果超出实施决定：' + name)
      }
      rows.set(name, item)
    }
  }
  report.origin = record.origin
  report.differences = []
  for (const name of new Set([...start.keys(), ...now.keys(), ...users.keys(), ...rows.keys()])) {
    const before = start.get(name) ?? null, after = now.get(name) ?? null
    const item = rows.get(name)
    if (item && item.after === after) {
      report.reviewed.push({ ...item, status: '文件已核对' })
      continue
    }
    if (!item && before === after && (task || !users.has(name) || after !== null)) continue
    if (!item && !before && !users.has(name) && !owned.has(name) && /^notes\/[\w-]+\.md$/.test(name) &&
      !/^notes\/(AGENTS|README|SKILL|CLAUDE)\.md$/i.test(name)) {
      report.notes.push(name)
      continue
    }
    const impacted = new Set([...(users.get(name) ?? []), ...(item?.cases ?? [])])
    report.differences.push({file:name,before,after})
    const reason = '快照差异或缺少依赖：' + name
    if (!impacted.size) report.issues.push(reason)
    for (const key of impacted) (report.affected[key] ??= []).push(reason)
  }
}
