import { decisionIssue, filled } from '../kit/checks/change.mjs'
import { check } from './workspace.js'

const valid = gate => ['通过', '不适用'].includes(gate.status)

function block(row, index, reason) {
  const gate = row.gates[index]
  gate.reason = valid(gate) ? reason : gate.reason + '；' + reason
  gate.status = '阻塞'
  for (const later of row.gates.slice(index + 1)) {
    if (later.status === '通过') Object.assign(later, { status: '待处理', reason: '等待 ' + gate.id })
  }
  row.canArchive = false
  if (index <= 4) row.canImplement = false
  const first = row.gates.find(g => !valid(g))
  row.next = first.id + ' ' + first.reason
  if (first === gate) row.question = row.id + ' / ' + row.next
}

export function reviewTasks(record, tasks, cases, accessible) {
  const ids = new Set(tasks.map(m => m[2]))
  check(ids.size === tasks.length, '任务编号重复，请核实任务表')
  const links = record.cases.map(row => ({ task: row.task, scenario: row.id,
    stage: 'implementation', decision: row.decisions?.implementation, basis: '场景主任务' }))
  const extra = record.format >= 2 && record.taskLinks !== undefined ? record.taskLinks : []
  check(Array.isArray(extra), '任务关联表无效')
  for (const link of extra) {
    const { task, scenario, stage, basis, reason } = link
    const independent = stage === 'independent'
    check(ids.has(task) && !links.some(l => l.task === task && (independent || l.stage === 'independent' ||
      l.scenario === scenario && l.stage === stage)), '任务关联冲突或未知：' + task)
    if (independent) check(!scenario && filled(reason), '独立任务需说明理由：' + task)
    else check(filled(basis) && ['design', 'implementation', 'verification'].includes(stage) &&
      cases.some(c => c.id === scenario), '阶段、场景或适用依据无效：' + task)
    links.push(link)
  }
  for (const row of cases) {
    row.tasks = links.filter(l => l.scenario === row.id)
    if (!row.gates) continue
    for (const link of row.tasks) {
      const { task, stage, decision, result } = link
      if (stage === 'implementation' && task !== row.task) {
        const d = record.decisions.find(d => d.id === decision)
        const issue = !d ? '缺少实施决定' : record.decisions.some(x =>
          x.supersedes === decision && x.scenarios?.includes(row.id)) ? '决定已替换或撤回' :
          decisionIssue(d, row.id, 'implementation', task, row.revision, accessible)
        if (d && !row.decisions.includes(decision)) row.decisions.push(decision)
        if (issue) block(row, 4, task + '：' + issue)
      }
      if (stage === 'verification') {
        const e = row.evidence.find(e => e.id === result)
        if (!e || e.build !== row.build || e.revision !== row.revision || e.method !== 'actual' ||
          e.outcome !== 'pass' || !accessible(e.artifact) ||
          !['test','environment','data','precondition','action','expected','actual'].every(key => filled(e[key]))) {
          block(row, 5, task + '：缺少适用的实际验证')
        }
      }
      if (task !== row.task && tasks.some(m => m[2] === task && m[1] === ' ')) {
        block(row, stage === 'design' ? 3 : 6, task + '：任务未完成')
      }
    }
  }
  const review = { links, unfinished: [], unlinked: [], verificationMissing: [], awaitingDecision: [], completed: [] }
  for (const [, mark, id] of tasks) {
    const related = links.filter(l => l.task === id)
    const blocked = related.map(l => {
      if (l.stage === 'independent') return null
      const row = cases.find(c => c.id === l.scenario)
      return row?.gates?.slice(0, l.stage === 'design' ? 4 : l.stage === 'verification' ? 6 : 7)
        .find(g => !valid(g))?.id ?? (row?.gates ? null : 'unknown')
    }).filter(Boolean)
    if (mark === ' ') review.unfinished.push(id)
    else if (!related.length) review.unlinked.push(id)
    else if (blocked.includes('G5')) review.verificationMissing.push(id)
    else if (blocked.length) review.awaitingDecision.push(id)
    else review.completed.push(id)
  }
  return review
}

export function handoff(record, cases, tasks) {
  const blocked = cases.filter(c => !c.canArchive).sort((a,b) =>
    (a.gates?.findIndex(g => !valid(g)) ?? -1) - (b.gates?.findIndex(g => !valid(g)) ?? -1))
  const row = blocked[0]
  const summary = { completed: tasks.completed, affected: blocked.map(c => c.id),
    independent: cases.filter(c => c.canImplement && c !== row).map(c => c.id) }
  if (!row) return { ...summary, question: tasks.unlinked.length ? '请关联任务：' + tasks.unlinked.join('、') :
    tasks.unfinished.length ? '请核对未完成任务：' + tasks.unfinished.join('、') : null }
  const failed = row.surfaces?.find(s => s.issues.length)
  const missing = row.requirements?.find(r => row.next.includes(r.ref))
  const surface = failed ?? missing?.target
  const ref = failed?.uses?.[0]?.ref ?? missing?.ref
  const path = (row.preview?.paths ?? record.paths).find(p => ref?.startsWith(p.id + '@' + p.version + '/'))
  const location = [path?.entry, ref, surface?.platform, surface?.page, surface?.state, surface?.viewport]
    .map(s => s || '未知').join(' / ')
  const gap = row.question ?? row.next
  summary.question = row.next.startsWith('G3') && surface ? location + '：' + gap +
    '；建议仅核实该分支正式引用与批准范围' : gap
  return summary
}
