// Pure checks over resolved facts. Never infer business semantics from labels.
export const filled = value => typeof value === 'string' && value.trim() !== '' &&
  !/^(?:待确认|待补充|待填写|TODO|TBD|UNKNOWN|<[^>]*>|\{\{.*\}\})$/i.test(value.trim())
const id = value => filled(value) && /^[a-zA-Z0-9_-]+$/.test(value)
const unique = values => new Set(values).size === values.length
const list = values => Array.isArray(values) && values.every(filled) && unique(values)
const fields = (item, keys) => keys.every(k => filled(item?.[k]))
const identity = item => id(item?.id) && fields(item, ['version', 'source']) && /^[\w.-]+$/.test(item.version)
const overlap = (left, right) => left.some(action => right.includes(action))
const dimensions = ['platform', 'page', 'state', 'viewport']
const sameTarget = (left, right) => dimensions.every(k => left?.[k] === right[k])
const describe = target => dimensions.map(k => target[k]).join('/')

// A label such as "save" does not identify a transaction. Validate declared links,
// and keep ambiguous combinations as review questions rather than counting steps.
export function auditJourney(row, abilities, paths) {
  const product = [], ux = [], questions = [], effects = []
  const writers = new Map(), transitions = new Map()
  const array = (items, name) => {
    if (items === undefined) return []
    if (Array.isArray(items)) return items
    product.push(name + ' 不是列表')
    return []
  }
  for (const a of abilities) {
    const columns = new Set()
    for (const field of array(a.fields, '字段')) {
      const key = a.object + '.' + field.id
      if (!id(field.id) || columns.has(field.id) || !filled(field.source) ||
          !['owned','derived','readonly'].includes(field.mode) ||
          (field.mode === 'derived' && !filled(field.rule))) product.push(key + ' 来源、派生规则或标识不明确')
      columns.add(field.id)
      if (field.mode !== 'owned' && field.writer !== undefined) product.push(key + ' 派生或只读字段不能写入')
      if (field.mode === 'owned') {
        if (field.writer !== a.owner || (writers.has(key) && writers.get(key) !== field.writer)) {
          product.push(key + ' 写入职责冲突')
        }
        writers.set(key, field.writer)
      }
    }
    for (const t of array(a.transitions,'状态转换')) {
      const ref = a.id + '@' + a.version + '/' + t.id
      if (!id(t.id) || transitions.has(ref) || !fields(t,['action','before','after','result','writer']) ||
          t.writer !== a.owner || !a.roles.some(r => r.allow.includes(t.action)) ||
          !list(t.writes) || t.writes.some(k => !a.fields?.some(f => f.id === k && f.mode === 'owned'))) {
        product.push(ref + ' 转换、动作或写入方无依据')
      }
      transitions.set(ref, { a,t })
    }
  }
  for (const p of paths) {
    const path = p.id + '@' + p.version
    const flow = row.flows.find(f => f.id === p.id)
    for (const step of p.steps) for (const b of step.branches) {
      const branch = step.id + '.' + b.id
      if (!flow.required.includes(branch)) continue
      const ref = path + '/' + branch
      const boundary = b.recoveryScope
      if (boundary !== undefined) {
        if (!fields(boundary,['object','repeat','stale']) ||
            !['local','context','empty'].includes(boundary?.kind) ||
            !list(boundary.keep) || !list(boundary.clear) || overlap(boundary.keep,boundary.clear) ||
            boundary.kind==='local' && !boundary.keep.length) {
          ux.push(ref + ' 恢复对象、保留/清除、重复操作或迟到响应不明确')
        }
      }
      const links = array(b.effects,'动作结果')
      if (!links.length && b.allow.length > 1) questions.push(ref + '：多个可选动作是否共用结果与恢复？')
      const results = new Set(), seen = new Set()
      for (const e of links) {
        const link = transitions.get(e.transition)
        if (!link || seen.has(e.transition)) {
          product.push(ref + ' 转换断链或重复：' + e.transition)
          continue
        }
        seen.add(e.transition)
        const { a,t } = link
        if (Array.isArray(boundary?.keep) && t.writes?.some(k=>boundary.keep.includes(k))) {
          product.push(ref + ' 写入与承诺保留的字段冲突：' + e.transition)
        }
        const role = a.roles.find(r => r.role === p.role)
        if (!role?.allow.includes(t.action) || !b.allow.includes(t.action) ||
            (a.id !== p.ability && !row.handoffs?.some(h => h.to.id === a.id && h.path === path &&
              h.branch === branch && h.action === t.action))) product.push(ref + ' 动作与角色或交接不符：' + t.action)
        if (t.result !== e.result || t.after !== e.after || t.before !== e.before) product.push(ref + ' 前后状态或结果与转换矛盾')
        if (e.entry !== p.entry || !filled(e.recovery)) ux.push(ref + ' 入口或恢复不匹配')
        if (e.retry && (e.result === 'unknown' || e.result === 'saved')) ux.push(ref + ' 不得重放已成功或结果未知的写入')
        results.add(JSON.stringify([t.writer,t.result,e.recovery]))
        effects.push({ ...e, ref, action:t.action, writer:t.writer })
      }
      if (results.size > 1 && !filled(b.consistency)) questions.push(ref + '：写入方、结果或恢复不同，拆分决定或说明一致性依据')
    }
  }
  return { product, ux, questions, effects }
}

