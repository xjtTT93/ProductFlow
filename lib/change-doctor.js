import fs from 'node:fs'
import { baseline } from './baseline.js'
import { validateSources } from './plan.js'
import { designIndex } from './design-index.js'
import { reviewTasks, handoff } from './task-review.js'
import { check, digest, inspect, snapshot } from './workspace.js'
import { supportsExperience, unified } from './assets.js'
import { facts, trialStatus } from './facts.js'
import { evaluate, filled, workMode } from '../kit/checks/change.mjs'

const changes = 'openspec/changes'
const identifier = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/
const content = file => snapshot(file)?.text ?? ''
const unique = values => new Set(values).size === values.length
const directories = dir => inspect(dir)?.isDirectory()
  ? fs.readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory() && !d.name.startsWith('.'))
    .map(d => d.name).sort() : []

function loadRecord(folder) {
  const file = folder + '/evidence/productflow.json'
  const raw = content(file)
  if (!raw) throw Object.assign(new Error(`未找到记录：${file}，先核对任务与场景`),{reasonCode:'missing-record'})
  let record
  try { record = JSON.parse(raw) } catch { throw new Error(`记录 JSON 无效：${file}`) }
  check([1, 2, 3].includes(record?.format), '未知证据格式，只读核对，不自动迁移')
  check(record.cases?.length && Array.isArray(record.decisions) &&
    Array.isArray(record.results) && Array.isArray(record.cases), '缺少格式、场景、决定或验证列表')
  if (record.format >= 2) {
    check(Array.isArray(record.abilities) && Array.isArray(record.paths), '缺少能力或体验路径列表')
  }
  if (record.format < 3) {
    check(!record.assets && !record.cases.some(c => c.trial || c.handoffs) &&
      ![...(record.paths ?? []), ...(record.abilities ?? [])].some(item => item.from || item.base),
    '旧格式混入新关系，必须先核对格式')
  } else {
    check(Array.isArray(record.assets ?? []), '资产列表无效')
    check(!record.results.some(e => e.trial || e.candidate || e.artifact?.startsWith('trial/')) &&
      !record.decisions.some(d => d.type !== 'isolation' && d.source?.startsWith('trial/')),
      '隔离结果不得混入正式证据')
  }
  const rows = [...record.cases, ...record.decisions, ...record.results]
  const ids = rows.map(item => item.id)
  check(ids.every(id => filled(id) && identifier.test(id)), 'ID 缺失、含模板残留或格式无效')
  check(unique(ids), '场景、决定或验证存在重复 ID')
  check(record.results.every(e => Array.isArray(e.scenarios) && e.scenarios.length &&
    e.scenarios.every(id => record.cases.some(row => row.id === id))), '验证结果场景引用断链')
  return { record, file, fingerprint: digest(raw) }
}

