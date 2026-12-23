import { check, digest, snapshot } from './workspace.js'
import { auditAbility, auditPath, auditJourney, reviewJourney, filled } from '../kit/checks/experience.mjs'
import { decisionIssue } from '../kit/checks/change.mjs'

const key = item => item.id + '@' + item.version
const only = (item, fields) => Object.keys(item).every(k => fields.includes(k))
const valid = item => filled(item?.id) && /^[\w-]+$/.test(item.id) &&
  filled(item.version) && /^[\w.-]+$/.test(item.version)
const unique = items => Array.isArray(items) && items.every(filled) && items.length === new Set(items).size
const dimensions = ['platform', 'page', 'state', 'viewport']
const matches = (a,b) => dimensions.every(k => a[k] === b[k])

// Scope changes invalidate the overlay's approval even if its author forgot to bump the version.
export const binding = (base, variant) => digest({ base, variant })

// Variants point directly to a complete path. Chained and circular overlays are invalid.
function expand(base, variant, ability) {
  check(!base.base && base.id !== variant.id, '循环或多级路径差异')
  const original = auditPath(base, ability)
  check(!original.issues.length, '基础路径：' + original.issues.join('；'))
  check(only(variant, ['id','version','source','sha256','base','role','entry','ia','edits']) &&
    filled(variant.entry) && filled(variant.role) && Array.isArray(variant.edits), '入口、角色或差异字段无效')
  const path = { ...structuredClone(base), ...variant, sha256: variant.sha256 }
  const seen = new Set()
  for (const edit of variant.edits) {
    check(only(edit, ['branch','reason','end','recovery','deny','excludeTargets']) && filled(edit.reason) &&
      !seen.has(edit.branch) && original.branches.has(edit.branch), '差异冲突、未知分支或越权覆盖')
    seen.add(edit.branch)
    const [step,id] = edit.branch.split('.')
    const branch = path.steps.find(s => s.id === step).branches.find(b => b.id === id)
    if (Object.hasOwn(edit,'end')) {
      check(filled(branch.end) && filled(edit.end), '不能删除出口或截断路径')
      branch.end = edit.end
    }
    if (Object.hasOwn(edit,'recovery')) branch.recovery = edit.recovery
    if (Object.hasOwn(edit,'deny')) {
      check(unique(edit.deny) && edit.deny.every(a => branch.allow.includes(a)), '未知或重复排除动作')
      branch.allow = branch.allow.filter(a => !edit.deny.includes(a))
      branch.deny.push(...edit.deny)
    }
    for (const target of edit.excludeTargets ?? []) {
      check(branch.targets?.some(t => matches(t,target)), '适配排除冲突或断链')
      branch.targets = branch.targets.filter(t => !matches(t,target))
      check(branch.targets.length, '不能排除全部必要适配')
    }
  }
  const audit = auditPath(path, ability)
  check(!audit.issues.length, audit.issues.join('；'))
  return path
}

