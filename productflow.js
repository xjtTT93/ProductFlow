#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { check, enterRoot } from './lib/workspace.js'
import { doctor, plan } from './lib/plan.js'
import { upgradePlan } from './lib/upgrade.js'
import { apply, recover } from './lib/transaction.js'
import { withChanges } from './lib/change-doctor.js'
import { baselinePlan } from './lib/file-baseline.js'
import { estimate, reviewSources } from './lib/estimate.js'

const usage = `ProductFlow · 本地项目接入
  productflow init [--mode bootstrap|adopt]
  productflow init --mode adopt
  productflow init --mode adopt --review 摘要 --scope rules[,product,ia,design] --source none|product=路径
  productflow doctor [--change 变更标识]
  productflow baseline --change 变更标识 [--task-scope [--include 项目文件]]
  productflow estimate [--suggest] [--change 标识] [--source design=清单] [--include 输入] [--target 预计目标]
  productflow upgrade [--profile full]
  productflow recover

默认只读。--root 选择项目根（Git 可选），--json 输出结构化结果。--source 可重复。
adopt 可显式 --profile core 仅登记和交接；默认 full。estimate 只读，--include 与 --target 可重复。
init、baseline、upgrade 可加 --read-only 仅比较，不探测写权，不生成应用令牌。
init、baseline、upgrade 和 recover 预览后，在同一命令后追加 --apply 计划摘要 才执行。`