// Resolve only declared sources; do not open arbitrary project files or remote URLs.
function observeSource(item, refs, folder) {
  try {
    const source = item.source
    check(filled(source) && identifier.test(item.id), '缺少来源或稳定 ID')
    let file
    if (Object.hasOwn(refs, source)) file = refs[source]
    else if (source === 'change:design.md') file = folder + '/design.md'
    else if (/^evidence:[\w-]+(?:\/[\w-]+)*\.(md|txt)$/.test(source)) {
      file = folder + '/evidence/' + source.slice('evidence:'.length)
    }
    check(file, '来源未映射或越界')
    const body = content(file)
    check(body.trim(), '来源断链或为空')
    if (item.sha256 !== undefined) {
      const hash = digest(body)
      return { version: hash, issue: hash !== item.sha256 ? '内容摘要变化' : null }
    }
    const tokens = body.split(/[\s|`]+/).filter(t => t.startsWith(item.id + '@'))
    check(tokens.length === 1, '来源标识缺失或不唯一')
    const actual = tokens[0].slice(item.id.length + 1)
    return { version: actual, issue: actual !== item.version ? '来源版本变化' : null }
  } catch (error) {
    return { issue: error.message }
  }
}

function inspectChange(id, folder, archived, installation) {
  check(identifier.test(id), '变更标识无效')
  const { record, file, fingerprint } = loadRecord(folder)
  const { info, project } = installation
  const tasks = content(folder + '/tasks.md')
  const taskRows = [...tasks.matchAll(/^\s*- \[([xX ])\]\s+(\S+)/gm)]
  const completed = key => taskRows.filter(m => m[2] === key).length === 1 &&
    taskRows.some(m => m[2] === key && m[1] !== ' ')
  const issues = []
  const modern = record.format === 3
  const legacy = record.format === 1 || (record.format === 2 && supportsExperience(installation.version))
  if (!legacy && !modern && installation.version !== '0.5.0') issues.push('实际方法包不支持三层检查，请核对版本并预览升级')
  if (modern && !supportsExperience(installation.version)) issues.push('旧包仅可预览 format 3，禁止按新格式放行')
  if (!project || installation.installation !== '已安装') issues.push('项目接入未就绪')
  if (!Array.isArray(record.owned) || !record.owned.every(filled)) issues.push('未声明本任务已有修改范围')
  const dirty = [...new Set([...info.staged, ...info.unstaged, ...info.untracked])]
  const unassigned = dirty.filter(name => !Array.isArray(record.owned) || !record.owned.includes(name))
  const refs = { ...project?.sources }
  let designIssue
  // Bind an unmapped design input to this change only; never rewrite the installation.
  if (record.designIndex !== undefined) {
    try {
      check(modern && unified(installation.version) && !refs.design, '设计映射冲突或旧版本不支持任务级选源')
      validateSources({ format:2, mode:'adopt', create:[], sources:{...refs,design:record.designIndex} })
      refs.design = record.designIndex
    } catch (error) { designIssue = error.message }
  }
  const observe = item => observeSource(item, refs, folder)
  const preview = modern ? facts(record, folder, observe) : null
  const comparison = baseline(record, info, refs, folder, file, archived, preview?.dependencies)
  issues.push(...comparison.issues)
  const ia = new Set(refs.ia ? content(refs.ia).split(/[\s|`]+/) : [])
  let body = ''
  try { if (refs.design) body = content(refs.design) } catch (error) { designIssue = error.message }
  const checkAsset = designIssue ? () => designIssue : designIndex(body, refs.design)
  const previousDesign = new Set(body.split(/\r?\n/)
    .filter(line => /^\s*\|?\s*正式(?:\s|\|)/.test(line)).flatMap(line => line.split(/[\s|`]+/)))
  const accessible = name => {
    if (!filled(name) || !/^[\w-]+(?:\/[\w-]+)*\.(md|txt|json|png|webp|log)$/.test(name) ||
        name === 'productflow.json') return false
    try {
      const item = inspect(folder + '/evidence/' + name)
      return item?.isFile() && item.nlink === 1 && item.size > 0 && !!(item.mode & 0o444)
    } catch { return false }
  }
  const checkSpec = row => {
    const missing = []
    if (!info.tools.openspec) missing.push('缺少 OpenSpec CLI，需单独准备')
    if (installation.documentation === '未建档') missing.push('产品背景未建档或来源断链')
    for (const name of ['proposal.md', 'design.md', 'tasks.md']) {
      if (!content(folder + '/' + name).trim()) missing.push('缺少 ' + name)
    }
    if (!filled(row.capability) || !identifier.test(row.capability)) return [...missing, '缺少有效能力 ID']
    const path = 'specs/' + row.capability + '/spec.md'
    const contains = text => text.split(/\r?\n/).filter(line =>
      /^#### Scenario: /.test(line) && line.split(/\s+/)[2] === row.id).length === 1
    if (!contains(content(folder + '/' + path))) missing.push('增量场景断链：' + row.id)
    if (archived && !contains(content('openspec/' + path))) missing.push('主规格缺少场景：' + row.id)
    return missing
  }
  const context = {
    format: modern ? 2 : record.format, abilities: record.abilities, paths: record.paths,
    observe: preview?.observe ?? observe,
    projectIssues: issues, decisions: record.decisions, results: record.results,
    accessible, completed, checkSpec,
    checkIA: key => ia.has(key) ? null : 'IA 稳定引用缺失',
    checkAsset
  }
  const cases = record.cases.map(original => {
    const view = preview?.scenarios.get(original.id)
    const row = view?.row ?? original
    try {
      check(filled(row.task) && filled(row.revision), '任务、版本缺失或存在模板残留')
      check(taskRows.filter(m => m[2] === row.task).length === 1, '任务缺失或重复')
      const local = { ...context, projectIssues: issues.concat(comparison.affected[row.id] ?? []) }
      if (view) Object.assign(local, { scoped: true, paths: view.paths, abilities: view.abilities,
        factIssues: view.issues, scopeIssues: view.scopeIssues, resultIssues: view.resultIssues })
      const state = evaluate(row, local)
      if (view) {
        state.preview = { origins: view.origins, paths: view.paths, handoffs: view.handoffs,
          journey: view.journey, reviews: view.reviews, impactLinks:view.impactLinks,
          issues: view.issues, scopeIssues: view.scopeIssues, resultIssues: view.resultIssues }
        state.work = { ...workMode(row.impact), reuse: row.plan?.reuse, delta: row.plan?.scope }
        state.trial = trialStatus(row, record, accessible, !archived && !local.projectIssues.length && !view.issues.length)
      }
      const prior = evaluate(row, { ...local, checkAsset: asset =>
        previousDesign.has(asset.source + '#' + asset.object + '@' + asset.version) ? null : '正式设计引用缺失或版本变化' })
      if (prior.gates[3].reason !== state.gates[3].reason) state.previousG3 = prior.gates[3]
      if (legacy) {
        state.legacy = { canImplement: prior.canImplement, canArchive: prior.canArchive }
        state.canImplement = state.canArchive = false
        state.next = '旧格式未按新契约核实，继续前需授权补证' + (state.legacy.canArchive ? '' : '；原诊断：' + state.next)
      }
      return { ...state, previous: row.previous ?? null, capability: row.capability }
    } catch (error) {
      return { id: row.id, task: row.task, previous: row.previous ?? null, canImplement: false, canArchive: false,
        next: error.message, question: row.id + '：请核实' + error.message }
    }
  })
  const taskReview = reviewTasks(record, taskRows, cases, accessible)
  const summary = legacy ? undefined : handoff(record, cases, taskReview)
  const trace = {}
  for (const row of cases) {
    const artifacts = [
      ...(row.preview?.origins ?? []).map(o => 'fact:' + o.kind + ':' + o.ref),
      ...row.tasks.map(l => 'task:' + l.task),
      ...(row.sources ?? []).map(s => (s.kind === '能力' ? 'ability:' : 'path:') + s.id + '@' + s.version),
      ...(row.requirements ?? []).map(r => 'branch:' + r.ref),
      ...(row.gates?.[2].parts?.[0].refs ?? []).map(ref => 'ia:' + ref),
      ...(row.decisions ?? []).map(d => 'decision:' + d),
      ...(row.surfaces ?? []).flatMap(s => [
        'ia:' + s.ia, ...(Array.isArray(s.assets) ? s.assets : []).filter(a => a?.source && a.object && a.version)
          .map(a => `design:${a.source}#${a.object}@${a.version}`)
      ]),
      ...(row.evidence ?? []).flatMap(e => ['build:' + e.build, 'test:' + e.test, 'evidence:' + e.id]),
      ...(row.delivery?.rows ?? []).flatMap(r=>r.observations.filter(o=>filled(o.implementation))
        .map(o=>'implementation:'+o.implementation))
    ]
    if (row.ia) artifacts.push('ia:' + row.ia)
    for (const key of new Set(artifacts)) (trace[key] ??= []).push(row.id)
  }
  const pending = [...taskReview.unfinished, ...taskReview.unlinked]
  const unmatched = []
  for (const capability of directories(folder + '/specs')) {
    const delta = content(folder + '/specs/' + capability + '/spec.md')
    for (const match of delta.matchAll(/^#### Scenario: (\S+)/gm)) {
      if (!cases.some(c => c.id === match[1] && c.capability === capability && c.classification?.needsChange)) {
        unmatched.push(capability + '/' + match[1])
      }
    }
  }
  const ready = cases.every(row => row.canArchive) && !pending.length && !unmatched.length
  const notice = legacy ? (record.format === 1 ? 'format 1：未按三层核实' : 'format 2：未按 format 3 核实') +
    '，保留原结论；继续工作需授权补证，不追改历史' : undefined
  const legacyReady = legacy && cases.every(row => row.legacy?.canArchive) && !pending.length && !unmatched.length
  return {
    id, folder, archived, file, fingerprint, base: record.origin ?? record.head, current: info.head,
    designIndex: refs.design, format: record.format,
    notice, legacyReady: legacy ? legacyReady : undefined,
    format3Ready: modern && ready,
    comparison, summary, taskReview, unassigned, pending, unmatched, cases, trace, decisions: record.decisions, ready,
    next: cases.find(row => !(legacy ? row.legacy?.canArchive : row.canArchive))?.next ?? notice ?? (pending.length || unmatched.length ? '核对未完成或未关联任务与场景' :
      archived ? '已归档，核对长期引用' : '证据齐备，人工复核后同步与归档')
  }
}

export function withChanges(installation, selected) {
  if (installation.profile === 'core' || installation.installation.startsWith('阻塞')) return installation
  const active = directories(changes).filter(name => name !== 'archive')
  const candidates = active.map(id => ({ id, folder: changes + '/' + id, archived: false }))
  if (selected) {
    check(identifier.test(selected), '变更标识无效')
    for (const name of directories(changes + '/archive')) {
      const id = name.replace(/^\d{4}-\d{2}-\d{2}-/, '')
      if (id === selected) candidates.push({ id, folder: changes + '/archive/' + name, archived: true })
    }
  }
  const matches = candidates.filter(entry => !selected || entry.id === selected)
  if (selected) check(matches.length === 1, '未找到唯一变更，核对活跃与归档路径')
  if (!matches.length) return installation
  const reports = matches.map(({ id, folder, archived }) => {
    try { return inspectChange(id, folder, archived, installation) } catch (error) {
      return { id, folder, archived, ready: false, cases: [], reasonCode:error.reasonCode ?? 'invalid-record', next: error.message }
    }
  })
  const result = { ...installation, changes: reports }
  if (installation.reasonCode !== 'ready') {
    if (reports.length > 1) result.next += '；多个活跃变更，请用 --change 明确选择'
    if (reports.length === 1 && reports[0].reasonCode==='missing-record') result.next += '；未找到记录，已有规格仍可核对'
    return result
  }
  if (reports.length > 1) return { ...result, next: '多个活跃变更，请用 --change 明确选择' }
  const [report] = reports
  if (report.reasonCode) result.reasonCode = report.reasonCode
  const eligible = report.cases.filter(c => c.canImplement).map(c => c.id)
  if (eligible.length && !report.archived) result.implementation = '实施前置记录齐备：' + eligible.join('、')
  if (!report.notice && report.cases.some(c => c.classification?.needsChange && c.gates[1].status === '通过')) {
    result.baseline = '已有产品决定引用，仅限对应场景，需人工核实'
  }
  result.next = report.next
  return result
}
