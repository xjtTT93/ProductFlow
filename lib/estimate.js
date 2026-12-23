import { check, cost, digest, excludedPath, inspect, relative, snapshot, limits } from './workspace.js'
import { jsonIndex } from './design-index.js'
import { doctor, validateSources } from './plan.js'
import { resolveTask } from './task-scope.js'
import { suggest } from './suggest.js'

// One metadata row per path. A missing input never becomes a zero-byte target.
function measure(rows, gaps) {
  const sizes = new Map(), absent = [], members = []
  for (const [file, roles] of rows) {
    const item = inspect(file)
    if (!item && roles.size === 1 && roles.has('预计目标')) absent.push(file)
    else if (!item) gaps.push('缺失：'+file)
    else if (!item.isFile() || item.nlink !== 1 || !(item.mode & 0o444) || (item.mode & 0o7000)) gaps.push('不可核实：'+file)
    else sizes.set(file,item.size)
    members.push({file,roles:[...roles],bytes:sizes.get(file)})
  }
  if (!rows.size) gaps.push('范围未知')
  const totals = cost(sizes,!!gaps.length)
  if (!rows.size) Object.assign(totals,{bytes:null,count:null,estimate:'范围未知，不按零成本处理'})
  return {...totals,overBudget:totals.overBudget || rows.size>limits.count,members,absent,gaps,
    excluded:'未列出的依赖和未来写入大小未核实'}
}

const patterns = [
  [/状态|转换|state transition/i,['业务规则','UX 状态转换']],
  [/失败|恢复|重试|返回|retry/i,['UX 恢复']],
  [/导航|层级|sitemap/i,['IA 线索']],
  [/设计说明|design.notes|视觉|布局/i,['UI 说明']],
  [/config|配置/i,['验证配置']], [/preparation|准备/i,['验证准备']],
  [/summary|outcome|测试结果|实测/i,['结果线索']],
  [/约束|范围|非目标|交付/i,['产品边界']]
]

