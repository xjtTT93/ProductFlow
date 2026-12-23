import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { spawnSync, execFileSync } from 'node:child_process'
import { entry, manifest, managed, manifestPath, projectPath } from '../lib/assets.js'
import { designIndex, jsonIndex } from '../lib/design-index.js'
import { baselinePlan } from '../lib/file-baseline.js'
import { estimate } from '../lib/estimate.js'
import { plan } from '../lib/plan.js'
import { verifyDiscovery } from '../fixtures/codex.mjs'
import { fileURLToPath } from 'node:url'

const cli = fileURLToPath(new URL('../productflow.js', import.meta.url))
function local(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-local-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const file = name => path.join(root, name)
  const put = (name, value) => {
    fs.mkdirSync(path.dirname(file(name)), {recursive:true})
    fs.writeFileSync(file(name), value)
  }
  const run = (args, failure, env = { ...process.env, PATH: '' }) => {
    const r = spawnSync(process.execPath, [cli,...args,'--json'], { cwd: root, encoding:'utf8', env })
    if (failure) {
      assert.notEqual(r.status, 0)
      assert.match(r.stderr + r.stdout, failure)
      return
    }
    assert.equal(r.status, 0, r.stderr || r.stdout)
    return JSON.parse(r.stdout)
  }
  const apply = args => run([...args,'--apply',run(args).token])
  return { root, file, put, run, apply }
}

test('D07–09 专项修订不跨状态，循环、多解、撤回和错版单独阻塞',t=>{
  const {root,put} = local(t)
  put('draft.pen','drawing')
  const cwd=process.cwd()
  try {
    process.chdir(root)
    const revision = {object:'new',version:'v2',platform:'ios',state:'busy',decision:'D2',replaces:{object:'old',version:'v2'}}
    const data = {source:'draft.pen',version:'v2',roots:['old','new','other'].map(id=>({id})),approval:revision}
    const index = ()=>jsonIndex(JSON.stringify(data),'catalog.json')
    const check = (object,state)=>designIndex(JSON.stringify(data),'catalog.json')(
      {source:'draft.pen',object,version:'v2',decision:object==='old'?'D1':'D2'},{platform:'ios',state})
    assert.match(check('old','busy'),/替代/)
    assert.equal(check('old','failed'),null)
    assert.equal(check('new','busy'),null)
    data.loadingOverlayApproval = {...revision,object:'other'}
    assert.match(index().evolution[0].status,/多个/)
    data.loadingOverlayApproval = {...revision,object:'old',replaces:{object:'new',version:'v2'}}
    assert.match(index().evolution[0].status,/循环/)
    delete data.loadingOverlayApproval
    for (const patch of [{status:'revoked'},{version:'v1'}]) {
      data.approval = {...revision,...patch}
      assert.match(check('new','busy'),/替代/)
      assert.match(check('old','busy'),/替代/)
    }
  } finally { process.chdir(cwd) }
})

test('D13–15 改名变更沿引用找实现与测试，不自动写入或改变范围',t=>{
  const {root,put,file,run,apply} = local(t)
  const dir = 'openspec/changes/reseat/'
  put(dir+'tasks.md','[交接](design.md)')
  put(dir+'design.md','`src/Seat.ts` [图](../../../ui/catalog.json) [外链](https://example.invalid/x)')
  put(dir+'specs/queue/spec.md','`src/Seat.ts`')
  put('src/Seat.ts',"import {q} from './queue'; import(variable)")
  put('src/queue.ts','export const q = 1')
  put('tests/Seat.test.ts',"import '../src/Seat'")
  put('ui/catalog.json',JSON.stringify({source:'next.pen',roots:[{id:'new'}]}))
  put('ui/next.pen','data')
  put('ui/approval.json','{}')
  put('unrelated.md','PRIVATE')
  put('.env','PRIVATE')
  fs.symlinkSync(file('unrelated.md'),file('alias.md'))
  const args = ['estimate','--suggest','--change','reseat']
  const before = fs.readdirSync(root,{recursive:true}).sort()
  const report = run(args)
  const {candidates,gaps,readBytes} = report.suggestion
  assert.equal(report.token,undefined)
  assert.equal(report.ranges.task.count,null)
  const wanted = [dir+'design.md',dir+'tasks.md',dir+'specs/queue/spec.md','src/Seat.ts','src/queue.ts',
    'tests/Seat.test.ts','ui/catalog.json','ui/next.pen','ui/approval.json']
  assert.deepEqual(candidates.map(c=>c.file).sort(),wanted.sort())
  assert.ok(candidates.find(c=>c.file==='src/Seat.ts').reasons.length>=2)
  assert.match(gaps.join(),/动态/)
  assert.doesNotMatch(JSON.stringify(report.suggestion),/PRIVATE|example.invalid/)
  assert.deepEqual(run(args).suggestion,report.suggestion)
  assert.deepEqual(fs.readdirSync(root,{recursive:true}).sort(),before)
  t.diagnostic(JSON.stringify({readBytes,count:candidates.length,manual:wanted.map(f=>'--include '+f).join(' ').length,suggest:args.join(' ').length}))
  put('openspec/changes/second/tasks.md','other')
  assert.match(run(['estimate','--suggest']).suggestion.gaps.join(),/多个变更/)
  put(dir+'tasks.md','[链接](../../../alias.md) [私密](../../../.env) [过大](../../../big.md)')
  put('big.md','X'.repeat(140000))
  assert.match(run(args).suggestion.gaps.join(),/预算/)
  put(dir+'evidence/productflow.json','{')
  apply(['init','--profile','core','--review',run(['init']).review,'--scope','rules','--source','none'])
  assert.equal(run(args).profile,'core')
  apply(['upgrade','--profile','full'])
  assert.match(run(args).ranges.task.gaps.join(),/无效/)
  run(['init','--suggest'],/ProductFlow/)
})