export function reviewJourney(reviews = []) {
  const gates = { behavior:1, architecture:1, ia:2, ux:2, ui:3, implementation:5 }
  return reviews.map(item => {
    if (!fields(item,['observation','assumption','option','cost','scope','reason','retest']) ||
        !list(item.layers) || !item.layers.length || item.layers.some(k => !Object.hasOwn(gates,k)) ||
        !['open','accepted','rejected'].includes(item.status)) throw new Error('联合复核缺少观察、取舍、影响或复测依据')
    const gate = Math.min(...item.layers.map(k => gates[k]))
    return { ...item, gate: 'G' + gate }
  }).sort((a,b) => a.gate.localeCompare(b.gate))
}

export function auditAbility(ability, all = [ability]) {
  const issues = []
  if (!identity(ability) || !fields(ability, ['object', 'owner', 'capability']) ||
      !list(ability.dependencies) || !list(ability.prohibited)) issues.push('缺少能力标识、来源、责任模块、对象、依赖、禁止项或规格引用')
  if (all.some(a => a !== ability && (a?.id === ability?.id ||
    (a?.object === ability?.object && a?.owner !== ability?.owner)))) issues.push('能力重复或对象责任归属冲突')
  const roles = ability?.roles
  if (!Array.isArray(roles) || !roles.length || !unique(roles.map(r => r?.role))) return [...issues, '角色缺失或重复']
  for (const r of roles) {
    if (!filled(r?.role) || !list(r.allow) || !list(r.deny) || overlap(r.allow, r.deny) ||
        !list(ability.prohibited) || overlap(r.allow, ability.prohibited)) issues.push('角色允许和禁止动作缺失或冲突')
  }
  return issues
}

