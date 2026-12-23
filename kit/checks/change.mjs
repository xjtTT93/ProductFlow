// Pure decisions over supplied evidence. Never grant authority or perform writes.
import { filled, assessExperience, reconcileSurfaces, missingResults, compareDelivery } from './experience.mjs'
export { filled }
const list = value => Array.isArray(value) && value.every(filled)
const fields = (obj, keys) => keys.every(key => filled(obj?.[key]))

export function route(impact = {}, format = 2) {
  if (![1, 2].includes(format)) throw new Error('未知证据格式')
  const { behavior, ia, ui, engineering, risks, combination = 'none', reason } = impact
  if (!['none', 'local', 'boundary', 'cross', 'permissions'].includes(behavior) ||
      !['none', 'changed'].includes(ia) || !['none', 'reuse', 'local', 'shared'].includes(ui) ||
      !['docs', 'code'].includes(engineering) || !list(risks) || !filled(reason) ||
      !['none', 'priority', 'permissions', 'danger'].includes(combination) ||
      (combination !== 'none' && ui === 'none')) throw new Error('影响未知，补齐行为、IA、UI、工程、风险与理由')
  if (format === 2) {
    for (const key of ['architecture', 'ux']) {
      if (!['none', 'reuse', 'changed'].includes(impact[key])) throw new Error(key + ' 影响未知，请逐项核实')
    }
    if (impact.ux === 'changed' && behavior === 'none') throw new Error('交互变化与行为不变矛盾，先重评 G1 场景')
    for (const key of ['architecture', 'ia', 'ux', 'ui']) {
      if (impact[key] === 'none' && !filled(impact.reasons?.[key])) throw new Error(key + ' 需说明不变或不适用理由')
    }
  }
  const high = (format === 2 && impact.architecture === 'changed') || ia === 'changed' || combination === 'permissions' ||
    ['boundary', 'cross', 'permissions'].includes(behavior)
  const product = high ? 'P2' : behavior === 'local' ? 'P1' : 'P0'
  const visual = ui === 'shared' ? 'V2' : ui === 'local' || combination !== 'none' ? 'V1' : 'V0'
  const required = new Set(risks)
  if (behavior === 'permissions' || combination === 'permissions') required.add('permissions')
  if (combination === 'danger') required.add('danger')
  return { product, visual, reason, engineering, risks: [...required], needsChange: product !== 'P0' }
}

// No change record is needed to choose a starting point for maintenance.
export function workMode(impact) {
  const { product, visual, risks } = route(impact)
  if (impact.system !== undefined && typeof impact.system !== 'boolean') throw new Error('系统影响需明确')
  if (visual === 'V2' || impact.system === true) return {
    mode: '系统演进', reason: '共享或全局影响', minimum: ['现状基线', '使用方差异', '分批验证与回退'] }
  if (product === 'P2' || risks.length || impact.combination === 'danger') return {
    mode: '完整功能', reason: '跨边界、权限或高风险', minimum: ['能力与授权', '任务路径和例外', '适用画面与实测'] }
  if (product !== 'P0' || visual !== 'V0' || impact.ux !== 'none' || impact.ui !== 'none') return {
    mode: '局部迭代', reason: '局部行为或体验差异', minimum: ['可复用依据', '变化状态、清除与返回', '受影响回归'] }
  return { mode: '快速维护', reason: '无外部行为或界面变化', minimum: [impact.engineering === 'docs' ? '含义与链接' : '工程回归'] }
}

export function decisionIssue(d, scenario, kind, object, version, accessible) {
  if (!fields(d, ['id', 'by', 'time', 'source', 'object', 'version']) ||
      !Number.isFinite(Date.parse(d.time)) || !list(d.scenarios) || !list(d.exclude)) return '缺少决定字段'
  if (d.actor !== 'human' || /^(ai|agent|codex|assistant)$/i.test(d.by.trim())) return '缺少人工决定'
  if (d.type !== kind || d.object !== object || !d.scenarios.includes(scenario) ||
      d.exclude.includes(scenario)) return '不在批准范围'
  if (d.expiresAt !== undefined && !(Date.parse(d.expiresAt) > Date.now())) return '决定期限无效或已过期'
  if (d.version !== version) return '决定版本过期'
  if (d.result !== 'approved') return '未批准、已拒绝或撤回'
  if (!accessible(d.source)) return '决定来源断链'
  return null
}

