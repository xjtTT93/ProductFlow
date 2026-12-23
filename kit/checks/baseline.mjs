// Pure helpers for evidence supplied by an agent. No repository scanning or approval.
const present = value => typeof value === 'string' && value.trim().length > 0

export function compareSources({ actual, expected, approved, design }) {
  const columns = { actual, expected, approved }
  const missing = Object.keys(columns).filter(k =>
    !present(columns[k]?.value) || !present(columns[k]?.source))
  if (!present(approved?.version) && !missing.includes('approved')) missing.push('approved')
  const claims = Object.values(columns).map(item => item?.value).filter(present)
  return {
    columns, missing, design,
    observation: actual?.tested === true ? '实测' : '推断或未知',
    candidate: actual?.value ?? design?.value ?? null,
    review: new Set(claims).size > 1 ? '来源有差异，人工裁决' :
      missing.length ? '仅候选，补齐依据' : '核实语义与适用范围'
  }
}

// Never carry a design or IA decision into another layer.
export function compareLayers(input) {
  return Object.fromEntries(['architecture', 'ia', 'ux', 'ui'].map(key =>
    [key, compareSources(input[key] ?? {})]))
}

// entries: one row per object; walks: one per entry point and role (including denied).
export function auditIA(entries) {
  const issues = []
  const ids = new Set()
  const objects = new Set()
  if (!entries.length) issues.push('缺少 IA 条目')
  for (const row of entries) {
    const report = reason => issues.push(`${row.id ?? '?'}：${reason}`)
    for (const key of ['id', 'name', 'object', 'section', 'parent', 'task', 'main', 'scenario']) {
      if (!present(row[key])) report(`缺少 ${key}`)
    }
    if (ids.has(row.id)) report('重复 ID')
    if (objects.has(row.object)) report('对象归属重复')
    ids.add(row.id)
    objects.add(row.object)
    const points = [row.main, ...(row.other ?? [])]
    if (new Set(points).size !== points.length || !points.every(present)) report('入口重复或缺失')
    if (!row.roles?.length || !row.roles.every(present)) report('角色不完整')
    for (const role of row.roles ?? []) {
      for (const point of points) {
        const walks = row.walks?.filter(w => w.role === role && w.point === point) ?? []
        if (walks.length !== 1 || typeof walks[0].allowed !== 'boolean' ||
            !present(walks[0].outcome) || !present(walks[0].back)) {
          report(`${role} / ${point}：需唯一的权限、结果和返回记录`)
        }
      }
    }
    for (const walk of row.walks ?? []) {
      if (!row.roles?.includes(walk.role) || !points.includes(walk.point)) report('走查引用了未知角色或入口')
    }
  }
  return { issues, pendingDesign: entries.filter(row => !present(row.design) || row.design === '待设计').map(row => row.id) }
}
