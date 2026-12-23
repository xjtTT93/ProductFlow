// Tool-neutral, side-effect-free checks. A resolvable reference is not an approval.
const nonempty = value => typeof value === 'string' && value.trim().length > 0
const capabilities = ['locate', 'version', 'variables', 'instances', 'variants', 'slots', 'render', 'write', 'export']
const identity = ['platform', 'viewport', 'scope', 'source', 'object', 'version']

// Compare the decision being made, not the palette. Selection never grants promotion.
export function directionPlan(target, options, decisions) {
  const scope = decisions.filter(d => d.scope === target.scope && d.version === target.version)
  const now = Date.now()
  const valid = scope.filter(d => d.result === 'approved' && d.actor === 'human' && nonempty(d.source) &&
    nonempty(d.id) && ['direction', 'baseline'].includes(d.type) &&
    (d.expiresAt === undefined || (nonempty(d.expiresAt) && Date.parse(d.expiresAt) > now)) &&
    !scope.some(x => x.supersedes === d.id))
  // Follow explicit renewals only within the same option. Never infer order from the array.
  const replaced = new Set()
  for (let current of valid) {
    while (nonempty(current.supersedes)) {
      const prior = scope.filter(d => d.id === current.supersedes)
      if (prior.length !== 1 || replaced.has(prior[0])) break
      const previous = prior[0]
      if (previous.option !== current.option || previous.type !== current.type ||
          previous.actor !== 'human' || !nonempty(previous.source)) break
      replaced.add(previous)
      current = previous
    }
  }
  const rejected = scope.filter(d => ['rejected','revoked'].includes(d.result) && !replaced.has(d))
    .map(d => d.option)
  const eligible = options.filter(o => !rejected.includes(o.id) && o.task === target.task && o.sample === target.sample &&
    ['id','primary','layout','tradeoff'].every(k => nonempty(o[k])))
  const comparable = new Set(eligible.map(o => JSON.stringify([o.primary,o.layout]))).size > 1
  const chosen = valid.filter(d => !rejected.includes(d.option) &&
    ((d.type === 'baseline' && d.option === target.existing && nonempty(target.existing)) ||
    (d.type === 'direction' && eligible.some(o => o.id === d.option))))
  const selected = chosen.length === 1 ? chosen[0] : null
  return { comparable, rejected, selected: selected?.option, promote:false,
    next: selected ? selected.type === 'baseline' ? '复用并核对局部差异' : '仅展开所选候选' :
      comparable ? '提交方向取舍' : '保留原稿，补实质差异' }
}

export function inspectSource(records, target, adapter) {
  const matches = records.filter(r => r.zone === 'official' && r.platform === target.platform &&
    r.scope === target.scope && r.viewport === target.viewport)
  const limitations = capabilities.filter(c => adapter?.capabilities?.[c] !== true)
  const result = { limitations, writable: false }
  if (matches.length > 1) return { ...result, status: '冲突' }
  const ref = matches[0]
  if (!ref || !identity.every(k => nonempty(ref[k])) || ref.editable !== true ||
      /^(?:\/|file:|[a-z]:[\\/])/i.test(ref.source)) return { ...result, status: '缺少可编辑基线' }
  if (!adapter || limitations.includes('locate') || limitations.includes('version')) {
    return { ...result, status: '未验', next: '人工核对来源、对象和版本，不自动切换源' }
  }
  const observed = adapter.observed
  if (['source', 'object', 'version'].some(k => ref[k] !== observed?.[k])) {
    return { ...result, status: '断链或版本不符' }
  }
  return { ...result, status: '已定位', ref, writable: !limitations.includes('write') }
}

export function expression(change) {
  if (change.hierarchy || change.workspace) return '代表稿'
  if (change.operation || change.risk || change.recovery) return '上下文与操作分支'
  if (change.variant) return '已有变体'
  if (change.slot) return '局部插槽'
  if (change.dataOnly) return '样本'
  if (change.behaviorOnly) return '规格'
  return '待判断'
}

export function reviewReuse(samples) {
  const layers = ['variables', 'instances', 'business', 'layout', 'states']
  const gaps = []
  const structures = new Set()
  for (const sample of samples) {
    if (nonempty(sample.structure)) structures.add(sample.structure)
    for (const layer of layers) {
      if (!nonempty(sample[layer])) gaps.push(`${sample.scenario}：${layer}`)
    }
    for (const evidence of ['scenario', 'structure', 'structuralEvidence', 'renderEvidence', 'propagation', 'overrides']) {
      if (!nonempty(sample[evidence])) gaps.push(`${sample.scenario}：${evidence}`)
    }
  }
  return { gaps, scope: gaps.length || !samples.length ? '待补证据' :
    structures.size > 1 ? '可提交跨页审核' : '仅局部审核' }
}

// Return a proposed reference diff only. Never edit a design or consume a direction
// selection as authority to promote, migrate, or retire an asset.
export function promotionPlan(baseline, rows, grants = []) {
  const ids = new Set()
  const changes = []
  const blocked = []
  const deviations = []
  if (!['product', 'ia', 'design', 'build'].every(k => nonempty(baseline[k])) ||
      !Array.isArray(baseline.paths) ||
      !baseline.scenarios?.length || !baseline.scenarios.every(nonempty) ||
      new Set(baseline.scenarios).size !== baseline.scenarios.length) throw new Error('缺少唯一的冻结基线')
  for (const row of rows) {
    if (ids.has(row.scenario) || !baseline.scenarios.includes(row.scenario)) throw new Error('场景重复或越界')
    ids.add(row.scenario)
    if (!['保留', '复用', '重构', '补缺', '冲突', '拟退役'].includes(row.disposition) ||
        !['original', 'difference', 'permissions', 'recovery'].every(k => nonempty(row[k]))) {
      throw new Error('旧能力或处置记录不完整')
    }
    const expected = baseline.paths.filter(p => p.scenario === row.scenario)
    const samePath = expected.length && Array.isArray(row.paths) && row.paths.length === expected.length &&
      new Set(expected.map(p => p.ref)).size === expected.length && expected.every(p =>
        nonempty(p.ref) && /^[\w-]+@[\w.-]+\/[\w-]+\.[\w-]+$/.test(p.ref) && nonempty(p.actions) && nonempty(p.back) &&
        row.paths.some(current => current.ref === p.ref && current.actions === p.actions && current.back === p.back))
    if (!samePath) {
      deviations.push({ scenario: row.scenario, expected, observed: row.paths ?? [] })
      blocked.push(row.scenario)
      continue
    }
    if (['保留', '复用'].includes(row.disposition)) continue
    const decisions = grants.filter(g => g.scenario === row.scenario && g.action === 'promote')
    const grant = decisions[0]
    if (!['重构', '补缺'].includes(row.disposition) || !nonempty(row.candidate) ||
        !nonempty(row.version) || decisions.length !== 1 || grant.excluded || grant.result !== 'approved' ||
        !nonempty(grant.decision) ||
        grant.sourceVersion !== baseline.design || grant.candidate !== row.candidate ||
        grant.version !== row.version || grant.original !== row.original) {
      blocked.push(row.scenario)
      continue
    }
    changes.push({ scenario: row.scenario, from: row.original, to: row.candidate,
      version: row.version, decision: grant.decision })
  }
  if (baseline.scenarios.some(id => !ids.has(id))) throw new Error('存在未对账场景')
  return { changes, blocked, deviations }
}