test('C01–03 只读多用途核读、配置不是结果、跨进程复核来源漂移', t=>{
  const {put,run,file} = local(t)
  const inputs = ['notes.md','archive/notes.md','validation/config.json','missing.md','unknown.json','locked.md']
  put(inputs[0],'# 状态转换\n| 失败 | 重试 |\n私人信息')
  put(inputs[1],'# 旧状态')
  put(inputs[2],'{"device":"private"}')
  put(inputs[4],'{')
  put(inputs[5],'不可读')
  fs.chmodSync(file(inputs[5]),0)
  const review = ()=>run(['estimate',...[...inputs,inputs[0]].flatMap(f=>['--include',f])]).reviewSources
  const rows = review()
  assert.equal(rows.length,inputs.length)
  assert.deepEqual(rows[0].hints.map(h=>h.use),['业务规则','UX 状态转换','UX 恢复'])
  assert.equal(rows[1].lifecycle,'存档')
  assert.deepEqual(rows[2].hints.map(h=>h.use),['验证配置'])
  assert.deepEqual(rows.slice(3).map(r=>r.status),['缺失','结构未知','不可读'])
  assert.doesNotMatch(JSON.stringify(rows),/私人信息|private/)
  assert.deepEqual(review(),rows)
  put(inputs[0],'# 返回')
  assert.notEqual(review()[0].observed,rows[0].observed)
})

test('C04–06 历史修订按节点核对，不继承版本或披露自由文本', t=>{
  const {put,run,root} = local(t)
  const design = {source:'base.pen',roots:[{id:'load'},{id:'retry'}],
    approval:{date:'2026-10-15',scope:'PRIVATE',userMessage:'PRIVATE'}}
  put('ui/catalog.json',JSON.stringify(design))
  put('ui/base.pen','binary')
  const args = ['estimate','--source','design=ui/catalog.json']
  const revision = {frames:['load','lost','retry','retry'],scope:'PRIVATE',status:'revoked'}
  put('ui/approval.json',JSON.stringify({version:'v1',external:'deferred',revisions:[revision]}))
  const result = run(args)
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE/)
  const [inline,base,patch] = result.index.clues
  assert.equal(inline.date,'2026-10-15')
  assert.ok(inline.fields.includes('scope'))
  assert.deepEqual(base.deferred,['external'])
  assert.equal(patch.version,undefined)
  assert.deepEqual(patch.frames.map(f=>f.status),['命中','缺失','歧义'])
  assert.equal(patch.status,'撤回或替代')
  const cwd = process.cwd()
  try {
    process.chdir(root)
    const read = ()=>designIndex(JSON.stringify(design),'ui/catalog.json')
    const asset = {source:'ui/base.pen',version:result.index.version,object:'load'}
    for (const status of ['revoked','deferred','replaced']) {
      put('ui/approval.json',JSON.stringify({revisions:[{frames:['load'],status}]}))
      assert.match(read()(asset),/冲突或失效/)
      assert.equal(read()({...asset,object:'retry'}),null)
    }
  } finally { process.chdir(cwd) }
  put('ui/approval.json','x'.repeat(524289))
  assert.equal(run(args).index.clues.at(-1).status,'不可核实')
  put('ui/catalog.json',JSON.stringify({...design,source:'../base.pen'}))
  assert.ok(run(args).ranges.design.incomplete)
})

test('C07–09 三列元数据去重、已知超限与未知并存，不生成授权', t=>{
  const {file,put,run} = local(t)
  const body = JSON.stringify({source:'s.pen',roots:[{id:'n'}]})
  put('ui/catalog.json',body)
  put('ui/s.pen','xyz')
  put('archive/a.png','abcde')
  put('other.bin','')
  fs.truncateSync(file('other.bin'),129*1024*1024)
  const r = run(['estimate','--source','design=ui/catalog.json','--include','archive/a.png',
    '--include','ui/s.pen','--target','later.js'])
  assert.equal(r.ranges.full.bytes,129*1024*1024+body.length+8)
  assert.equal(r.ranges.full.largestFile.file,'other.bin')
  assert.equal(r.ranges.design.bytes,body.length+3)
  assert.equal(r.ranges.task.bytes,body.length+8)
  assert.deepEqual(r.ranges.task.absent,['later.js'])
  assert.equal(r.token,undefined)
  const manual = run(['estimate','--include','other.bin']).ranges
  assert.ok(manual.task.incomplete && manual.task.overBudget && manual.design.incomplete)
  assert.equal(manual.design.bytes,null)
  run(['estimate','--include','.env'],/排除/)
  run(['estimate','--apply','x'],/ProductFlow/)
  fs.symlinkSync('other.bin',file('link'))
  run(['estimate','--include','link'],/链接/)
})