// One snapshot per source per invocation. Neither input nor project files are changed.
export function facts(record, folder, observe) {
  const files = new Map()
  const dependencies = new Map()
  const observations = new WeakMap()
  const scenarios = new Map()
  for (const original of record.cases) {
    const row = structuredClone(original)
    const view = { row, origins: [], paths: [], abilities: [], handoffs: [], issues: [], scopeIssues: [], resultIssues: [] }
    scenarios.set(row.id, view)
    function resolve(kind, ref) {
      check(valid(ref), kind + ' 缺少稳定引用或版本')
      const list = record[kind] ?? []
      const index = list.findIndex(x => x.id === ref.id)
      const stub = list[index]
      check(stub && list.filter(x => x.id === ref.id).length === 1 && stub.version === ref.version,
        key(ref) + ' 断链、重复或版本变化')
      const origin = { kind, ref: key(ref), pointer: '/' + kind + '/' + index }
      view.origins.push(origin)
      let item = stub
      if (Object.hasOwn(stub,'from')) {
        check(only(stub,['id','version','from','sha256']) && typeof stub.from === 'string' &&
          /^(evidence:|docs\/product\/)(?:[\w-]+\/)*[\w-]+\.json$/.test(stub.from) &&
          stub.from !== 'evidence:productflow.json', '结构化引用越界或混入内联字段')
        const file = stub.from.replace(/^evidence:/, folder + '/evidence/')
        origin.file = file
        if (!dependencies.has(file)) dependencies.set(file,new Set())
        dependencies.get(file).add(row.id)
        if (!files.has(file)) files.set(file, JSON.parse(snapshot(file)?.text ?? 'null'))
        const entries = files.get(file)?.[kind]
        check(Array.isArray(entries) && entries.filter(x => x.id === ref.id).length === 1, file + ' 引用断链或重复')
        const offset = entries.findIndex(x => x.id === ref.id)
        const raw = entries[offset]
        origin.target = '/' + kind + '/' + offset
        origin.observed = digest(raw)
        check(!Object.hasOwn(raw,'from') && !Object.hasOwn(raw,'source') && !Object.hasOwn(raw,'sha256'),
          '循环引用或来源冲突')
        check(raw.version === ref.version && origin.observed === stub.sha256, file + ' 版本或内容摘要变化')
        item = { ...raw, source: stub.from, sha256: stub.sha256 }
        observations.set(item,{ version: stub.sha256 })
      } else if (kind !== 'assets') {
        const observation = observe(item)
        origin.file = item.source
        origin.observed = observation.version
        check(!observation.issue, key(item) + '：' + observation.issue)
        observations.set(item, observation)
      }
      return item
    }
    try {
      const ability = row.ability && resolve('abilities',row.ability)
      if (ability) view.abilities.push(ability)
      for (const flow of row.flows ?? []) {
        const item = resolve('paths',flow)
        const base = item.base && resolve('paths',item.base)
        const path = base ? expand(base, item, ability) : item
        if (base) {
          path.binding = binding(base, item)
          observations.set(path, observations.get(item))
        }
        view.paths.push(path)
        const approval = record.decisions.find(d => d.id === flow.decision)
        if (base && !approval?.flows?.some(s => s.path === item.id && s.version === item.version &&
          s.entry === item.entry && s.role === item.role && s.base === key(base) && s.binding === path.binding)) {
          view.scopeIssues.push(key(item) + ' 差异缺少对应基础版本和范围批准')
        }
      }
      for (const handoff of row.handoffs ?? []) {
        const participant = resolve('abilities',handoff.to)
        const path = view.paths.find(p => key(p) === handoff.path)
        const branch = path && auditPath(path,ability).branches.get(handoff.branch)
        const flow = row.flows.find(f => key(f) === handoff.path)
        const role = participant.roles.find(r => r.role === path?.role)
        check(row.impact.behavior === 'cross' && ability.id !== participant.id && filled(handoff.action) &&
          filled(handoff.entry) && path?.entry === handoff.entry && flow.required.includes(handoff.branch) &&
          branch?.allow.includes(handoff.action) && role?.allow.includes(handoff.action) &&
          !auditAbility(participant, [...view.abilities,participant]).length,
        '跨模块交接缺少能力、入口、分支或动作权限')
        if (!view.abilities.some(a => a.id === participant.id)) view.abilities.push(participant)
        view.handoffs.push(handoff)
      }
      check(row.impact.behavior !== 'cross' || view.handoffs.length, '跨模块动作缺少交接引用')
      view.journey = auditJourney(row, view.abilities, view.paths)
      view.issues.push(...view.journey.product)
      view.scopeIssues.push(...view.journey.ux)
      view.reviews = reviewJourney(row.reviews)
      const open = view.reviews.filter(r => r.status === 'open')
      if (open.length) row.feedback = [...new Set([].concat(row.feedback ?? [], ...open.map(r => r.layers)))]
      for (const surface of row.surfaces ?? []) {
        surface.assets = surface.assets.map(ref => {
          check(only(ref,['id','version']), '正式资产须唯一引用，不能覆盖原定义')
          const asset = resolve('assets',ref)
          check(asset.status === 'formal' && filled(asset.designSource), '候选不能作为正式引用')
          return { ...asset, source: asset.designSource }
        })
      }
      for (const result of record.results.filter(r => r.scenarios.includes(row.id) &&
        r.build === row.build && r.revision === row.revision)) {
        for (const test of result.checks ?? []) {
          const path = view.paths.find(p => test.ref?.startsWith(key(p) + '/'))
          const branch = path && auditPath(path,ability).branches.get(test.ref.slice(key(path).length + 1))
          if (!path || test.entry !== path.entry || test.role !== path.role ||
              (path.base && (test.base !== key(path.base) || test.binding !== path.binding)) || !branch ||
              (branch.visible && !branch.targets.some(t => matches(t,test)))) {
            view.resultIssues.push(result.id + ' 实测入口、角色、版本或适配不匹配')
          }
        }
      }
    } catch (error) {
      view.issues.push(error.message)
    }
  }
  const uses = new Map()
  for (const [id,view] of scenarios) {
    const links = view.origins.map(o=>o.kind+':'+o.ref)
    for (const ability of view.abilities) for (const dep of Array.isArray(ability.dependencies) ? ability.dependencies : []) {
      if (filled(dep)) links.push('dependency:'+dep)
    }
    for (const link of links) {
      if (!uses.has(link)) uses.set(link,new Set())
      uses.get(link).add(id)
    }
    view.impactLinks = [...new Set(links)]
  }
  for (const [id,view] of scenarios) {
    view.impactLinks = view.impactLinks.map(link=>({link,related:[...uses.get(link)].filter(x=>x!==id),
      basis:link.startsWith('dependency:')?'同名依赖，影响待核':'已声明引用，不继承批准'}))
  }
  return { scenarios, dependencies, observe: item => observations.get(item) ?? observe(item) }
}

