import fs from 'node:fs'
import { jsonIndex } from './design-index.js'
import { isDeepStrictEqual as equal } from 'node:util'
import { alias, check, digest, discover, excludedPath, inspect, relative, sensitive, snapshot, writable } from './workspace.js'
import { defaults, entry, locateEntry, managed, manifest, manifestPath, projectPath,
  blankProducts, releases, templates, validateGraph, version, unified, profiled } from './assets.js'

const json = value => JSON.stringify(value, null, 2) + '\n'
export const journal = '.productflow-txn'

export function validateSources(project, release = version) {
  check(project?.initialProfile === undefined || profiled(release) &&
    (project.initialProfile === 'full' || project.initialProfile === 'core' &&
      project.mode === 'adopt' && project.format === 2 && project.create?.length === 0), '项目接入档位无效')
  const legacy = project?.format === 1 && ['none','web'].includes(project.platform)
  check((legacy || (unified(release) && project?.format === 2 && !Object.hasOwn(project,'platform'))) &&
    ['bootstrap', 'adopt'].includes(project.mode) && project.sources &&
    typeof project.sources === 'object' && !Array.isArray(project.sources) &&
    Array.isArray(project.create) && new Set(project.create).size === project.create.length &&
    project.create.every(id => typeof id === 'string' && Object.hasOwn(defaults, id) &&
      project.sources[id] === defaults[id]), '项目映射格式无效，迁移需另行确认')
  const seen = new Set()
  for (const [id, file] of Object.entries(project.sources)) {
    check(Object.hasOwn(defaults, id) && (!legacy || id !== 'design' || project.platform === 'web'),
      `不适用的来源：${id}`)
    const key = alias(relative(file))
    check(!profiled(release) || !excludedPath(file), '禁止选择排除项')
    const index = !legacy && id === 'design' && key.endsWith('.json')
    check((key.endsWith('.md') || index) && !sensitive(key) && !/(^|\/)\.|(^|\/)agents\.md$|^openspec\//.test(key),
      `来源必须为独立的项目 Markdown 文档或设计 JSON 索引：${file}`)
    check(!seen.has(key), `来源别名冲突：${file}`)
    seen.add(key)
  }
}

function selection(options) {
  const bootstrap = options.mode === 'bootstrap'
  const sources = {}
  const create = []
  if (bootstrap) {
    check(!options.scope && !options.source, 'bootstrap 不指定存量来源或范围，请改用 adopt')
    create.push(...Object.keys(defaults))
  } else {
    check(options.scope && options.source?.length, '请显式选择 --scope 和 --source（无来源用 none）')
    const scope = options.scope.split(',')
    check(scope.includes('rules') && new Set(scope).size === scope.length,
      '范围需要包含 rules，按需增加 product,ia,design，不可重复')
    for (const id of scope) {
      if (id === 'rules') continue
      check(Object.hasOwn(defaults, id), `未知范围：${id}`)
      create.push(id)
    }
    if (!equal(options.source, ['none'])) {
      for (const pair of options.source) {
        const [id, file] = pair.split(/=(.*)/s)
        check(Object.hasOwn(defaults, id) && file && !sources[id] && !create.includes(id),
          `来源应为 product=路径、ia=路径 或 design=路径，不能同时新建：${pair}`)
        sources[id] = file
      }
    }
  }
  for (const id of create.sort()) sources[id] = defaults[id]
  const project = { format: 2, mode: options.mode, create, sources, initialProfile:options.profile ?? 'full' }
  validateSources(project)
  return project
}

// Reconstruct ownership from the shipped package, never from arbitrary manifest paths.
export function verify(release = version, missingSources, state = {}) {
  const project = JSON.parse(snapshot(projectPath)?.text ?? 'null')
  validateSources(project, release)
  const index = JSON.parse(snapshot(manifestPath)?.text ?? 'null')
  check(index?.format === 1 && index.version === release && releases.includes(release),
    '清单缺失或版本不兼容，请人工核对，不自动升级')
  check(index.dependencies, '缺少依赖声明')
  validateGraph(index.dependencies)
  const block = locateEntry(snapshot('AGENTS.md')?.text ?? '')
  check(block && block === entry(block.includes('\r\n') ? '\r\n' : '\n', release), 'AGENTS.md 托管区缺失或已修改')
  const profile = index.profile ?? 'full'
  check(profile !== 'core' || project.initialProfile === 'core', '轻接入来源不符')
  check(equal(index, manifest(project, block, release, profile)), '清单与方法包或来源映射不一致，请人工核对')
  state.profile = profile
  for (const asset of index.assets) {
    const current = snapshot(asset.file)
    if (missingSources && !current && asset.owner === 'project' && asset.id !== 'project') {
      missingSources.push(asset.file)
      continue
    }
    check(current, `引用缺失：${asset.file}`)
    if (asset.owner === 'managed' && !asset.block) {
      check(digest(current.text) === asset.hash, `托管内容漂移：${asset.file}，请人工核对`)
    }
  }
  return project
}