test('C10–12 零写入、轻接入、同版补齐中断恢复、冲突和重复', t=>{
  const {root,put,file,run,apply} = local(t)
  put('AGENTS.md','私有规则')
  put('source.md','产品')
  const args = ['init','--review',run(['init']).review,'--scope','rules','--source','product=source.md']
  const light = [...args,'--profile','core']
  const preview = run([...light,'--read-only'])
  const full = run([...args,'--read-only'])
  assert.ok(preview.items.length<full.items.length && preview.profiles.core.deferred.length)
  assert.deepEqual(fs.readdirSync(root).sort(),['AGENTS.md','source.md'])
  t.diagnostic('创建：core '+preview.items.filter(i=>i.action==='创建').length+' full '+full.items.filter(i=>i.action==='创建').length)
  apply(light)
  assert.equal(run(light).action,'unchanged')
  assert.equal(run(['upgrade']).action,'unchanged')
  assert.equal(run(['doctor']).profile,'core')
  const original = fs.readFileSync(file(manifestPath),'utf8')
  put(manifestPath,JSON.stringify({...JSON.parse(original),profile:'full'}))
  assert.equal(run(['doctor']).reasonCode,'damaged')
  run(['upgrade','--profile','full'],/适配器与来源版本组合未验证/)
  put(manifestPath,original)
  run(['baseline','--change','test','--read-only'],/轻接入/)
  const expand = ['upgrade','--profile','full']
  const stale = run(expand).token
  put('source.md','产品修订')
  run([...expand,'--apply',stale],/过期/)
  const conflict = preview.profiles.core.deferred[0]
  fs.mkdirSync(path.dirname(file(conflict)),{recursive:true})
  fs.symlinkSync(file('source.md'),file(conflict))
  run(expand,/冲突/)
  fs.unlinkSync(file(conflict))
  put(conflict,'私有')
  run(expand,/冲突/)
  fs.unlinkSync(file(conflict))
  interrupt(root,'expand',manifestPath)
  assert.equal(run(['doctor']).reasonCode,'transaction')
  assert.equal(apply(['recover']).action,'recovered')
  assert.equal(run(['doctor']).profile,'core')
  apply(expand)
  assert.equal(run(['doctor']).profile,'full')
  put('openspec/changes/sample/tasks.md','未登记')
  assert.equal(run(['doctor','--change','sample']).reasonCode,'missing-record')
  assert.equal(run(expand).action,'unchanged')
  run(['upgrade','--profile','core'],/降档/)
  assert.equal(fs.readFileSync(file('source.md'),'utf8'),'产品修订')
  assert.ok(fs.readFileSync(file('AGENTS.md'),'utf8').startsWith('私有规则'))
})

test('C12 轻接入补齐拒绝不可写目标，显式比较仍可执行', t=>{
  const {put,file,run,apply} = local(t)
  put('existing.md','原文')
  apply(['init','--review',run(['init']).review,'--scope','rules','--source','none','--profile','core'])
  fs.chmodSync(file('.productflow'),0o555)
  try {
    const args = ['upgrade','--profile','full']
    run(args,/冲突/)
    const compare = run([...args,'--read-only'])
    assert.equal(compare.action,'diagnostic')
    assert.equal(compare.token,undefined)
    assert.equal(run(['doctor']).profile,'core')
  } finally { fs.chmodSync(file('.productflow'),0o755) }
})

test('C13–15 未安装、残留、受限和损坏不能混报，下一步可执行', t=>{
  const {file,put,run,root} = local(t)
  put('openspec/changes/demo/tasks.md','旧任务')
  const args = ['doctor','--change','demo']
  const report = run(args)
  assert.equal(report.reasonCode,'absent')
  assert.match(report.next,/estimate/)
  assert.equal(run(['estimate']).action,'estimate')
  run(['baseline','--read-only','--task-scope','--change','demo'],/未安装.*estimate/)
  const text = execFileSync(process.execPath,[cli,...args],{cwd:root,encoding:'utf8'})
  assert.ok(text.includes(report.reasonCode) && text.includes(report.next))
  put(projectPath,'{}')
  assert.equal(run(args).reasonCode,'partial')
  put(manifestPath,'{')
  fs.chmodSync(file(manifestPath),0)
  assert.equal(run(args).reasonCode,'unknown')
  fs.chmodSync(file(manifestPath),0o644)
  assert.equal(run(args).reasonCode,'damaged')
})

test('B01/B07/B13 大目录仅估算，现行、存档和未建证据分列', t => {
  const {put,file,run} = local(t)
  for (let i=0;i<9;i++) {
    const name = 'docs/screenshots/'+i+'.png'
    put(name,'')
    fs.truncateSync(file(name),16*1024*1024)
  }
  put('design/archive/v1/design-manifest.json','{}')
  put('design/current/v2/design-manifest.json','{}')
  put('docs/sample-flow.md','流程')
  put('openspec/changes/demo/tasks.md','任务')
  const p = run(['init'])
  assert.ok(p.coverage.bytes > 128*1024*1024)
  assert.equal(p.coverage.overBudget,true)
  assert.equal(p.coverage.largest[0].path,'docs/screenshots')
  assert.deepEqual(p.info.assets.filter(a=>a.role==='设计索引').map(a=>a.lifecycle),['存档','现行线索'])
  const d = run(['doctor','--change','demo'])
  assert.ok(d.findings.some(f=>f.status==='可继续'))
  assert.match(d.next,/未找到记录/)
})