// Walk only the declared graph. A cycle is fine if every reachable step can exit.
export function auditPath(path, ability) {
  const issues = []
  const authority = []
  const branches = new Map()
  if (!identity(path) || !fields(path, ['entry', 'role', 'ability', 'abilityVersion']) ||
      path.ability !== ability?.id || path.abilityVersion !== ability?.version ||
      !Array.isArray(path.steps) || !path.steps.length) return { issues: ['路径、入口、角色、能力或步骤缺失'], branches, authority }
  const role = Array.isArray(ability.roles) && ability.roles.find(r => r?.role === path.role)
  if (!role) authority.push('路径角色无能力依据：' + path.role)
  const edges = new Map()
  const exits = new Set()
  for (const step of path.steps) {
    if (!id(step?.id) || edges.has(step.id) || !filled(step.priority) ||
        !Array.isArray(step.branches) || !step.branches.length) {
      issues.push('步骤重复或缺少信息主次和分支')
      continue
    }
    const links = new Set()
    edges.set(step.id, links)
    for (const branch of step.branches) {
      const key = step.id + '.' + branch?.id
      if (!id(branch?.id) || branches.has(key)) {
        issues.push(key + ' 分支 ID 缺失或重复')
        continue
      }
      branches.set(key, branch)
      if (!fields(branch, ['condition', 'trigger', 'feedback', 'recovery']) ||
          !list(branch.allow) || !list(branch.deny) || overlap(branch.allow, branch.deny)) {
        issues.push(key + ' 缺少前提、触发、动作、反馈或恢复，或动作矛盾')
      } else if (role && (!list(role.allow) || branch.allow.some(a => !role.allow.includes(a)))) {
        authority.push(key + ' 动作超出角色权限，复核能力与独立风险授权')
      }
      if (branch.next !== undefined) {
        if (!id(branch.next) || branch.end !== undefined) issues.push(key + ' 下一步与终点冲突')
        links.add(branch.next)
      } else if (filled(branch.end)) exits.add(step.id)
      else issues.push(key + ' 缺少下一步或终点与返回')
      if (branch.visible === true) {
        if (!filled(path.ia) || !Array.isArray(branch.targets) || !branch.targets.length ||
            branch.targets.some(t => !fields(t, dimensions) || !list(t.parts) || !t.parts.length) ||
            !unique(branch.targets.map(describe))) issues.push(key + ' 需唯一的 IA、可见条件和必要部件')
      } else if (branch.visible !== false || !filled(branch.reason) || branch.targets?.length) {
        issues.push(key + ' 不可见转换需说明理由且不能声明画面')
      }
    }
  }
  const reached = new Set([path.start])
  for (const key of reached) {
    if (!edges.has(key)) issues.push('起点或下一步断链：' + key)
    else for (const next of edges.get(key)) reached.add(next)
  }
  for (const exit of exits) {
    for (const [key, links] of edges) if (links.has(exit)) exits.add(key)
  }
  for (const key of edges.keys()) {
    if (!reached.has(key)) issues.push(key + ' 不可达')
    if (!exits.has(key)) issues.push(key + ' 无法到达出口')
  }
  return { issues: [...authority, ...issues], branches, authority }
}

function resolve(ref, records, name, context, issues, sources) {
  const matches = records.filter(item => item?.id === ref?.id)
  if (!id(ref?.id) || !filled(ref.version) || matches.length !== 1) {
    issues.push(name + '引用缺失或重复：' + (ref?.id ?? '?'))
    return
  }
  const item = matches[0]
  const observation = context.observe?.(item)
  sources.push({ kind: name, id: item.id, expected: ref.version, version: item.version,
    source: item.source, observed: observation?.version, issue: observation?.issue })
  if (item.version !== ref.version) issues.push(name + item.id + ' 版本变化，重核依赖')
  if (!filled(observation?.version) || observation.issue || observation.version !== (item.sha256 ?? item.version)) {
    issues.push(name + item.id + '：' + (observation?.issue || '来源未核实或版本变化'))
  }
  return item
}