function run() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      root: { type: 'string' }, mode: { type: 'string' }, review: { type: 'string' },
      platform: { type: 'string' }, scope: { type: 'string' },
      'read-only': { type: 'boolean' }, 'task-scope': { type:'boolean' },
      include: { type:'string', multiple:true },
      suggest: {type:'boolean'},
      profile:{type:'string'}, target:{type:'string',multiple:true},
      source: { type: 'string', multiple: true }, apply: { type: 'string' },
      change: { type: 'string' }, json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' }
    }
  })
  if (values.help) return console.log(usage)
  const [cmd] = positionals
  check(positionals.length === 1 && ['doctor', 'init', 'baseline', 'upgrade', 'recover','estimate'].includes(cmd), usage)
  const { root = '.', json, apply: token, change, 'read-only': readOnly,
    'task-scope': taskScope, include, ...options } = values
  check(!readOnly || (token === undefined && ['init','baseline','upgrade'].includes(cmd)),
    '--read-only 仅用于 init、baseline 或 upgrade 的比较，不能与 --apply 合用')
  check((!taskScope || cmd === 'baseline') && (!include || taskScope || cmd==='estimate'), '--include 需使用 baseline --task-scope 或 estimate')
  check(change === undefined || (['doctor','baseline','estimate'].includes(cmd) && change.length), usage)
  check(options.profile===undefined || ['core','full'].includes(options.profile),'未知档位')
  check(!options.target || cmd==='estimate',usage)
  check(!options.suggest || cmd==='estimate',usage)
  if (cmd === 'init') check([undefined,'bootstrap', 'adopt'].includes(options.mode), usage)
  else if (cmd==='estimate') check(token===undefined && Object.keys(options).every(k=>['source','target','suggest'].includes(k)),usage)
  else if (cmd==='upgrade') check(Object.keys(options).every(k=>k==='profile'),usage)
  else check(!Object.keys(options).length && (cmd !== 'doctor' || token === undefined), usage)
  enterRoot(root)
  let result
  if (cmd==='estimate') result = estimate(values)
  if (cmd === 'doctor') result = withChanges(doctor(change), change)
  if (cmd === 'recover') result = recover(token)
  if (cmd === 'init' || cmd === 'upgrade' || cmd === 'baseline') {
    const prepare = only => cmd === 'upgrade' ? upgradePlan(only,options.profile) :
      cmd === 'baseline' ? baselinePlan(change,{readOnly:only,taskScope,include}) : plan({...values,readOnly:only})
    let preview
    try { preview = prepare(readOnly) } catch (error) {
      if (readOnly || !error.writeDenied) throw error
      preview = { ...prepare(true), action:'blocked', next:error.message }
    }
    if (preview.action === 'blocked') process.exitCode = 1
    if (token !== undefined && preview.action === 'preview') result = apply(preview, token)
    else {
      const { changes, refs, upgrade, ...publicPlan } = preview
      result = publicPlan
      if (readOnly && preview.action === 'preview') {
        result.action = 'diagnostic'
        result.next = '仅比较，写权限未验。如需写入，移除 --read-only 重新预览并核对授权'
      }
      if (readOnly || result.action === 'blocked') {
        delete result.token
        for (const item of result.items ?? []) delete item.addition
      }
    }
  }
  if (result.info) {
    if (result.project && !result.reviewSources && (cmd==='doctor' || cmd==='init')) {
      result.reviewSources = reviewSources(result.info,Object.entries(result.project.sources).map(([id,file])=>({file,roles:[id]})))
    }
    result.coverage ??= result.info.coverage
    result.canApply = result.action === 'preview' && !!result.token
    result.findings = [{status:'可继续', reason:'核对可见资料、任务路径和候选来源，不代表已批准'}]
    if (result.coverage.overBudget) result.findings.push({status:'超限', reason:'当前范围超过快照限制；用 estimate 比较范围，不省略必要证据'})
    if (result.coverage.incomplete) result.findings.push({status:'未验',reason:'遍历不完整，仅报告下界'})
    if (result.action === 'blocked' || result.reasonCode && result.reasonCode!=='ready') {
      result.findings.push({ status:'阻塞',reason:result.next })
    }
  }
  if (json) return console.log(JSON.stringify(result))
  if (result.suggestion) {
    const s = result.suggestion
    console.log('建议核对：',s.change ?? '指定原件',s.candidates.length,'项',s.coverage.bytes ?? '未知','字节',s.boundary)
    for (const item of s.candidates.slice(0,6)) console.log(item.role,item.file,item.reasons[0].reason)
    console.log('待核实：',s.gaps.join('；'),'详见 --json')
    console.log('状态：',result.reasonCode,'全量：',result.coverage.bytes,'字节',result.coverage.overBudget?'超限':'',
      s.coverage.overBudget?'候选已超限':'')
    return console.log('下一步：',result.next)
  }
  if (result.reasonCode) console.log('状态：',result.reasonCode)
  if (result.profile) console.log('档位：',result.profile,'→',result.toProfile ?? result.profile)
  if (result.profiles) console.log('零写入走查；轻接入托管',result.profiles.core.managed.length,'项，延后',
    result.profiles.core.deferred.length,'项；完整托管',result.profiles.full.managed.length,'项。明细见 --json')
  for (const [name,r] of Object.entries(result.ranges ?? {})) {
    console.log(name,r.count ?? '未知','文件',r.bytes ?? '未知','字节',r.overBudget?'超限':'',r.estimate,r.gaps ?? [],'预计新增',r.absent ?? [])
  }
  for (const row of result.reviewSources ?? []) console.log('核读：',row.file,row.status,row.hints)
  if (result.index) console.dir({clues:result.index.clues,evolution:result.index.evolution},{depth:6})
  for (const report of result.changes ?? []) {
    const s = report.summary
    if (s) console.log(report.id, '已完成：', s.completed, '受影响：', s.affected,
      '先确认：', s.question ?? report.next, '独立可做：', s.independent)
  }
  if (result.info) {
    const info = result.info
    console.log(result.action ?? '诊断', '可应用计划：', result.canApply, result.coverage.estimate,
      result.coverage.count, '文件', result.coverage.bytes, '字节', result.coverage.largest)
    for (const finding of result.findings) console.log(finding.status, finding.reason)
    if (result.boundary) console.log(result.boundary)
    for (const member of result.scope?.members ?? []) console.log('纳入：',member.file,member.roles,member.cases,
      result.coverage.absent.includes(member.file) ? '预计新增' : result.coverage.files[member.file]+' 字节')
    if (info.terminals.length) console.log('终端工程线索（非交付范围）：',info.terminals)
    for (const group of info.groups) console.log(group.role,group.counts,group.examples,group.next)
    console.log('文件盘点：', info.scan.count, '排除：', info.scan.excluded, info.scan.incomplete ? '扫描未完成' : '')
    if (info.kind === 'snapshot') console.log(info.root, '文件快照 ·', info.gitStatus, '历史未验')
    else console.log(`${info.root} · ${info.branch ?? '分离 HEAD'} · ${info.head ?? '尚无提交'}`)
    if (info.kind === 'git') console.log('暂存 / 未暂存 / 未跟踪：', info.staged, info.unstaged, info.untracked)
    console.log('规则：', info.rules, '候选明细见 --json')
    console.log(info.platformHint, info.roles)
    console.log('工具可见性：', info.toolStatus, info.openspec)
  }
  if (result.review) {
    for (const issue of result.issues) console.log(issue)
    console.log('盘点摘要：', result.review)
  }
  if (result.from) console.log(`方法包：${result.from} → ${result.version}`)
  if (result.adapters) console.log('适配器：', result.adapters.current, '→', result.adapters.target)
  if (result.preserved) console.log('项目所有，不迁移：', result.preserved)
  if (result.project) console.log(`方法包 ${result.version}，接入选择：`, result.project)
  if (result.origin) console.log('任务起点：', result.origin, result.file ?? result.files)
  if (result.installation) {
    if (result.design) console.log('设计索引：', result.design)
    console.log(`方法：${result.installation}；项目：${result.documentation}`)
    if (result.missingSources?.length) console.log('项目来源断链：', result.missingSources)
    console.log(`产品基线：${result.baseline}；当前实施：${result.implementation}`)
  }
  for (const report of result.changes ?? []) {
    if (report.summary) {
      const t = report.taskReview
      console.log('未完成：', t.unfinished, '关联待补：', t.unlinked, '验证待补：', t.verificationMissing, '待人决定：', t.awaitingDecision)
      console.log('已核对成果：', report.comparison.reviewed.map(r => r.file), '新增说明：', report.comparison.notes)
      if (report.comparison.scope) console.log(report.comparison.boundary,report.comparison.differences)
    }
    console.log(report.folder, report.next)
    if (report.notice) console.log(report.notice, '原格式就绪：', report.legacyReady)
    if (report.unassigned?.length) console.log('归属待核对：', report.unassigned)
    for (const row of report.cases) {
      if (row.previousG3) console.log('旧解析 G3（仅对照）：', row.previousG3.status, '本次：', row.gates[3].status)
      console.log(row.task, row.id, row.classification?.product, row.classification?.visual, row.next)
      if (row.work) {
        for (const link of row.preview.impactLinks.filter(l=>l.related.length)) console.log('反查：',link.link,link.related,link.basis)
        for (const issue of row.delivery?.issues ?? []) console.log('实现对账：',issue)
        console.log(row.work.mode, row.work.reason, '最小产物：', row.work.minimum,
          '复用：', row.work.reuse ?? '未知', '差异：', row.work.delta ?? '未知')
        for (const source of row.preview.origins) console.log('事实：', source.ref,
          source.file ?? report.file, source.target ?? source.pointer, source.observed ?? '未核实')
        for (const path of row.preview.paths) console.log('适用组合：', path.id, path.version,
          path.role, path.entry, '局部差异：', path.edits ?? [])
        for (const link of row.preview.handoffs) console.log('交接：', link.path, link.branch, link.action, link.to.id)
        for (const question of row.preview.journey?.questions ?? []) console.log('需走查：', question)
        for (const review of row.preview.reviews ?? []) console.log('联合复核：', review.gate, review.scope,
          review.observation, review.status, review.reason, '复测：', review.retest)
        console.log('正式实施前置：', row.canImplement, '正式验收前置：', row.canArchive)
      }
      if (row.trial) {
        const trial = row.trial
        console.log('候选：', trial.candidate, '隔离范围：', trial.scope, '构建：', trial.build, '产物：', trial.artifact ?? '未核实',
          '隔离许可：', trial.canExplore, trial.issue ?? '', '实际验证：',
          trial.actual.map(r => [r.test, r.environment, r.outcome]), '未验：', trial.unverified, '不授权外发')
      }
      if (row.question) console.log('先确认：', row.question)
      if (row.previous) console.log('上次位置（仅供对照）：', row.previous)
      for (const source of row.sources ?? []) {
        const key = (source.kind === '能力' ? 'ability:' : 'path:') + source.id + '@' + source.version
        console.log(source.kind, source.id, source.source, '引用 / 记录 / 现场：',
          source.expected, source.version, source.observed ?? '未核实', '使用场景：', report.trace[key])
      }
      for (const gate of row.gates ?? []) {
        if (gate.id === 'G3' && row.preview) console.log('画面复核（非覆盖结论）：', gate.quality?.length ? gate.quality : '未记录')
        console.log(gate.id, gate.name, gate.status, gate.reason)
        for (const part of gate.parts ?? []) console.log('  ', part.name, part.status, part.reason, part.refs)
      }
      if (row.reconciliation) {
        console.log('可见分支：', row.reconciliation.status, row.reconciliation.covered + '/' + row.reconciliation.required)
        for (const { ref, role, target } of row.requirements) {
          console.log('  ', ref, role, target ? [target.platform, target.page, target.state, target.viewport].join('/') : '不可见')
        }
        console.log('决定引用：', row.decisions, '验证引用：', row.evidence.map(e => [e.build, e.test, e.id]))
      }
      for (const s of row.surfaces ?? []) console.log('UI：', s.page, s.state, s.viewport, s.status,
        s.matches.map(a => a.source + '#' + a.object + '@' + a.version))
    }
  }
  for (const item of result.items ?? []) {
    if (item.index) console.log('设计索引：', item.index)
    console.log(item.action, item.file, item.mode ?? '', item.reason ?? '')
    if (item.diff) {
      console.log('从第', item.diff.line, '行起：')
      for (const line of item.diff.removed) console.log('- ' + line)
      for (const line of item.diff.added) console.log('+ ' + line)
    }
    if (item.addition && item.action === '追加托管区') console.log(item.addition.trimEnd())
  }
  if (result.permission) console.log(result.permission, result.recovery, '使用 --json 查看明细。')
  if (result.directories) console.log('仅移除本次创建且仍为空的目录：', result.directories)
  if (result.token) console.log('核对后在原命令后追加 --apply', result.token)
  if (result.action === 'unchanged') console.log('无变化，无需写入。')
  if (result.action === 'installed') console.log('已安装：', result.files)
  if (result.action === 'upgraded') console.log('已升级：', result.files)
  if (result.action === 'recovered') console.log('恢复完成。')
  if (result.next) console.log('下一步：', result.next)
}

try {
  run()
} catch (error) {
  const next = 'ProductFlow：' + (error instanceof SyntaxError ? '输入格式异常，请核对原件' : error.message)
  if (process.argv.includes('--json')) console.log(JSON.stringify({action:'blocked', canApply:false, next,
    findings:[{status:'阻塞', reason:next}]}))
  else console.error(next)
  process.exitCode = 1
}