test('B12–15 只读比较无 token，写权受限仍能查差异，非法调用返回 JSON', t => {
  const {root,run,file} = local(t)
  fs.chmodSync(root,0o555)
  try {
    const result = run(['init','--read-only'])
    assert.equal(result.action,'diagnostic')
    assert.equal(result.canApply,false)
    assert.ok(!result.token && result.items.length > 0)
    const text = execFileSync(process.execPath,[cli,'init','--read-only'],{cwd:root,encoding:'utf8'})
    assert.ok(text.includes(result.action) && text.includes(result.next) && text.includes(result.findings[0].reason))
    assert.ok(!text.includes('核对后在原命令后追加'))
    for(const args of [['init'],['init','--read-only','--apply','invalid'],['init','--bad']]) {
      const r = spawnSync(process.execPath,[cli,...args,'--json'],{cwd:root,encoding:'utf8'})
      assert.notEqual(r.status,0)
      const report = JSON.parse(r.stdout)
      assert.ok(!report.token && report.next)
      if(args.length===1) assert.ok(report.items.length)
    }
    assert.ok(!fs.existsSync(file('.productflow-txn')))
  } finally {fs.chmodSync(root,0o700)}
})

test('B01–03/B12 统计读取与写权探测，任务外截图不打开', t => {
  const {root,put,file,apply} = local(t)
  apply(['init'])
  const dir = 'openspec/changes/demo/'
  for (const name of ['proposal.md','tasks.md','design.md','specs/pick/spec.md']) put(dir+name,'demo')
  const record = {format:3,cases:[{id:'one',capability:'pick',revision:'v1',impact:{behavior:'none'}}],
    targets:['new.js'],paths:[],abilities:[],decisions:[],results:[]}
  put(dir+'evidence/productflow.json',JSON.stringify(record))
  for (let i=0;i<9;i++) {
    const name='docs/screenshots/'+i+'.png'
    put(name,'')
    fs.truncateSync(file(name),16*1024*1024)
  }
  const cwd = process.cwd()
  const {openSync,accessSync} = fs
  const opened = []
  let probes = 0
  try {
    process.chdir(root)
    fs.openSync = (name,...args) => {
      if (String(name).includes('screenshots')) opened.push(name)
      return openSync(name,...args)
    }
    fs.accessSync = (name,mode) => {
      if (mode & fs.constants.W_OK) probes++
      return accessSync(name,mode)
    }
    assert.ok(plan({readOnly:true}).info.coverage.overBudget)
    assert.ok(baselinePlan('demo',{readOnly:true}).coverage.overBudget)
    const opts = {taskScope:true,readOnly:true}
    const p = baselinePlan('demo',opts)
    const simulated = estimate({change:'demo'})
    t.diagnostic('结构核读字节 '+simulated.reviewBytes)
    assert.deepEqual(simulated.ranges.task.members,p.scope.members)
    assert.equal(simulated.ranges.task.bytes,p.coverage.bytes)
    assert.deepEqual(opened,[])
    const ref = 'docs/screenshots/1.png'
    const withImage = baselinePlan('demo',{...opts,include:[ref,ref]})
    assert.deepEqual(opened,[ref])
    assert.equal(probes,0)
    t.diagnostic(JSON.stringify({whole:p.info.coverage.bytes,task:p.coverage.bytes,
      withImage:withImage.coverage.bytes,opened,probes}))
  } finally {
    fs.openSync = openSync
    fs.accessSync = accessSync
    process.chdir(cwd)
  }
})

test('A01–03 无 Git 程序零参数预览，旧参数拒写，重复不重装', t => {
  const {root, file, run, apply} = local(t)
  const p = run(['init'])
  assert.equal(p.project.mode, 'bootstrap')
  assert.equal('platform' in p.project, false)
  assert.equal(p.info.kind, 'snapshot')
  run(['init','--platform','web'], /移除/)
  run(['init','--apply','old'], /过期/)
  assert.deepEqual(fs.readdirSync(root), [])
  assert.equal(apply(['init']).action, 'installed')
  assert.equal(run(['init']).action, 'unchanged')
  assert.equal(run(['upgrade']).action,'unchanged')
  assert.equal(run(['doctor']).installation,'已安装')
  assert.ok(fs.existsSync(file('.productflow/checks/visual.mjs')))
  assert.ok(!fs.existsSync(file('.git')))
})

test('A09 在普通目录离线发现统一包的十个项目 Skill', { skip: process.env.PF_TEST_CODEX !== '1' }, async t => {
  const {root,apply} = local(t)
  apply(['init'])
  await verifyDiscovery(fs.realpathSync(root))
})

test('A04 存量目录先只读，来源替换与越界拒写', t => {
  const {file,put,run} = local(t)
  put('README.md','one')
  put('.env','PRIVATE_VALUE')
  fs.symlinkSync('..',file('escape'))
  const scan = run(['init'], null, process.env)
  assert.equal(scan.action,'inventory')
  assert.ok(!JSON.stringify(scan).includes('PRIVATE_VALUE'))
  const args = ['init','--review',scan.review,'--scope','rules','--source','product=README.md']
  const p = run(args,null,process.env)
  put('README.md','two')
  run([...args,'--apply',p.token], /变化|过期/,process.env)
  const fresh = run(['init'])
  run(['init','--review',fresh.review,'--scope','rules','--source','product=escape/read.md'], /链接/)
  assert.ok(!fs.existsSync(file('.productflow')))
})