// Use the same preconditions and permission checks for installation and upgrades.
export function plannedWrite(file, text, before, readOnly = false) {
  check(equal(snapshot(file), before), `文件已存在或发生变化：${file}，请改用来源映射或人工处理`)
  let parent = null
  if (!readOnly) {
    try { parent = writable(file, before) }
    catch (error) {
      error.writeDenied = true
      error.message = '写权限不足或无法核实：' + file + '；' + error.message
      throw error
    }
  }
  return { file, before, after: { text, mode: before?.mode ?? 0o644 }, parent }
}

function inventory(info) {
  const refs = {}
  for (const file of ['AGENTS.md', ...Object.values(defaults), 'openspec/config.yaml', 'openspec/config.yml']) {
    refs[file] = digest(snapshot(file))
  }
  return digest({ info, refs })
}

export function plan(options) {
  check(!options.profile || ['core','full'].includes(options.profile), '未知档位')
  check(options.platform === undefined, '请移除 --platform，重新运行 productflow init 预览；终端按任务确认')
  check(!inspect(journal), '存在未完成事务，请先运行 doctor 和 recover')
  const info = discover()
  if (!options.mode) {
    if (inspect(manifestPath) && !options.review && !options.scope && !options.source) {
      const report = doctor()
      check(report.installation === '已安装', report.next)
      check(!options.profile || options.profile === report.profile, '不能通过 init 改档，请预览 upgrade')
      return { ...report, action: report.version === version ? 'unchanged' : 'diagnosis' }
    }
    const empty = fs.readdirSync('.').every(f => f === '.git')
    options = { ...options, mode: empty ? 'bootstrap' : 'adopt' }
  }
  const review = inventory(info)
  if (options.mode === 'adopt' && !options.review) {
    check(!options.apply, '请先只读盘点，再用 --review 选择来源和范围')
    const issues = []
    for (const [id, file] of Object.entries(defaults)) {
      if (inspect(file)) continue
      const role = {product:'产品说明候选',ia:'IA',design:'设计索引'}[id]
      const group = info.groups.find(g=>g.role===role)
      issues.push(id+'：'+(group ? group.next+' '+group.examples.join('、') :
        '未定位明确入口；先核对现有资料，不强制重建'))
    }
    if (info.rules.length) issues.push('已有本地规则，请核对冲突、例外及权限')
    if (inspect(manifestPath)) issues.push('已有安装，请先用 doctor 核对')
    else {
      try {
        if (locateEntry(snapshot('AGENTS.md')?.text ?? '')) issues.push('冲突：未登记的 AGENTS.md 托管区')
      } catch (error) {
        issues.push('冲突：' + error.message)
      }
      for (const file of [projectPath, ...Object.keys(managed())]) {
        try {
          if (inspect(file)) issues.push(`潜在冲突：未登记的 ${file}`)
        } catch (error) {
          issues.push(error.message)
        }
      }
    }
    return { action: 'inventory', info, issues, review,
      next: '请核对改动归属和可信来源，再传 --review <摘要> --scope rules[,ia,…] --source product=路径 或 --source none' }
  }
  check(options.mode === 'adopt' || !options.review, '仅 adopt 使用 --review')
  const project = selection(options)
  const profile = project.initialProfile
  if (inspect(manifestPath)) {
    const state = {}
    const installed = verify(version, undefined, state)
    const {initialProfile, ...original} = installed
    const {initialProfile:requested, ...selection} = project
    check((!options.profile || state.profile === requested) && equal(original, selection), '现有安装与所选范围不同，不自动改配或覆盖')
    return { action: 'unchanged', info, version, project:installed, profile:state.profile, changes: [] }
  }
  if (project.mode === 'adopt') {
    check(options.review === review, '盘点已变化，计划过期，请重新只读执行 init --mode adopt')
  } else {
    const unknown = fs.readdirSync('.').filter(f => !['.git', 'AGENTS.md', '.gitignore', '.DS_Store'].includes(f))
    check(!unknown.length, `发现存量内容 ${unknown.join(', ')}，请先 init --mode adopt`)
  }

  const changes = []
  const refs = {}
  const items = []
  function add(file, text, old = null) {
    const change = plannedWrite(file, text, old, options.readOnly)
    const { before, after } = change
    changes.push(change)
    items.push({ file, action: before ? '追加托管区' : '创建', mode: after.mode.toString(8),
      addition: text.slice(before?.text.length ?? 0) })
  }
  const original = snapshot('AGENTS.md', { limit: 1024 * 1024 })
  const text = original?.text ?? ''
  check(!locateEntry(text), '存在未登记 AGENTS.md 区块，请人工核对')
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const block = entry(eol)
  add('AGENTS.md', text + (text && !text.endsWith('\n') ? eol : '') + block + eol, original)
  const files = managed(undefined,version,profile)
  for (const [file, body] of Object.entries(files)) add(file, body)
  add(projectPath, json(project))
  for (const [id, file] of Object.entries(project.sources)) {
    if (project.create.includes(id)) add(file, templates[id])
    else {
      const ref = snapshot(file)
      check(ref, `来源不存在：${file}`)
      refs[file] = digest(ref)
      const index = id === 'design' && file.toLowerCase().endsWith('.json') ? jsonIndex(ref.text, file) : undefined
      items.push({ file, action: '复用', source: id, index })
    }
  }
  items.push({ file: 'openspec/', action: '跳过：项目所有' })
  add(manifestPath, json(manifest(project, block, version, profile)))
  const core = Object.keys(managed(undefined,version,'core'))
  const full = Object.keys(managed())
  const shared = items.filter(i=>!Object.hasOwn(files,i.file)).map(({file,action})=>({file,action}))
  const profiles = {
    shared,
    walk:{writes:0, capability:'仅核读和估算'},
    core:{managed:core, deferred:full.filter(file=>!core.includes(file)), capability:'登记来源；保存起点、实施、签收前需补齐', eligible:project.mode==='adopt' && !project.create.length},
    full:{managed:full, capability:'完整方法，不代表批准'}
  }
  const token = options.readOnly ? undefined : digest({ review, project, version, changes, refs })
  return { action: 'preview', info, version, project, profile, profiles, items, changes, refs, token,
    permission: '仅写入列出的项目文件、缺失父目录、同目录临时文件和 .productflow-txn/；不暂存',
    recovery: '失败自动逆序恢复；中断后运行 recover 预览，冲突保留现场和恢复依据' }
}