export function assessExperience(row, context, approval) {
  const architecture = [], ia = [], iaRefs = [], ux = [], sources = [], requirements = []
  const { impact } = row
  const { abilities = [], paths = [], decisions } = context
  let ability
  if (impact.architecture !== 'none') {
    ability = resolve(row.ability, abilities, '能力', context, architecture, sources)
    if (ability) {
      architecture.push(...auditAbility(ability, abilities))
      if (ability.capability !== row.capability) architecture.push('能力与规格不一致')
    }
  } else if (row.ability || impact.behavior !== 'none' || impact.ux !== 'none' || impact.ia === 'changed') {
    architecture.push('能力不适用与行为、入口或路径矛盾')
  }
  const flows = row.flows ?? []
  if (impact.ux === 'none') {
    if (flows.length || impact.ui !== 'none') ux.push('UX 不适用与路径或界面矛盾')
  } else if (!Array.isArray(flows) || !flows.length || !unique(flows.map(f => f?.id))) {
    ux.push('缺少体验路径或路径重复')
  } else for (const flow of flows) {
    const path = resolve(flow, paths, '体验', context, ux, sources)
    if (!path || !ability) {
      if (!ability) ux.push('先核对能力与角色')
      continue
    }
    if (path.ia) {
      iaRefs.push(path.ia)
      const issue = context.checkIA(path.ia)
      if (issue || (row.ia && row.ia !== path.ia)) ia.push(issue || '路径 IA 与场景不一致')
    }
    const { issues, branches, authority } = auditPath(path, ability)
    if (!filled(path.ia) && [...branches.values()].some(b => b.visible)) ia.push(path.id + ' 缺少 IA 依据')
    architecture.push(...authority.map(reason => path.id + '@' + path.version + '：' + reason))
    ux.push(...issues.map(reason => path.id + '：' + reason))
    const excluded = flow.excluded ?? []
    if (!list(flow.required) || !flow.required.length || !Array.isArray(excluded) ||
        excluded.some(e => !filled(e?.reason) || !branches.has(e.branch) || flow.required.includes(e.branch)) ||
        !unique(excluded.map(e => e.branch))) {
      ux.push(path.id + ' 必要分支缺失或排除项无效')
      continue
    }
    for (const key of branches.keys()) {
      if (!flow.required.includes(key) && !excluded.some(e => e.branch === key)) ux.push(path.id + ' 未说明分支：' + key)
    }
    const decision = decisions.find(d => d.id === flow.decision)
    const issue = decision?.type === 'product'
      ? approval(flow.decision, 'product', row.id, row.revision)
      : approval(flow.decision, 'ux', path.id, path.version)
    if (issue) ux.push(path.id + '@' + path.version + ' / ' + flow.required.join('、') + '：' + issue)
    for (const key of flow.required) {
      const branch = branches.get(key)
      const ref = path.id + '@' + path.version + '/' + key
      if (!branch) {
        ux.push(ref + ' 必要分支缺失')
        continue
      }
      const scopes = Array.isArray(decision?.flows) ? decision.flows.filter(scope =>
        scope?.path === path.id && scope.version === path.version && scope.role === path.role && scope.entry === path.entry) : []
      if (scopes.length !== 1 || !list(scopes[0].branches) || !scopes[0].branches.includes(key) ||
          !list(scopes[0].exclude) || scopes[0].exclude.includes(key)) ux.push(ref + ' 角色、入口或分支未获明确确认')
      if (issues.length) continue
      const targets = branch.visible ? branch.targets : [null]
      for (const target of targets) requirements.push({ ref, target, role: path.role, ia: path.ia, allow: branch.allow,
        ...(branch.recoveryScope ? {recoveryScope:branch.recoveryScope,entry:path.entry} : {}) })
    }
  }
  // A permission violation is upstream of a layout or branch mismatch.
  for (const surface of row.surfaces ?? []) {
    if (!Array.isArray(surface.uses)) continue
    for (const use of surface.uses) {
      const branch = requirements.find(r => r.ref === use?.ref)
      if (!branch || !list(use.actions)) continue
      const role = ability.roles.find(r => r?.role === branch.role)
      for (const action of use.actions) {
        const detail = branch.ref + ' / ' + branch.role + ' / ' + action
        if (!role.allow.includes(action)) architecture.push(detail + ' 越权动作，复核权限与独立风险授权')
        else if (!branch.allow.includes(action)) ux.push(detail + ' 路径外动作，复核交互与行为影响')
      }
    }
  }
  return { architecture, ia, iaRefs, ux, sources, requirements }
}