test('A03–06 Git 不可用不伪造历史，换回 Git 后不隐式转换起点', t => {
  const {root, run, put, apply} = local(t)
  execFileSync('git',['init','-q',root])
  assert.equal(run(['init']).info.gitStatus,'Git 程序不可用')
  apply(['init'])
  put('openspec/changes/check/tasks.md','task')
  const args = ['baseline','--change','check']
  const plan = run(args)
  run([...args,'--apply',plan.token],/Git 可用/,process.env)
  put('src/action.js','changed')
  run([...args,'--apply',plan.token],/过期/)
  assert.equal(run(['doctor'],null,process.env).info.kind,'git')
})

test('A07–08 无仓库原 none 同名冲突、升级中断、恢复权限与重跑', t => {
  const { root, file, put, run, apply } = local(t)
  const project = {format:1,mode:'adopt',platform:'none',sources:{},create:[]}
  const old = '0.6.0'
  const block = entry('\n',old)
  const json = v => JSON.stringify(v,null,2) + '\n'
  put('AGENTS.md',block + '\n')
  put(projectPath,json(project))
  put(manifestPath,json(manifest(project,block,old)))
  for (const [name,body] of Object.entries(managed('none',old))) put(name,body)
  const clash = '.productflow/checks/visual.mjs'
  put(clash,'private')
  run(['upgrade'], /冲突/)
  fs.unlinkSync(file(clash))
  const compare = run(['upgrade','--read-only'])
  assert.ok(compare.items.some(i=>i.file===clash && i.action==='创建'))
  assert.ok(!compare.token && !compare.canApply)
  const handoff = '.productflow/workflows/handoff.md'
  fs.chmodSync(file(handoff),0o600)
  interrupt(root, 'upgrade', handoff)
  assert.equal(apply(['recover']).action,'recovered')
  assert.equal(fs.statSync(file(handoff)).mode & 0o777,0o600)
  assert.equal(run(['doctor']).version,old)
  assert.equal(apply(['upgrade']).action,'upgraded')
  assert.equal(run(['upgrade']).action,'unchanged')
  assert.equal(fs.readFileSync(file(projectPath),'utf8'), json(project))
  assert.ok(fs.existsSync(file(clash)))
})

test('S15 0.10.0 完整包新增架构方法：不覆盖、可恢复，重跑不改项目事实', t => {
  const {root,file,put,run,apply} = local(t)
  const project = {format:2,mode:'adopt',sources:{product:'README.md'},create:[],initialProfile:'full'}
  const old = '0.10.0'
  const block = entry('\n',old)
  const json = value => JSON.stringify(value,null,2) + '\n'
  put('README.md','保留')
  put('AGENTS.md',block + '\n')
  put(projectPath,json(project))
  put(manifestPath,json(manifest(project,block,old)))
  for (const [name,body] of Object.entries(managed(undefined,old))) put(name,body)
  const skill = '.agents/skills/productflow-architecture/SKILL.md'
  const review = '.productflow/workflows/reconcile.md'
  assert.equal(fs.existsSync(file(skill)),false)
  assert.equal(fs.existsSync(file(review)),false)
  assert.equal(run(['doctor']).version,old)
  const preview = run(['upgrade','--read-only'])
  for (const name of [skill,review]) {
    assert.ok(preview.items.some(i=>i.file===name && i.action==='创建'))
    assert.equal(fs.existsSync(file(name)),false)
  }
  put(skill,'项目私有')
  run(['upgrade'],/冲突/)
  assert.equal(fs.readFileSync(file(skill),'utf8'),'项目私有')
  fs.unlinkSync(file(skill))
  fs.symlinkSync(file('README.md'),file(skill))
  run(['upgrade'],/链接|冲突/)
  fs.unlinkSync(file(skill))
  interrupt(root,'upgrade',skill)
  assert.equal(apply(['recover']).action,'recovered')
  assert.equal(run(['doctor']).version,old)
  for (const name of [skill,review]) assert.equal(fs.existsSync(file(name)),false)
  assert.equal(apply(['upgrade']).action,'upgraded')
  assert.equal(run(['upgrade']).action,'unchanged')
  assert.equal(fs.readFileSync(file('README.md'),'utf8'),'保留')
  const deps = JSON.parse(fs.readFileSync(file(manifestPath))).dependencies
  assert.ok(deps[skill].includes('.productflow/workflows/discovery.md'))
  for (const method of ['change','visual','acceptance']) {
    assert.ok(deps['.agents/skills/productflow-'+method+'/SKILL.md'].includes(review))
  }
})

