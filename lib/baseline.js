import { createHash } from 'node:crypto'
import { dependencies } from './dependencies.js'
import { compareSnapshot } from './file-baseline.js'
import { check, digest, git, relative, snapshot } from './workspace.js'

// The receipt binds the claims, not its own checksum or the future commit ID.
export function reviewInputs(record) {
  const { inputs, ...review } = record.review
  return digest(JSON.stringify({ ...record, review }, (_, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(k => [k, value[k]])) : value))
}

function tree(commit) {
  const items = new Map()
  if (commit === null) return items
  const raw = commit ? git('ls-tree', '-rz', commit) : git('ls-files', '--stage', '-z')
  for (const line of raw.split('\0').filter(Boolean)) {
    const tab = line.indexOf('\t')
    const [mode, type, hash] = line.slice(0, tab).split(' ')
    const file = relative(line.slice(tab + 1))
    check(!file.includes('\uFFFD') && !items.has(file) && (commit || hash === '0'), '索引冲突或路径不明确')
    items.set(file, mode + ':' + (commit ? hash : type))
  }
  return items
}

function working(file, algorithm) {
  const data = snapshot(file, { binary: true, limit: 16777216 })
  if (!data) return null
  const hash = createHash(algorithm).update('blob ' + data.bytes.length + '\0').update(data.bytes).digest('hex')
  return (data.mode & 0o100 ? '100755:' : '100644:') + hash
}


export function baseline(record, info, refs, folder, file, archived, extra) {
  const issues = [], affected = Object.create(null), reviewed = [], notes = []
  const report = { issues, affected, reviewed, notes, staged: info.staged, unstaged: info.unstaged, untracked: info.untracked }
  if (archived) return report
  if (record.origin?.kind === 'snapshot') {
    try {
      compareSnapshot(record, folder, file, dependencies(record, refs, folder, extra), report, reviewInputs, info)
    } catch (error) {
      issues.push('文件基线未核实：' + error.message)
    }
    return report
  }
  if (record.origin !== undefined && record.origin?.kind !== 'git') issues.push('未知基线类型')
  if (info.kind !== 'git') {
    issues.push('Git 历史未验或缺少任务快照，先确认原起点，不从成果倒推')
    return report
  }
  if (record.format === 1 || record.review === undefined) {
    if (record.head !== info.head) issues.push('Git 基线变化，缺少成果核对依据，请重建基线')
    if (record.format >= 2) {
      const users = dependencies(record, refs, folder, extra)
      const tracked = new Set([...info.staged, ...info.unstaged])
      for (const name of new Set([...tracked, ...info.untracked])) {
        const owned = Array.isArray(record.owned) && record.owned.includes(name)
        if (owned && !tracked.has(name)) continue
        const reason = '修改缺少成果核对依据：' + name
        if (users.has(name)) {
          for (const id of users.get(name)) (affected[id] ??= []).push(reason)
        } else if (name === file || tracked.has(name)) issues.push(reason)
      }
    }
    return report
  }
  try {
    const base = record.head
    const algorithm = git('rev-parse', '--show-object-format').trim()
    const oid = new RegExp('^[a-f0-9]{' + (algorithm === 'sha256' ? 64 : 40) + '}$')
    if (base !== null) {
      check(typeof base === 'string' && oid.test(base) && info.head, '起点无效')
      git('merge-base', '--is-ancestor', base, info.head)
    }
    const before = tree(base), head = tree(info.head), index = tree()
    const users = dependencies(record, refs, folder, extra)
    const owned = new Set(record.owned.map(relative))
    const receipt = record.review
    check(owned.has(file) && receipt.inputs === reviewInputs(record), '证据归属或输入摘要变化')
    const rows = new Map()
    for (const item of receipt.files) {
      const name = relative(item.file)
      check(name !== file && owned.has(name) && !rows.has(name) && Array.isArray(item.cases) &&
        item.cases.length && item.cases.every(id => record.cases.some(c => c.id === id)), '成果归属不明确：' + name)
      check(item.before === (before.get(name) ?? null) && item.before !== item.after &&
        (item.after === null || /^(100644|100755):/.test(item.after) && oid.test(item.after.slice(7))),
      '成果起点或模式无效：' + name)
      for (const id of item.cases) {
        const row = record.cases.find(c => c.id === id)
        const decision = record.decisions.find(d => d.id === row.decisions?.implementation)
        // G4 separately checks actor, revocation, task, scenario and revision.
        check(Array.isArray(decision?.files) && decision.files.includes(name),
          '成果超出实施决定的路径范围：' + name)
      }
      rows.set(name, item)
    }
    const dirty = new Set([...info.unstaged, ...info.untracked])
    for (const name of new Set([...before.keys(), ...head.keys(), ...index.keys(), ...dirty, ...rows.keys(), ...users.keys(), file])) {
      const start = before.get(name) ?? null, current = head.get(name) ?? null, staged = index.get(name) ?? null
      const item = rows.get(name)
      const expected = item ? item.after : start
      if (name === file) {
        check(working(file, algorithm) === staged && staged?.startsWith('100644:') &&
          (current === start || current === staged), '证据未暂存或混合修改')
        continue
      }
      if (!item && start === current && current === staged && !dirty.has(name) &&
          (!users.has(name) || working(name, algorithm) === start)) continue
      if (item && (current === start || current === expected) && staged === expected &&
          working(name, algorithm) === expected) {
        reviewed.push({ ...item, status: current === expected ? '已提交' : '已暂存' })
        continue
      }
      if (!item && !start && !users.has(name) && !owned.has(name) && !Object.values(refs).includes(name) &&
          /^(?:notes\/)?[\w-]+\.md$/.test(name) && !/(^|\/)(AGENTS|README|SKILL|CLAUDE)\.md$/i.test(name) &&
          (!current || current === staged)) {
        const actual = working(name, algorithm)
        if (actual?.startsWith('100644:') && (!staged || staged === actual)) {
          notes.push(name)
          continue
        }
      }
      const impacted = new Set([...(users.get(name) ?? []), ...(item?.cases ?? [])])
      const reason = '未核对归属、内容或模式：' + name
      if (!impacted.size) issues.push(reason)
      for (const id of impacted) (affected[id] ??= []).push(reason)
    }
  } catch (error) {
    issues.push('Git 基线变化，需重建基线：' + (error.status !== undefined ? '历史不可达或分叉' : error.message))
  }
  return report
}
