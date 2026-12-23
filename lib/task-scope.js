import { check, cost, digest, excludedPath, inspect, relative, snapshot } from './workspace.js'
import { dependencies } from './dependencies.js'
import { jsonIndex } from './design-index.js'
import { facts } from './facts.js'
import { projectPath } from './assets.js'
import { validateSources } from './plan.js'

// Resolve declarations, not a call graph. Missing inputs cannot be relabelled as new outputs.
export function resolveTask(id, project, include = [], previous) {
  const folder = 'openspec/changes/' + id
  const evidence = folder + '/evidence/productflow.json'
  const raw = snapshot(evidence)?.text
  let record
  try { record = JSON.parse(raw ?? 'null') } catch { throw new Error('任务记录 JSON 无效：'+evidence) }
  check(record?.format === 3 && Array.isArray(record.cases) && record.cases.length &&
    ['abilities','paths','decisions','results'].every(k=>Array.isArray(record[k])),
    '任务范围未知：请先确认 format 3 场景与引用 ' + evidence)
  const ids = record.cases.map(c=>c.id).sort()
  check(ids.every(key=>typeof key === 'string' && /^[\w-]+$/.test(key)) &&
    new Set(ids).size === ids.length, '任务场景标识缺失或重复')
  const refs = {...project.sources}
  if (record.designIndex !== undefined) {
    check(!refs.design, '任务选源与项目映射冲突')
    refs.design = record.designIndex
    validateSources({format:2,mode:'adopt',create:[],sources:refs})
  }
  const validate = name => {
    relative(name)
    check(!excludedPath(name) && name !== evidence && !name.startsWith('.productflow/baselines/'),
      '任务引用排除项或自引用，不能保存')
    return name
  }
  const map = new Map()
  function add(file, role, cases = ids, required = true) {
    validate(file)
    if (!map.has(file)) map.set(file,{file,roles:new Set(),cases:new Set(),required:false})
    const item = map.get(file)
    item.roles.add(role)
    for (const key of cases) item.cases.add(key)
    item.required ||= required
  }
  function target(file, cases) {
    validate(file)
    check(!file.startsWith('.productflow/') && !file.startsWith('.agents/'), '项目成果不能声明为框架方法包')
    add(file,'预计目标',cases,false)
  }
  add('AGENTS.md','规则')
  add(projectPath,'来源映射')
  add(folder+'/design.md','方案')
  if (refs.product) add(refs.product,'产品依据')
  const extra = [...new Set(include)].sort()
  for (const file of extra) add(file,'显式依赖')
  const targets = record.targets ?? []
  check(Array.isArray(targets), 'targets 应为预计写入路径数组')
  for (const file of targets) target(file,ids)
  for (const c of record.cases) {
    check(typeof c.capability === 'string' && /^[\w-]+$/.test(c.capability), '缺少场景规格：'+c.id)
    const implementation = c.decisions?.implementation
    const decision = implementation && record.decisions.find(d=>d.id===implementation)
    check(!decision?.files || Array.isArray(decision.files),'实施路径格式错误')
    for (const file of decision?.files ?? []) target(file,[c.id])
    if (c.surfaces?.length) check(refs.design,'缺少设计映射：'+c.id)
    if (c.ia || c.surfaces?.length) check(refs.ia,'缺少 IA 映射：'+c.id)
    for (const q of c.quality ?? []) if (q.evidence) add(folder+'/evidence/'+q.evidence,'复测',[c.id])
    if (c.trial?.artifact) add(folder+'/evidence/'+c.trial.artifact,'隔离试验',[c.id])
    for (const r of c.trial?.results ?? []) if (r.artifact) add(folder+'/evidence/'+r.artifact,'隔离验证',[c.id])
  }
  check([...map.values()].some(row=>row.roles.has('预计目标')), '缺少预计目标：补充 targets 或实施决定 files；--include 不能授权写入')
  // facts() resolves structured JSON and rejects unknown/cyclic base and asset references.
  const resolved = facts(record,folder,item=>{
    const source = item.source
    const name = source === 'change:design.md' ? folder+'/design.md' :
      source?.startsWith('evidence:') ? folder+'/evidence/'+source.slice(9) : refs[source]
    check(typeof name === 'string','未映射的任务来源：'+item.id)
    validate(name)
    return {version:item.version}
  })
  for (const [key,view] of resolved.scenarios) {
    check(!view.issues.length,key+' 依赖未核实：'+view.issues.join('；'))
  }
  const users = dependencies(record,refs,folder,resolved.dependencies)
  for (const [name,keys] of users) {
    // A later result may point to an output already declared before work began.
    const planned = map.get(name)
    if (name.startsWith(folder+'/evidence/') && planned?.roles.has('预计目标') &&
      record.results.some(r=>folder+'/evidence/'+r.artifact===name)) {
      check([...keys].every(key=>planned.cases.has(key)), '验证范围扩大：'+name)
      check(inspect(name)?.isFile(), '缺少验证依据：'+name)
    } else add(name,'场景引用',keys)
  }
  for (const name of [...map.keys()]) {
    const parts = name.split('/')
    for (let i=1;i<parts.length;i++) {
      const rule = parts.slice(0,i).join('/')+'/AGENTS.md'
      if (inspect(rule)) add(rule,'局部规则',map.get(name).cases)
    }
  }
  if (refs.design?.toLowerCase().endsWith('.json') && users.has(refs.design)) {
    const index = jsonIndex(snapshot(validate(refs.design),{limit:524288})?.text ?? '',refs.design)
    add(index.source,'设计源',users.get(refs.design))
    if (index.approval) add(index.approval,'明确批准引用',users.get(refs.design))
  }
  const members = [...map.values()].sort((a,b)=>a.file<b.file?-1:a.file>b.file?1:0)
    .map(row=>({...row,roles:[...row.roles].sort(),cases:[...row.cases].sort()}))
  const scope = { policy:'task-v1', include:extra, members,
    claims:digest([record.abilities,record.paths,record.assets,
      record.cases.map(c=>[c.id,c.capability,c.revision,c.ability,c.flows,c.handoffs,c.surfaces,c.terminals])]) }
  if (previous) check(digest(previous)===digest(scope),'任务依赖或范围变化，先核实扩围、移除和原起点，不沿用旧批准')
  const sizes = new Map(), absent = []
  for (const {file,required,cases} of members) {
    const entry = inspect(file)
    check(entry || !required || previous, cases.join(',')+' 缺少必要输入：'+file)
    check(!entry || entry.isFile() && entry.nlink===1 && (entry.mode & 0o444), '目标不可核实：'+file)
    if (!entry) absent.push(file)
    sizes.set(file,entry?.size ?? 0)
  }
  return {scope, sizes, absent, design:refs.design, coverage:{...cost(sizes), files:Object.fromEntries(sizes), absent}}
}