test('S15 core 不带专业方法，补齐后路由与引用均在项目中可用', t => {
  const {put,run,apply,file} = local(t)
  put('README.md','既有资料')
  apply(['init','--profile','core','--review',run(['init']).review,'--scope','rules','--source','product=README.md'])
  const route = () => fs.readFileSync(file('.productflow/workflows/handoff.md'),'utf8')
  const architecture = '.agents/skills/productflow-architecture/SKILL.md'
  assert.doesNotMatch(route(), /productflow-architecture/)
  assert.equal(fs.existsSync(file(architecture)),false)
  assert.equal(fs.existsSync(file('.productflow/workflows/reconcile.md')),false)
  apply(['upgrade','--profile','full'])
  assert.ok(route().includes(architecture))
  for (const [name,body] of Object.entries(managed())) {
    if (!name.endsWith('.md')) continue
    for (const [ref] of body.matchAll(/\.productflow\/workflows\/[a-z-]+\.md/g)) {
      assert.ok(fs.existsSync(file(ref)),name+' → '+ref)
    }
  }
})

test('L14/L16 方法更新不扩充资产、权限或证据；0.14.0 仍逐字可重建', () => {
  // Fingerprint generated before changing the renderer; covers handoff, entry and graph.
  const frozen = {
    core: '5af20647fd0732538d767c15f5684be49581c51ee7ed02217a1bebd3d3853468',
    full: '0d3313c156a1b7822f2f341d6ea5ea77a283bff5d525e89ece76e58f4545fff0'
  }
  for (const [profile, expected] of Object.entries(frozen)) {
    const project = {format:2, mode:'bootstrap', sources:{}, create:[], initialProfile:profile}
    const block = entry('\n','0.14.0')
    const previous = managed(undefined,'0.14.0',profile)
    const index = manifest(project,block,'0.14.0',profile)
    const serialized = JSON.stringify([previous,index,block])
    assert.equal(createHash('sha256').update(serialized).digest('hex'),expected)
    const current = managed(undefined,undefined,profile)
    assert.deepEqual(Object.keys(current).sort(),Object.keys(previous).sort())
    const updated = Object.keys(current).filter(k=>current[k]!==previous[k]).sort()
    assert.deepEqual(updated,profile==='core'?[]:[
      ...['architecture','ux','visual'].map(k=>'.agents/skills/productflow-'+k+'/SKILL.md'),
      '.productflow/checks/visual.mjs',
      ...['handoff','reconcile','visual'].map(k=>'.productflow/workflows/'+k+'.md')
    ].sort())
    assert.deepEqual(manifest(project,entry('\n'),undefined,profile).dependencies,index.dependencies)
  }
})

test('V20 只更新 full 的视觉方法和交接，不改 0.15.0 输出、依赖或 core', () => {
  const frozen = {
    core: '81cf0d5b823ad2444a2783b8b5c136181b7bf9d69f786f79249e62f07faf2502',
    full: '05a74f1d8f3d782f020498f5a812e6347079b0144432ac5c1586e19014e7f72d'
  }
  for (const [profile,hash] of Object.entries(frozen)) {
    const project = {format:2, mode:'bootstrap', sources:{}, create:[], initialProfile:profile}
    const old = '0.15.0'
    const block = entry('\n',old)
    const prev = managed(undefined,old,profile)
    const index = manifest(project,block,old,profile)
    assert.equal(createHash('sha256').update(JSON.stringify([prev,index,block])).digest('hex'),hash)
    const now = managed(undefined,'0.16.0',profile)
    assert.deepEqual(Object.keys(now).sort(),Object.keys(prev).sort())
    assert.deepEqual(manifest(project,entry('\n'),undefined,profile).dependencies,index.dependencies)
    assert.deepEqual(Object.keys(now).filter(k=>now[k]!==prev[k]).sort(),profile==='core'?[]:[
      '.agents/skills/productflow-visual/SKILL.md',
      ...['handoff','reconcile','visual'].map(k=>'.productflow/workflows/'+k+'.md')
    ])
    if (profile==='full') {
      const visual = now['.productflow/workflows/visual.md']
      assert.match(now['.agents/skills/productflow-visual/SKILL.md'],/纯审美差异不阻塞/)
      assert.match(visual,/预览图不替代源稿/)
      assert.match(now['.productflow/workflows/handoff.md'],/productflow-visual 按需研究/)
      assert.match(visual,/不外传私有内容/)
      assert.match(visual,/无来源改写为待验证假设/)
      assert.match(now['.productflow/workflows/reconcile.md'],/没有明确收益就留原案/)
    }
  }
})