// A surface names the required parts, not just the assets someone happened to draw.
export function coverage(surface, resolve) {
  const issues = []
  const matches = []
  if (!fields(surface, ['platform', 'page', 'state', 'viewport', 'ia']) ||
      !list(surface.parts) || !surface.parts.length || new Set(surface.parts).size !== surface.parts.length ||
      !Array.isArray(surface.assets)) return { status: '缺失', issues: ['覆盖维度或所需部件不完整'], matches }
  let conflict = false
  for (const part of surface.parts) {
    const assets = surface.assets.filter(asset => asset.part === part)
    if (assets.length > 1) {
      conflict = true
      issues.push(`${part}：来源冲突，需人工裁决`)
      continue
    }
    const asset = assets[0]
    const issue = fields(asset, ['source', 'object', 'version', 'decision'])
      ? resolve(asset, surface) : '缺少设计依据'
    if (issue) issues.push(`${part}：${issue}`)
    else matches.push(asset)
  }
  if (surface.assets.some(a => !surface.parts.includes(a.part))) {
    conflict = true
    issues.push('存在未声明的部件')
  }
  const status = conflict ? '冲突' : !issues.length ? '完整' : matches.length ? '部分' : '缺失'
  return { status, issues, matches }
}

const stages = ['项目', '需求', 'IA', '视觉', '实施', '验收', '归档']
const valid = gate => ['通过', '不适用'].includes(gate.status)
const dimensions = ['platform', 'page', 'state', 'viewport', 'ia']