// No document excerpts: only structural locations and tentative roles leave this function.
export function reviewSources(info, members) {
  const assets = new Map(info.assets.map(a=>[a.file,a]))
  let remaining = 1024*1024
  return members.map(({file,roles,cases})=>{
    const asset = assets.get(file)
    const row = {file,roles,cases,lifecycle:asset?.lifecycle ?? '未知',hints:[],
      boundary:'候选；不证明完整 IA、正式批准或同状态实测'}
    const hints = new Map()
    function classify(value, location) {
      for (const [pattern,uses] of patterns) if (pattern.test(value)) {
        for (const use of uses) if (!hints.has(use)) hints.set(use,location)
      }
    }
    try {
      if (excludedPath(file)) return {...row,status:'排除项'}
      const item = inspect(file)
      if (!item) return {...row,status:roles.length===1 && roles[0]==='预计目标'?'预计新增':'缺失'}
      if (!item.isFile() || !(item.mode & 0o444) || item.nlink !== 1) return {...row,status:'不可读'}
      if (/\.(png|webp|jpe?g)$/i.test(file)) hints.set('截图线索','路径')
      if (asset && !['待分类','实测线索','任务路径'].includes(asset.role)) hints.set(asset.role,'路径')
      classify(file,'路径')
      if (/\.(md|json)$/i.test(file)) {
        if (item.size > Math.min(remaining,262144)) return {...row,status:'读取预算不足'}
        remaining -= item.size
        const {text} = snapshot(file,{limit:item.size})
        row.observed = digest(text)
        row.readBytes = item.size
        if (/\.md$/i.test(file)) {
          text.split(/\r?\n/).forEach((line,i)=>{
            if (/^\s*(#|\|)/.test(line)) classify(line,'L'+(i+1))
          })
        } else {
          const data = JSON.parse(text)
          if (data && typeof data === 'object') Object.keys(data).slice(0,128).forEach((k,i)=>classify(k,'顶层字段 '+(i+1)))
        }
      }
      row.hints = Array.from(hints,([use,location])=>({use,location}))
      row.status = hints.size ? '待核读' : '用途未知'
    } catch (error) { row.status = error instanceof SyntaxError ? '结构未知' : '不可读' }
    return row
  })
}

export function estimate({change,source=[],include=[],target=[],suggest:guided=false}) {
  check(!change || /^[a-zA-Z0-9][\w-]*$/.test(change) && change!=='archive','变更标识无效')
  check(source.length<=1 && (!source.length || source[0].startsWith('design=')), '仅接受一个 design=清单')
  check(include.length+target.length<=1000,'手选范围过大')
  const state = doctor(change)
  const {info,project} = state
  const design = new Map(), task = new Map(), gaps = [], unknown = []
  function add(map,file,role) {
    check(!excludedPath(relative(file)) && !file.startsWith('.productflow/baselines/'),'引用排除项')
    if (!map.has(file)) map.set(file,new Set())
    map.get(file).add(role)
  }
  const evidence = change && 'openspec/changes/'+change+'/evidence/productflow.json'
  let resolved
  if (evidence && inspect(evidence)) {
    if (state.reasonCode==='ready') {
      try { resolved = resolveTask(change,project,include) }
      catch { gaps.push('任务记录或必要依赖无效，不能改用手选代替') }
    } else gaps.push('发现任务记录，但当前安装状态不支持核验')
  }
  const mapped = project?.sources.design ?? resolved?.design
  const file = source[0]?.slice(7) ?? mapped
  let index
  if (file !== undefined) {
    validateSources({format:2,mode:'adopt',create:[],sources:{design:file}})
    check(!mapped || mapped===file,'设计来源与映射冲突')
    add(design,file,'选定设计入口')
    if (/\.json$/i.test(file)) {
      try {
        index = jsonIndex(snapshot(file,{limit:524288})?.text ?? '',file)
        add(design,index.source,'设计源')
        if (index.approval) add(design,index.approval,'明确批准引用')
      } catch { unknown.push('无法安全解析清单或依赖，请核对原件') }
    } else unknown.push('文本入口需人工核对依赖')
  }
  let taskCost
  if (resolved) {
    check(!target.length,'已有任务以记录中的预计目标为准')
    taskCost = {...resolved.coverage,members:resolved.scope.members,gaps:['动态依赖需人工核对'],excluded:'声明范围以外未验'}
    if (source.length && !taskCost.members.some(m=>m.file===file)) taskCost.gaps.push('额外设计列不在任务声明内')
  } else {
    for (const path of include) add(task,path,'显式依赖')
    for (const path of target) add(task,path,'预计目标')
    if (source.length) {
      for (const [path,roles] of design) for (const role of roles) add(task,path,role)
      gaps.push(...unknown)
    }
    gaps.push('仅手选，未核实任务记录和动态依赖')
    taskCost = measure(task,gaps)
  }
  const ranges = {full:{...info.coverage,excluded:info.scan.excluded,basis:'全量可见文件，排除已保存起点和本任务记录'},
    design:measure(design,unknown),task:taskCost}
  const next = {ready:'核对依赖与未覆盖范围；本次未保存起点',
    absent:'未安装；先核对手选范围，如需接入再运行 init --read-only'}
  const review = reviewSources(info,taskCost.members)
  const suggestion = guided ? suggest(state,change,[...include,...(source.length?[file]:[])],resolved?.scope.members) : undefined
  if (guided && suggestion.change && !change) {
    // Do not bypass the declared task parser when a unique change is inferred.
    const record = 'openspec/changes/'+suggestion.change+'/evidence/productflow.json'
    if (inspect(record)) suggestion.gaps.push('发现任务记录，需显式 --change 核实声明，不以候选替代')
  }
  if (guided && gaps.length) suggestion.gaps.push(...gaps.filter(g=>!g.startsWith('仅手选') && g!=='范围未知'))
  return {...state,action:'estimate',ranges,index,reviewSources:review,suggestion,
    reviewBytes:review.reduce((n,r)=>n+(r.readBytes ?? 0),0),
    next:next[state.reasonCode] ?? state.next}
}