// A declared surface is evidence for a branch only at the exact required adaptation.
export function reconcileSurfaces(requirements, surfaces) {
  const issues = []
  const visible = requirements.filter(r => r.target)
  let conflict = false
  let covered = 0
  for (const surface of surfaces) {
    const uses = surface.uses
    if (!Array.isArray(uses) || !uses.length || !uses.every(use => filled(use?.ref)) || !unique(uses.map(use => use.ref))) {
      issues.push(surface.page + ' 缺少唯一体验分支引用')
      continue
    }
    for (const use of uses) {
      const expected = visible.find(r => r.ref === use.ref && sameTarget(surface, r.target) && r.ia === surface.ia)
      if (!expected || !list(use.actions) || use.actions.some(a => !expected.allow.includes(a))) {
        conflict = true
        issues.push(use.ref + ' 未声明的分支、适配条件或越权动作，重核能力与路径')
      }
    }
  }
  for (const { ref, target, ia, allow } of visible) {
    const matches = surfaces.filter(s => s.ia === ia && sameTarget(s, target) &&
      Array.isArray(s.uses) && s.uses.some(u => u?.ref === ref))
    const use = matches[0]?.uses.find(u => u?.ref === ref)
    if (matches.length > 1) conflict = true
    if (matches.length === 1 && matches[0].status === '完整' && target.parts.every(p => matches[0].parts.includes(p)) &&
        list(use.actions) && allow.every(a => use.actions.includes(a))) covered++
    else issues.push(ref + ' 核对必要部件、操作与画面：' + describe(target))
  }
  conflict ||= surfaces.some(s => s.status === '冲突')
  const status = conflict ? '冲突' : !visible.length && !surfaces.length ? '不适用' :
    !issues.length ? '完整' : covered || surfaces.some(s => s.status === '部分') ? '部分' : '缺失'
  return { status, covered, required: visible.length, issues }
}

// Compare declarations only. Pixels and business meaning require an actual walkthrough.
export function compareDelivery(requirements, surfaces, results) {
  const issues = [], rows = []
  for (const r of requirements) {
    const matches = s => r.target && sameTarget(s,r.target) && s.uses?.some(u=>u.ref===r.ref)
    const assets = surfaces.filter(matches).flatMap(s=>s.assets ?? []).map(a=>a.source+'#'+a.object+'@'+a.version)
    const observations = []
    for (const result of results) {
      if (!Array.isArray(result.checks)) continue
      for (const c of result.checks) {
        if (c?.ref!==r.ref || c.role!==r.role || (r.target && !sameTarget(c,r.target))) continue
        const mismatch = reason => issues.push(r.ref+' / '+result.id+'：'+reason)
        if (r.recoveryScope) {
          const {kind,object} = r.recoveryScope
          if (c.entry!==r.entry || c.scope!==kind || c.object!==object) mismatch('恢复入口、对象或作用范围不符')
        }
        if (result.layer==='design') {
          if (r.target?.theme && c.theme!==r.target.theme) mismatch('主题不符')
          if ((r.recoveryScope || c.design !== undefined) && !assets.includes(c.design)) mismatch('设计对象或版本不符')
        }
        if (c.actions !== undefined && (!list(c.actions) || c.actions.some(a=>!r.allow.includes(a)))) mismatch('实测出现未声明动作')
        if (result.method==='actual' && result.outcome==='pass') observations.push({result:result.id,
          layer:result.layer,artifact:result.artifact,actions:c.actions,implementation:c.implementation})
      }
    }
    if (r.recoveryScope && !observations.some(o=>o.layer==='interaction' && filled(o.implementation) &&
      !/\.(png|webp|jpe?g)$/i.test(o.artifact) && list(o.actions) && r.allow.every(a=>o.actions.includes(a)))) {
      issues.push(r.ref+'：需同分支交互实测与实现位置，截图不能证明操作结果')
    }
    rows.push({ref:r.ref,target:r.target,assets,observations})
  }
  return {issues,rows}
}

export function missingResults(requirements, results, layers) {
  const issues = []
  for (const { ref, target, role } of requirements) {
    for (const layer of layers) {
      if (layer === 'design' && !target) continue
      const found = results.some(r => r.layer === layer && r.method === 'actual' && r.outcome === 'pass' &&
        Array.isArray(r.checks) && r.checks.some(c => c?.ref === ref && c.role === role && (!target || sameTarget(c, target))))
      if (!found) issues.push(`${ref} / ${role} / ${target ? describe(target) : '不可见'}：缺少 ${layer} 实测`)
    }
  }
  return issues
}