for (const [old,id] of [['0.11.0','N16'],['0.12.0','J14'],['0.13.0','K16'],['0.14.0','L16'],['0.15.0','V20E'],['0.16.0','R17']])
for (const profile of ['core','full']) test(id+' '+old+' '+profile+' 保档升级、复审依赖与中断恢复', t => {
  const {root,file,put,run,apply} = local(t)
  const project = {format:2,mode:'adopt',sources:{product:'notes.md'},create:[],initialProfile:profile}
  const block = entry('\n',old)
  const json = value => JSON.stringify(value,null,2) + '\n'
  const from = managed(undefined,old,profile)
  const read = name => fs.readFileSync(file(name),'utf8')
  const review = '.productflow/workflows/reconcile.md'
  const bootstrap = '.agents/skills/productflow-bootstrap/SKILL.md'
  const decision = ['architecture','ux'].map(name=>'.agents/skills/productflow-'+name+'/SKILL.md')
  const route = '.productflow/workflows/handoff.md'
  put('notes.md','私有事实')
  put('AGENTS.md',block+'\n')
  put(projectPath,json(project))
  put(manifestPath,json(manifest(project,block,old,profile)))
  for (const [name,body] of Object.entries(from)) put(name,body)
  const before = read(manifestPath)
  assert.equal(run(['doctor']).version,old)
  const preview = run(['upgrade','--read-only'])
  assert.ok(!preview.token)
  assert.ok(!preview.items.some(i=>i.action==='创建'))
  assert.equal(read(manifestPath),before)
  if (profile==='full') {
    const deps = JSON.parse(before).dependencies
    assert.equal(deps[bootstrap].includes(review),old !== '0.11.0')
    const withReview = ['0.13.0','0.14.0','0.15.0','0.16.0'].includes(old)
    for (const name of decision) assert.equal(deps[name].includes(review),withReview)
    if (withReview && old !== '0.16.0') {
      const visual = '.productflow/workflows/visual.md'
      const changes = preview.items.filter(item=>item.action==='更新').map(item=>item.file)
      const changedDecisions = old==='0.15.0' ? [] : decision
      for (const name of [route,visual,review,...changedDecisions,'.agents/skills/productflow-visual/SKILL.md']) {
        assert.ok(changes.includes(name),name)
      }
      assert.equal(from[bootstrap],managed()[bootstrap])
      assert.deepEqual(deps,manifest(project,entry('\n'),undefined,profile).dependencies)
    }
    const changed = old==='0.16.0' ? '.productflow/checks/visual.mjs' : review
    if (old==='0.16.0') {
      const current = managed()
      assert.deepEqual(Object.keys(from).filter(k=>from[k]!==current[k]),[changed])
      assert.deepEqual(preview.items.filter(i=>i.action==='更新' && i.file!==manifestPath).map(i=>i.file),[changed])
    }
    put(changed,'私有改写')
    run(['upgrade'],/冲突/)
    assert.equal(read(changed),'私有改写')
    put(changed,from[changed])
  }
  const target = profile==='core' ? manifestPath : old==='0.16.0' ? '.productflow/checks/visual.mjs' : review
  fs.chmodSync(file(target),0o600)
  interrupt(root,'upgrade',target)
  assert.equal(apply(['recover']).action,'recovered')
  assert.equal(read(manifestPath),before)
  for (const [name,body] of Object.entries(from)) assert.equal(read(name),body)
  assert.equal(fs.statSync(file(target)).mode & 0o777,0o600)
  apply(['upgrade'])
  assert.equal(run(['doctor']).profile,profile)
  assert.equal(run(['upgrade']).action,'unchanged')
  assert.equal(read('notes.md'),'私有事实')
  assert.equal(read(projectPath),json(project))
  assert.equal(fs.existsSync(file(review)),profile==='full')
  assert.equal(read(route).includes(review),profile==='full')
  if (profile==='full') {
    const deps = JSON.parse(read(manifestPath)).dependencies
    for (const name of [route,bootstrap,...decision,'.agents/skills/productflow-change/SKILL.md','.agents/skills/productflow-visual/SKILL.md']) {
      assert.ok(deps[name].includes(review) && read(name).includes(review))
    }
    assert.match(read(review),/无代码/)
    assert.match(read(review),/只读/)
    assert.deepEqual(Object.keys(managed()).sort(),Object.keys(from).sort())
  } else {
    assert.deepEqual(managed(undefined,undefined,'core'),from)
  }
})

function interrupt(root, cmd, target) {
  const lib = name => JSON.stringify(new URL('../lib/'+name+'.js', import.meta.url).href)
  const script = `
    import { apply } from ${lib('transaction')}
    import { plan } from ${lib('plan')}
    import { upgradePlan } from ${lib('upgrade')}
    import { baselinePlan } from ${lib('file-baseline')}
    const first = () => plan({})
    const p = ${cmd === 'expand' ? 'upgradePlan(false,"full")' : cmd === 'upgrade' ? 'upgradePlan()' : cmd === 'task' ? 'baselinePlan("demo",{taskScope:true})' : cmd === 'baseline' ? 'baselinePlan("demo")' :
      cmd === 'adopt' ? 'plan({review:first().review,scope:"rules,ia",source:["none"]})' : 'first()'}
    apply(p,p.token,(step,file)=>{if(step==='after' && file===${JSON.stringify(target)}) process.exit(77)})`
  const child = spawnSync(process.execPath,['--input-type=module','-e',script],{cwd:root,encoding:'utf8'})
  assert.equal(child.status,77,child.stderr)
}

test('A08 普通目录安装、补缺与任务快照中断，不覆盖事后编辑', t => {
  const {root, file, put, run, apply} = local(t)
  interrupt(root,'init','AGENTS.md')
  run(['init'],/事务/)
  assert.equal(apply(['recover']).action,'recovered')
  put('existing.md','原文')
  interrupt(root,'adopt','docs/product/ia.md')
  put('docs/product/ia.md','新编辑')
  run(['recover','--apply',run(['recover']).token],/保留/)
  assert.equal(fs.readFileSync(file('docs/product/ia.md'),'utf8'),'新编辑')
  fs.renameSync(file('docs/product/ia.md'),file('saved.md'))
  apply(['recover'])
  apply(['init','--review',run(['init']).review,'--scope','rules','--source','none'])
  put('openspec/changes/demo/tasks.md','任务')
  const target = run(['baseline','--change','demo']).file
  interrupt(root,'baseline',target)
  apply(['recover'])
  assert.ok(!fs.existsSync(file(target)))
})

