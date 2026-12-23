import path from 'node:path'
import { cost, excludedPath, inspect, relative, scanFiles, snapshot } from './workspace.js'

const limits = { files:80, depth:4, bytes:1048576, perFile:131072, edges:400 }
const code = /\.[cm]?[jt]sx?$/i
const testFile = /(^|\/)(__tests__|tests?)\/|\.(test|spec)\./i
const stem = file => path.basename(file).replace(/\.(?:test\.|spec\.)?[cm]?[jt]sx?$/i,'')

// Candidate graph only. Never feed inferred members to resolveTask or an apply plan.
export function suggest(state, change, anchors, declared) {
  const scan = scanFiles()
  const gaps = new Set(['运行时依赖、共享调用方与实际覆盖仍需核对'])
  if (scan.incomplete || scan.stamp !== state.info.scan.stamp) gaps.add('遍历不完整或现场变化，请重新核对')
  const visible = new Set(scan.files.filter(f=>!/(^|\/)\./.test(f) && !excludedPath(f)))
  const changes = new Set([...visible].map(f=>f.match(/^openspec\/changes\/([\w-]+)\//)?.[1])
    .filter(id=>id && id!=='archive'))
  const rows = new Map(), sizes = new Map(), queue = [], tests = new Map()
  let bytes = 0, edges = 0
  for (const file of visible) if (code.test(file) && testFile.test(file)) {
    const name = stem(file)
    if (!tests.has(name)) tests.set(name,[])
    tests.get(name).push(file)
  }
  function offer(file, reason, depth=0, from) {
    if (++edges>limits.edges || depth>limits.depth) return gaps.add('引用数量或深度达到上限')
    if (!visible.has(file)) return gaps.add('存在缺失或排除的引用')
    if (!rows.has(file)) {
      if (rows.size>=limits.files) return gaps.add('候选数量达到上限')
      try {
        const item = inspect(relative(file))
        if (!item?.isFile() || item.nlink!==1 || !(item.mode & 0o444) || item.mode & 0o7000) throw Error()
        sizes.set(file,item.size)
      } catch { return gaps.add('路径不安全或不可核实') }
      const role = testFile.test(file) ? '测试候选' : code.test(file) ? '可能实现点' :
        /approval\.json$/i.test(file) ? '批准候选' : /validation|screenshots|exports/i.test(file) ? '验证线索' : '参考原件'
      rows.set(file,{file,role,reasons:[]})
      queue.push({file,depth})
    }
    const reasons = rows.get(file).reasons
    if (!reasons.some(r=>r.reason===reason && r.from===from)) reasons.push({reason,from})
  }
  if (!change && !anchors.length) {
    if (scan.incomplete || scan.stamp!==state.info.scan.stamp) gaps.add('盘点不完整，不自动选择变更')
    else if (changes.size===1) change = [...changes][0]
    else gaps.add(changes.size ? '多个变更，请先明确一个任务' : '请提供任务锚点')
  }
  if (change && !changes.has(change)) gaps.add('未定位活动变更')
  if (change && changes.has(change)) {
    const folder = 'openspec/changes/'+change+'/'
    for (const file of visible) if (file.startsWith(folder) &&
      /^(proposal\.md|tasks\.md|design\.md|specs\/[^/]+\/spec\.md)$/.test(file.slice(folder.length))) offer(file,'变更依据')
  }
  for (const file of anchors) offer(file,'指定锚点')
  for (const member of declared ?? []) if (visible.has(member.file)) offer(member.file,'原声明')
  if (rows.size) {
    for (const file of ['AGENTS.md','README.md']) if (visible.has(file)) offer(file,'项目入口')
    for (const file of Object.values(state.project?.sources ?? {})) offer(file,'已选来源')
  }
  for (const {file,depth} of queue) {
    if (edges>=limits.edges) { gaps.add('引用数量达到上限'); break }
    if (!code.test(file) && !/\.md$/i.test(file) && !/\.json$/i.test(file)) continue
    const budget = Math.min(limits.perFile,limits.bytes-bytes)
    if (sizes.get(file)>budget) { gaps.add('读取预算不足'); continue }
    let text
    try {
      text = snapshot(file,{limit:budget}).text
      bytes += Buffer.byteLength(text)
    } catch { gaps.add('引用不可读取'); continue }
    const link = (ref,reason,root=false) => {
      if (!ref || ref.length>512 || /[:\\?#\x00-\x1f]|^\//.test(ref) || excludedPath(ref) ||
          ref.split('/').some(p=>p.startsWith('.') && p!=='.' && p!=='..')) {
        gaps.add('未追踪外部或受限引用'); return
      }
      const name = path.join(root?'.':path.dirname(file),ref)
      const names = reason==='静态导入' ? [name,...['.ts','.tsx','.js','.jsx','.mjs'].flatMap(ext=>[name+ext,name+'/index'+ext])] : [name]
      const hits = names.filter(n=>visible.has(n))
      if (hits.length!==1) gaps.add('引用断链、越界或多解')
      else offer(hits[0],reason,depth+1,file)
    }
    if (code.test(file)) {
      if (!testFile.test(file)) for (const test of tests.get(stem(file)) ?? []) {
        offer(test,'同名测试待核',depth+1,file)
        if (edges>limits.edges) break
      }
      if (/\b(import|require)\s*\(/.test(text)) gaps.add('动态导入需人工核对')
      for (const m of text.matchAll(/\b(?:from|import)\s*['"](\.[^'"\n]+)['"]/g)) link(m[1],'静态导入')
    } else if (/\.md$/i.test(file)) {
      for (const m of text.matchAll(/\]\(([^)\s]+)\)|\x60([\w./-]+\.\w+)\x60/g)) {
        if (m[1]?.startsWith('#')) continue
        link(m[1]?.split('#')[0] ?? m[2],'文档引用',!!m[2] && visible.has(m[2]))
      }
    } else {
      try {
        const data = JSON.parse(text)
        if (Array.isArray(data?.roots) && typeof data.source==='string') {
          link(data.source,'设计源')
          if (typeof data.approvalFile==='string') link(data.approvalFile,'明确批准引用')
          const adjacent = path.join(path.dirname(file),'approval.json')
          if (visible.has(adjacent)) offer(adjacent,'同目录线索，需核实',depth+1,file)
        }
      } catch { gaps.add('结构未知') }
    }
  }
  const coverage = cost(sizes,true)
  if (!rows.size) Object.assign(coverage,{bytes:null,count:null,estimate:'范围未知'})
  return {change, candidates:[...rows.values()], coverage, gaps:[...gaps],
    readBytes:bytes,limits, boundary:'候选下界，不改变任务范围、决定或写入授权'}
}