// Trial artifacts have a separate namespace. No trial outcome enters the formal gates.
export function trialStatus(row, record, accessible, compatible) {
  const trial = row.trial
  if (!trial) return undefined
  const candidate = trial.candidate
  const results = Array.isArray(trial.results) ? trial.results : []
  const approval = record.decisions.find(d => d.id === trial.decision)
  const revoked = record.decisions.some(d => d.supersedes === trial.decision && d.scenarios?.includes(row.id))
  const scope = valid(candidate) && filled(trial.build) && filled(trial.scope) && trial.environment === 'isolated'
  const issue = !scope ? '缺少候选、隔离范围或构建' : !approval ? '缺少独立隔离许可' :
    revoked ? '隔离许可已撤回' :
    decisionIssue(approval,row.id,'isolation',key(candidate),row.revision,accessible) ||
    (Date.parse(approval.time) > Date.now() ? '隔离许可尚未生效' : null) ||
    (approval.environment !== trial.environment || approval.scope !== trial.scope || approval.task !== row.task
      ? '隔离范围或任务不符' : null)
  const actual = [], unverified = []
  const artifact = scope && trial.artifact?.startsWith('trial/') && accessible(trial.artifact)
    ? trial.artifact : null
  for (const result of results) {
    const verified = scope && result.build === trial.build && result.revision === row.revision &&
      result.candidate === key(candidate) && result.environment === trial.environment &&
      ['test','action','precondition','data','expected','actual','artifact'].every(k => filled(result[k])) &&
      result.method === 'actual' && ['pass','fail'].includes(result.outcome) &&
      result.artifact.startsWith('trial/') && accessible(result.artifact)
    if (verified) actual.push(result)
    else unverified.push(result.test ?? '未知验证')
  }
  if (!results.length) unverified.push('未提供实测')
  return { candidate, scope: trial.scope, build: trial.build, artifact, decision: trial.decision, issue,
    canExplore: compatible && !issue, actual, unverified, externalAllowed: false }
}