test('B05/B06 任务范围中断恢复，旧版未知格式不降级', t => {
  const {root, file, put, run, apply} = local(t)
  apply(['init'])
  const dir = 'openspec/changes/demo/'
  for (const name of ['proposal.md','tasks.md','design.md','specs/pick/spec.md']) put(dir+name,'demo')
  const record = {format:3,cases:[{id:'one',capability:'pick',revision:'v1',impact:{behavior:'none'}}],
    targets:['new.js'],paths:[],abilities:[],decisions:[],results:[]}
  put(dir+'evidence/productflow.json',JSON.stringify(record))
  const args = ['baseline','--change','demo','--task-scope']
  const plan = run(args)
  interrupt(root,'task',plan.file)
  const saved = fs.readFileSync(file(plan.file))
  put(plan.file,'edited')
  assert.match(run(['recover']).items[0].action,/冲突/)
  put(plan.file,saved)
  assert.equal(apply(['recover']).action,'recovered')
  const done = apply(args)
  assert.equal(done.action,'saved')
  const raw = JSON.parse(fs.readFileSync(file(plan.file)))
  assert.equal(raw.format,2)
  put(plan.file,JSON.stringify({...raw,format:99}))
  run(args,/冲突/)
})

test('B08–11 显式选源不被存档替代，批准和撤回按对象、终端及状态隔离', t => {
  const {root,put,apply,run} = local(t)
  const name = 'design/current/design-manifest.json'
  const index = {source:'main.pen',version:'v1',roots:[{id:'loading'},{id:'retry'}],
    approval:{object:'loading',version:'v1',decision:'D1',userMessage:'PRIVATE_APPROVAL'}}
  put(name,JSON.stringify(index))
  put('design/current/main.pen','locator')
  const ref = {object:'loading',platform:'ios',state:'busy',version:'v1',decision:'D1'}
  put('design/current/approval.json',JSON.stringify({revisions:[{...ref,status:'revoked'}]}))
  apply(['init','--scope','rules','--source','design='+name,'--review',run(['init']).review])
  put('design/archive/design-manifest.json',JSON.stringify({...index,version:'v2'}))
  const report = run(['doctor'])
  assert.equal(report.project.sources.design,name)
  assert.ok(!JSON.stringify(report).includes('PRIVATE_APPROVAL'))
  assert.ok(report.design.clues.some(c=>c.status==='撤回或替代' && c.field.includes('revisions')))
  const cwd = process.cwd()
  try {
    process.chdir(root)
    const resolve = designIndex(JSON.stringify(index),name)
    const asset = {...ref,source:'design/current/main.pen'}
    assert.match(resolve(asset,ref),/失效/)
    assert.equal(resolve({...asset,object:'retry'},ref),null)
    assert.equal(resolve(asset,{...ref,platform:'web'}),null)
  } finally { process.chdir(cwd) }
})

test('A11 合成项目 结构回放：选源、节点定位、无自动批准，拒绝异常清单', t => {
  const {root, file, put, run, apply} = local(t)
  const index = 'design/current/demo/design-manifest.json'
  const data = {source:'main.pen', version:'draft1', roots:[{id:'refill'},{id:'retry'}],
    approvalFile:'approval.json', approval:{scope:'待复核'}, loadingOverlayApproval:{scope:'loading'}, status:'confirmed-visual-baseline'}
  put('README.md','模拟操作，非真实提交')
  put('docs/sample-flow.md','保留位置，替换失败后重试')
  put('openspec/changes/demo/tasks.md','单项替换')
  put('design/current/demo/main.pen','synthetic locator only')
  put('design/current/demo/approval.json','{}')
  const args = () => ['init','--review',run(['init']).review,'--scope','rules',
    '--source','product=README.md','--source','ia=docs/sample-flow.md','--source','design='+index]
  for (const [value,error] of [[{},/未知/],[{...data,source:'../main.pen'},/非法/],
    [{...data,roots:[{id:'a'},{id:'a'}]},/冲突/],[{...data,approvalFile:'https://external'},/非法/]]) {
    put(index,JSON.stringify(value))
    assert.ok(run(['init']).info.candidates.includes(index))
    run(args(),error)
    assert.ok(!fs.existsSync(file(projectPath)))
  }
  put(index,JSON.stringify(data))
  const before = fs.readFileSync(file(index))
  apply(args())
  const report = run(['doctor'])
  assert.match(report.design.status,/另验/)
  assert.ok(report.design.clues.some(c=>c.field==='loadingOverlayApproval'))
  assert.deepEqual(report.design.nodes,['refill','retry'])
  assert.match(report.implementation,/阻塞/)
  assert.deepEqual(fs.readFileSync(file(index)),before)
  const cwd = process.cwd()
  try {
    process.chdir(root)
    const resolve = designIndex(before.toString(),index)
    const asset = {source:'design/current/demo/main.pen',object:'refill',version:'draft1'}
    assert.equal(resolve(asset),null)
    assert.match(resolve({...asset,version:'old'}),/不符/)
  } finally { process.chdir(cwd) }
})