export function evaluate(row, context) {
  const { decisions, results, accessible, projectIssues, checkSpec, checkIA, checkAsset, completed } = context
  const impact = row.impact
  const layered = context.format !== 1
  const classification = route(impact, context.format)
  const gates = []
  const used = new Set()
  function gate(index, issues, skip = '', waiting = false) {
    const dependency = gates.find(g => !valid(g))
    const status = issues.length ? (waiting ? '待处理' : '阻塞') :
      skip ? '不适用' : dependency ? '待处理' : '通过'
    const reason = issues.join('；') || skip || (dependency ? '等待 ' + dependency.id : '已核对所需记录')
    gates.push({ id: 'G' + index, name: stages[index], status, reason })
  }
  function approval(id, kind, object, version) {
    const matches = decisions.filter(item => item.id === id)
    if (!filled(id) || !matches.length) return `缺少 ${kind} 决定`
    if (matches.length !== 1) return `重复决定 ID：${id}`
    used.add(id)
    if (decisions.some(d => d.supersedes === id && d.scenarios?.includes(row.id))) return `${id}：决定已替换或撤回`
    const issue = decisionIssue(matches[0], row.id, kind, object, version, accessible)
    return issue && `${id}：${issue}`
  }
  const decisionsFor = row.decisions ?? {}
  const { needsChange, visual, risks } = classification
  const hasUI = impact.ui !== 'none'
  const feedback = new Set(Array.isArray(row.feedback) ? row.feedback : [row.feedback ?? 'none'])
  const kinds = layered ? ['none', 'behavior', 'architecture', 'ia', 'ux', 'ui', 'design', 'implementation']
    : ['none', 'behavior', 'design', 'implementation']
  if ([...feedback].some(k => !kinds.includes(k))) throw new Error('未知反馈，需判断回退阶段')
  gate(0, projectIssues)
  const layers = layered ? assessExperience(row, context, approval) : null
  const product = layers?.architecture ?? []
  product.push(...(context.factIssues ?? []))
  if (needsChange) {
    product.push(...checkSpec(row), approval(decisionsFor.product, 'product', row.id, row.revision))
  }
  if (feedback.has('behavior') || feedback.has('architecture')) product.push('能力或目标改变，重审需求与任务')
  gate(1, product.filter(Boolean), needsChange || (layered && impact.architecture !== 'none') ? '' :
    impact.reasons?.architecture ?? impact.reason)

  if (layered) layers.ux.push(...(context.scopeIssues ?? []))
  const ia = layers?.ia ?? []
  if (impact.ia === 'changed') {
    if (!fields(row, ['ia', 'returnTo', 'roles', 'entry'])) ia.push('缺少 IA 归属、角色、入口或返回')
    ia.push(checkIA(row.ia), approval(decisionsFor.ia, 'ia', row.ia, row.revision))
  }
  if (layered) {
    if (feedback.has('ia')) ia.push('入口或归属变化，请复核 IA')
    if (feedback.has('ux')) layers.ux.push('关键交互或恢复变化，请复核体验决定')
    const part = (name, problems, skip, refs) => {
      const issue = problems.filter(Boolean).join('；')
      return { name, refs, status: issue ? '阻塞' : skip ? '不适用' : '通过',
        reason: issue || skip || '已核对声明与引用', next: issue ? problems.find(Boolean) : null }
    }
    const iaRefs = [...new Set([row.ia, ...layers.iaRefs].filter(filled))]
    const parts = [part('IA', ia, impact.ia === 'none' && !hasUI && !iaRefs.length && impact.reasons.ia, iaRefs),
      part('UX', layers.ux, impact.ux === 'none' && impact.reasons.ux,
        layers.sources.filter(s => s.kind === '体验').map(s => s.id + '@' + s.expected))]
    gate(2, parts.filter(p => !valid(p)).map(p => p.name + '：' + p.reason),
      parts.every(p => p.status === '不适用') ? parts.map(p => p.reason).join('；') : '')
    Object.assign(gates[2], { name: '结构与体验', parts })
  } else gate(2, ia.filter(Boolean), impact.ia === 'changed' ? '' : impact.reason)

  const surfaces = []
  const design = []
  if (hasUI) {
    if (!Array.isArray(row.surfaces) || !row.surfaces.length) design.push('缺少 UI 场景覆盖')
    else for (const surface of row.surfaces) {
      const item = coverage(surface, asset => {
        const issue = checkIA(surface.ia) || checkAsset(asset, surface) ||
          approval(asset.decision, 'visual', asset.source + '#' + asset.object, asset.version)
        if (issue) return issue
        const decision = decisions.find(d => d.id === asset.decision)
        if (!decision.surfaces?.some(scope => dimensions.every(k => surface[k] === scope[k]) &&
          (!context.scoped || (list(scope.refs) && list(scope.exclude ?? []) &&
            surface.uses?.every(use => scope.refs.includes(use.ref) && !scope.exclude?.includes(use.ref)))) &&
          scope.part === asset.part)) return '批准未覆盖此页面、状态或适配条件'
        return null
      })
      if (row.ia && row.ia !== surface.ia) design.push('覆盖与场景 IA 不一致')
      surfaces.push({ ...surface, ...item })
      design.push(...item.issues)
    }
    if (visual !== 'V0') design.push(approval(decisionsFor.visual, 'composition', row.id, row.revision))
    if (visual === 'V2') {
      if (!list(row.consumers) || !row.consumers.length || !Array.isArray(row.checkedConsumers) ||
          row.consumers.some(c => !row.checkedConsumers.includes(c))) design.push('共享影响未核完：核对全部使用方和局部覆盖')
    }
  } else if (row.surfaces?.length) design.push('UI 影响与覆盖清单矛盾')
  const reconciliation = layered ? reconcileSurfaces(layers.requirements, surfaces) : undefined
  if (layered) design.push(...reconciliation.issues)
  // Declared delivery scope is independent from the surfaces submitted for review.
  if (row.terminals !== undefined) {
    if (!hasUI || !list(row.terminals) || !row.terminals.length ||
        new Set(row.terminals).size !== row.terminals.length) design.push('交付终端与界面影响不明或冲突')
    else {
      for (const terminal of row.terminals) {
        if (!surfaces.some(s => s.platform === terminal)) design.push(terminal + '：缺少交付终端画面')
      }
      if (surfaces.some(s => !row.terminals.includes(s.platform))) design.push('画面超出交付终端范围')
    }
  }
  if (feedback.has('design') || feedback.has('ui')) design.push('设计不足，退回视觉审核')
  if (context.scoped && row.quality !== undefined) {
    if (!Array.isArray(row.quality)) throw new Error('画面复核列表无效')
    for (const item of row.quality) {
      if (!fields(item,['goal','observation','impact','suggestion','retest','scope']) ||
          !['required','preference'].includes(item.risk) ||
          !['open','resolved'].includes(item.status)) design.push('画面复核缺少依据')
      else if (item.risk === 'required' && (item.status !== 'resolved' || !accessible(item.evidence))) {
        design.push(item.scope + ' 必须处理：' + item.observation + '；' + item.suggestion)
      }
    }
  }
  gate(3, design.filter(Boolean), hasUI ? '' : impact.reasons?.ui ?? impact.reason)
  if (context.scoped) gates[3].quality = row.quality ?? null
  if (hasUI && visual === 'V0' && design.some(Boolean)) classification.visual = '待复核'

  const execution = []
  if (!fields(row.plan, ['scope', 'reuse', 'environment', 'recovery'])) execution.push('缺少范围、复用、环境或恢复方法')
  execution.push(approval(decisionsFor.implementation, 'implementation', row.task, row.revision))
  for (const risk of risks) execution.push(approval(decisionsFor.risks?.[risk], 'risk', risk, row.revision))
  gate(4, execution.filter(Boolean))

  const evidence = results.filter(r => r.scenarios?.includes(row.id))
  const verification = []
  verification.push(...(context.resultIssues ?? []))
  const required = new Set(impact.engineering === 'docs' && !hasUI &&
    (!layered || (!needsChange && impact.ux === 'none')) ? ['links'] : ['build'])
  if (hasUI) required.add('design')
  if (row.requiredLayers !== undefined && !list(row.requiredLayers)) verification.push('必验层列表无效')
  else for (const layer of row.requiredLayers ?? []) required.add(layer)
  if (!filled(row.build)) verification.push('未记录实现版本')
  if (evidence.some(e => !fields(e, ['build', 'revision', 'layer', 'test', 'method', 'outcome']))) {
    verification.push('验证记录缺少版本、层级、测试标识、方法或结论')
  }
  for (const result of evidence) {
    if (result.build === row.build && result.revision === row.revision && result.outcome === 'fail') {
      verification.push(`${result.id}：当前版本仍有失败，修复后以新构建复测`)
    }
  }
  const current = evidence.filter(e => e.build === row.build && e.revision === row.revision)
  const delivery = layered && context.scoped ? compareDelivery(layers.requirements,surfaces,current) : undefined
  if (delivery) verification.push(...delivery.issues)
  if (delivery && layers.requirements.some(r=>r.recoveryScope)) {
    for (const e of current.filter(e=>e.layer==='interaction')) {
      if (!fields(e,['id','test','environment','data','precondition','action','expected','actual','artifact']) ||
          !accessible(e.artifact) || e.method!=='actual' || e.outcome!=='pass') verification.push('交互证据不完整或非实测')
    }
  }
  for (const layer of required) {
    const applicable = current.filter(e => e.layer === layer)
    if (!applicable.length) verification.push(`${layer}：缺少当前场景及构建版本结果`)
    for (const e of applicable) {
      if (!fields(e, ['id', 'test', 'environment', 'data', 'precondition', 'action', 'expected', 'actual', 'artifact']) ||
          !accessible(e.artifact)) verification.push(`${layer}：证据字段缺失或产物断链`)
      if (e.method !== 'actual' || e.outcome !== 'pass') verification.push(`${layer}：模拟、未验或失败不能代替通过`)
    }
  }
  if (layered) verification.push(...missingResults(layers.requirements, current, required))
  if (feedback.has('implementation')) verification.push('实现偏差，修实现并回归')
  gate(5, verification, '', !evidence.length)
  const archive = [approval(decisionsFor.acceptance, 'acceptance', row.id, row.build)]
  if (decisions.find(d => d.id === decisionsFor.acceptance)?.revision !== row.revision) {
    archive.push('验收未覆盖当前场景版本')
  }
  if (!completed(row.task)) archive.push('任务未完成或无法定位')
  gate(6, archive.filter(Boolean), '', !decisionsFor.acceptance)
  const first = gates.find(g => !valid(g))
  const blocked = first?.parts?.find(p => !valid(p))
  const question = first && layered ? row.id + ' / ' + first.id + '：请核实' +
    (blocked ? blocked.name + ' ' + blocked.next : first.reason.split('；')[0]) : undefined
  return {
    id: row.id, task: row.task, revision: row.revision, build: row.build, ia: row.ia,
    classification, gates, surfaces, decisions: [...used], evidence, reconciliation, question, delivery,
    sources: layers?.sources, requirements: layers?.requirements,
    canImplement: gates.slice(0, 5).every(valid), canArchive: !first,
    next: first ? first.id + ' ' + first.reason : '核对主规格和归档路径'
  }
}