export function doctor(change) {
  const info = discover(change)
  const result = { info, installation: '未安装', reasonCode:'absent', documentation: '未核实',
    baseline: '未确认：需人工核对范围和决定', implementation: '阻塞：未核验任务授权与前置条件',
    next: '未安装；先用 productflow estimate 核对范围，接入前运行 init --read-only' }
  try {
    if (inspect(journal)) {
      return { ...result, reasonCode:'transaction', installation: '阻塞：存在事务', next: '确认没有其他写入后运行 recover 查看恢复计划' }
    }
    if (!inspect(manifestPath)) {
      if (inspect(projectPath) || locateEntry(snapshot('AGENTS.md',{limit:1048576})?.text ?? '') ||
          Object.keys(managed()).some(file=>inspect(file))) {
        return {...result,reasonCode:'partial', installation:'阻塞：残缺安装',next:'核对未登记的托管入口、映射与清单，勿覆盖'}
      }
      return result
    }
    const release = JSON.parse(snapshot(manifestPath).text).version
    if (!inspect(projectPath)) return {...result,reasonCode:'partial',installation:'阻塞：残缺安装',
      next:'缺少项目映射，请核对安装记录，勿重装覆盖'}
    const missingSources = []
    const state = {}
    const project = verify(release, missingSources, state)
    const product = project.sources.product
    const body = product && snapshot(product)?.text.trim()
    const populated = body && !blankProducts.has(body) && body.split('\n')
      .some(line => line.trim() && !/^(#|待确认)/.test(line.trim()))
    let design
    if (project.sources.design?.toLowerCase().endsWith('.json')) {
      try { design = jsonIndex(snapshot(project.sources.design)?.text ?? '', project.sources.design) }
      catch (error) { design = { status: '待复核：' + error.message } }
    }
    const reasonCode = missingSources.length ? 'broken-source' : release !== version ? 'legacy' :
      state.profile === 'core' ? 'core' : 'ready'
    return { ...result, ...state, reasonCode, installation: '已安装', version: release, project, missingSources, design,
      documentation: populated ? '已有内容，需核实建档范围' : '未建档',
      next: missingSources.length ? '项目来源断链：' + missingSources.join('、') :
        release !== version ? '旧版安装仅诊断，可用 upgrade --read-only 预览，不自动升级' :
        state.profile === 'core' ? '轻接入仅核读；用 upgrade --profile full --read-only 比较补齐范围' :
        populated ? '核实产品范围、批准来源和任务前置条件' : '补充目标用户、问题、范围与非目标' }
  } catch (error) {
    const restricted = ['EPERM','EACCES','ERR_ACCESS_DENIED'].includes(error.code) || /不可读/.test(error.message)
    return { ...result, reasonCode:restricted?'unknown':'damaged', installation: '阻塞：安装异常',
      next: restricted ? '安装状态未知，请先核对读取权限' : error instanceof SyntaxError ? '安装记录格式异常' : error.message }
  }
}
