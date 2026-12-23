import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import { compareSnapshot } from '../lib/file-baseline.js'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { defaults, entry, managed, manifest, manifestPath, projectPath, templatesFor, version } from '../lib/assets.js'
import { journal, verify } from '../lib/plan.js'
import { apply } from '../lib/transaction.js'
import { upgradePlan } from '../lib/upgrade.js'

const repo = fileURLToPath(new URL('../', import.meta.url))
const cli = path.join(repo, 'productflow.js')
const rule = '.productflow/rules/upgrade.md'
const handoff = '.productflow/workflows/handoff.md'
const evidence = 'openspec/changes/example/evidence/decision.md'
const releases = {
  '0.1.0': null,
  '0.2.0': null,
  '0.3.0': null,
  '0.4.0': null,
  '0.5.0': null,
  '0.6.0': null,
  '0.7.0': null,
  '0.8.0': null,
  '0.9.0': null,
  '0.10.0': null,
  '0.11.0': null,
  '0.12.0': null,
  '0.13.0': null,
  '0.14.0': null,
  '0.15.0': null,
  '0.16.0': null
}
// Public snapshots omit private commit IDs. Keep the bundled compatibility fixtures active.
const hasHistory = process.env.PF_TEST_HISTORY === '1' && Object.values(releases).every(Boolean)
const universalReleases = ['0.7.0','0.8.0','0.9.0','0.10.0','0.11.0','0.12.0','0.13.0','0.14.0','0.15.0','0.16.0']
const read = file => fs.readFileSync(file, 'utf8')
const json = value => JSON.stringify(value, null, 2) + '\n'
function put(file, body) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, body)
}
function run(...args) {
  const result = spawnSync(process.execPath, [cli, ...args, '--json'], { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr || result.stdout)
  return JSON.parse(result.stdout)
}

// Optional independent replay from pinned, local commits. Normal tests also work
// with a source tarball and do not require a full Git history.
function historicalInstall(base, release, mode, platform, interruptAt) {
  const rev = releases[release]
  const git = (...args) => execFileSync('git', ['--no-replace-objects', ...args],
    { cwd: repo, encoding: 'utf8', env: { ...process.env, GIT_NO_LAZY_FETCH: '1' } })
  const files = git('ls-tree', '-r', '--name-only', rev, '--', 'lib', 'kit', 'package.json', 'productflow.js')
  for (const file of files.trim().split('\n')) put(path.join(base, file), git('show', rev + ':' + file))
  if (interruptAt) {
    const module = name => JSON.stringify(pathToFileURL(path.join(base, 'lib', name + '.js')).href)
    const child = spawnSync(process.execPath, ['--input-type=module', '--eval', `
      import { plan } from ${module('plan')}
      import { apply } from ${module('transaction')}
      import { upgradePlan } from ${module('upgrade')}
      const p = ${mode === 'upgrade' ? 'upgradePlan()' : "plan({mode:'bootstrap'})"}
      apply(p, p.token, (phase,file) => {
        if (phase === 'after' && file === ${JSON.stringify(interruptAt)}) process.exit(77)
      })`], { encoding: 'utf8' })
    assert.equal(child.status, 77, child.stderr)
    return
  }
  const old = (...args) => JSON.parse(execFileSync(process.execPath,
    [path.join(base, 'productflow.js'), '--json', ...args], { encoding: 'utf8' }))
  const args = ['init', '--mode', mode]
  if (mode === 'adopt') {
    put('policy.md', '原有产品事实')
    args.push('--review', old(...args).review, '--scope', platform === 'web' ? 'rules,ia,design' : 'rules,ia',
      '--source', 'product=policy.md')
  }
  if (!universalReleases.includes(release)) args.push('--platform', platform)
  assert.equal(old(...args, '--apply', old(...args).token).action, 'installed')
  return old
}

test('D15 0.9.0 原 CLI 对照未安装成本、轻接入补齐中断与保档升级', {skip:!hasHistory}, t=>{
  const base = fs.mkdtempSync(path.join(os.tmpdir(),'pf-guide-'))
  t.after(()=>{ process.chdir(repo); fs.rmSync(base,{recursive:true,force:true}) })
  const oldDir = path.join(base,'old')
  for (const name of ['blank','existing']) fs.mkdirSync(path.join(base,name))
  process.chdir(path.join(base,'blank'))
  const old = historicalInstall(oldDir,'0.9.0','bootstrap')
  process.chdir(path.join(base,'existing'))
  const task = 'openspec/changes/seat/tasks.md'
  put(task,'[说明](../../../notes.md)')
  put('notes.md','local')
  const manual = ['estimate','--change','seat','--include',task,'--include','notes.md']
  const guided = ['estimate','--suggest','--change','seat']
  assert.equal(old('estimate','--change','seat').ranges.task.count,null)
  const before = old(...manual), after = run(...guided)
  assert.deepEqual(after.suggestion.candidates.map(x=>x.file).sort(),before.ranges.task.members.map(x=>x.file).sort())
  t.diagnostic(JSON.stringify({manual:manual.join(' ').length,guided:guided.join(' ').length,
    before:before.reviewBytes,after:after.suggestion.readBytes}))
  const args = ['init','--profile','core','--scope','rules','--source','product=notes.md','--review',old('init').review]
  old(...args,'--apply',old(...args).token)
  const module = name=>JSON.stringify(pathToFileURL(path.join(oldDir,'lib',name+'.js')).href)
  const child = spawnSync(process.execPath,['--input-type=module','-e',`
    import {upgradePlan} from ${module('upgrade')}
    import {apply} from ${module('transaction')}
    const p=upgradePlan(false,'full')
    apply(p,p.token,(step,file)=>{if(step==='after' && file==='.productflow/manifest.json') process.exit(77)})
  `],{encoding:'utf8'})
  assert.equal(child.status,77,child.stderr)
  run('recover','--apply',run('recover').token)
  assert.equal(run('doctor').profile,'core')
  run('upgrade','--apply',run('upgrade').token)
  assert.equal(run('doctor').profile,'core')
  assert.equal(run('upgrade').action,'unchanged')
  const expand = ['upgrade','--profile','full']
  run(...expand,'--apply',run(...expand).token)
  assert.equal(run('doctor').profile,'full')
  assert.equal(read('notes.md'),'local')
})

test('C10/C13 对照 0.8.0 的创建成本和未安装诊断', {skip:!hasHistory}, t=>{
  const base = fs.mkdtempSync(path.join(os.tmpdir(),'pf-old-'))
  const root = path.join(base,'project')
  fs.mkdirSync(root)
  process.chdir(root)
  t.after(()=>{process.chdir(repo);fs.rmSync(base,{recursive:true,force:true})})
  const old = historicalInstall(path.join(base,'old'),'0.8.0','bootstrap')
  const sample = path.join(base,'existing')
  fs.mkdirSync(sample)
  process.chdir(sample)
  put('AGENTS.md','规则')
  put('notes.md','目标')
  put('openspec/changes/demo/tasks.md','历史任务')
  const compare = (execute,...args)=>execute('init','--read-only','--review',execute('init').review,
    '--scope','rules','--source','product=notes.md',...args).items.filter(i=>i.action==='创建').length
  const counts = [compare(old),compare(run),compare(run,'--profile','core')]
  // full adds exactly one specialist and one shared reconciliation guide.
  assert.deepEqual(counts,[36,38,6])
  const args = ['baseline','--change','demo','--task-scope','--read-only']
  assert.throws(()=>old(...args),e=>/映射格式无效/.test(JSON.parse(e.stdout).next))
  const current = spawnSync(process.execPath,[cli,...args,'--json'],{encoding:'utf8'})
  assert.equal(current.status,1)
  assert.equal(JSON.parse(current.stdout).reasonCode,'absent')
  t.diagnostic('0.8.0 / full / core 创建 '+counts.join(' / '))
})

test('B06 真实 0.7.0 整目录起点及中断日志按原语义核验', {skip:!hasHistory}, t=>{
  const base = fs.mkdtempSync(path.join(os.tmpdir(),'pf-history-'))
  const root = path.join(base,'project')
  const oldDir = path.join(base,'old')
  fs.mkdirSync(root)
  process.chdir(root)
  t.after(()=>{ process.chdir(repo); fs.rmSync(base,{recursive:true,force:true}) })
  const old = historicalInstall(oldDir,'0.7.0','bootstrap')
  const folder = 'openspec/changes/demo'
  put(folder+'/tasks.md','task')
  put('existing.js','original')
  const args = ['baseline','--change','demo']
  const preview = old(...args)
  const child = spawnSync(process.execPath,['--input-type=module','-e',`
    import { baselinePlan } from ${JSON.stringify(pathToFileURL(path.join(oldDir,'lib/file-baseline.js')).href)}
    import { apply } from ${JSON.stringify(pathToFileURL(path.join(oldDir,'lib/transaction.js')).href)}
    const p = baselinePlan("demo")
    apply(p,p.token,step=>{ if(step==="after") process.exit(77) })
  `],{encoding:'utf8'})
  assert.equal(child.status,77,child.stderr)
  assert.equal(run('recover','--apply',run('recover').token).action,'recovered')
  assert.ok(!fs.existsSync(preview.file))
  const {origin} = old(...args,'--apply',old(...args).token)
  const record = {format:3,origin,owned:[]}
  const inspect = () => {
    const report = {issues:[],affected:{},reviewed:[],notes:[]}
    compareSnapshot(record,folder,folder+'/evidence/productflow.json',new Map(),report,null,{kind:'snapshot'})
    return report
  }
  assert.deepEqual(inspect().issues,[])
  put('existing.js','new')
  assert.match(inspect().issues.join(),/existing.js/)
  const saved = read(preview.file)
  run('upgrade','--apply',run('upgrade').token)
  assert.equal(read(preview.file),saved)
  assert.equal(JSON.parse(saved).format,1)
})

for (const release of ['0.4.0', '0.5.0', '0.6.0',...universalReleases]) test('T16 旧安装中断只能按旧模板恢复 ' + release, t => {
  const base = fs.mkdtempSync(path.join(repo, '.pf-resume-'))
  const root = path.join(base, 'project')
  fs.mkdirSync(root)
  process.chdir(root)
  t.after(() => {
    process.chdir(repo)
    fs.rmSync(base, { recursive: true, force: true })
  })
  execFileSync('git', ['init', '-q'])
  const file = journal + '/state.json'
  const template = templatesFor(release).product
  if (hasHistory) {
    historicalInstall(base, release, 'bootstrap', 'web', defaults.product)
  } else {
    put(defaults.product, template)
    const { dev, ino } = fs.statSync(defaults.product)
    put(file, json({ version: release, ...(universalReleases.includes(release) ? {bundle:'universal'} : {platform:'web'}), root, pid: 2147483647,
      id: '00000000-0000-0000-0000-000000000001', created: [], entries: [
        { file: defaults.product, before: null, after: { text: template, mode: 0o644 }, published: { dev, ino } }
      ] }))
    fs.chmodSync(file, 0o600)
  }
  const original = read(file)
  const state = JSON.parse(original)
  state.entries.at(-1).after.text = templatesFor(release === '0.4.0' ? '0.5.0' : '0.4.0').product
  assert.notEqual(state.entries.at(-1).after.text, template)
  put(file, json(state))
  assert.match(spawnSync(process.execPath, [cli, 'recover'], { encoding: 'utf8' }).stderr, /恢复内容异常/)
  assert.equal(read(defaults.product), template)
  put(file, original)
  assert.equal(run('recover', '--apply', run('recover').token).action, 'recovered')
  assert.ok(!fs.existsSync(defaults.product))
})

function fixture(t, release = '0.3.0', mode = 'adopt', platform = 'web') {
  const base = fs.mkdtempSync(path.join(repo, '.pf-upgrade-'))
  const root = path.join(base, 'project')
  fs.mkdirSync(root)
  process.chdir(root)
  t.after(() => {
    process.chdir(repo)
    fs.rmSync(base, { recursive: true, force: true })
  })
  execFileSync('git', ['init', '-q'])
  put('AGENTS.md', '私有前缀\r\n')
  if (hasHistory) {
    historicalInstall(base, release, mode, platform)
  } else {
    const sources = mode === 'adopt' ? { product: 'policy.md' } : {}
    const create = Object.keys(defaults).sort().filter(id => !sources[id] && (platform === 'web' || id !== 'design'))
    for (const id of create) sources[id] = defaults[id]
    const project = universalReleases.includes(release) ? {format:2,mode,create,sources} : { format: 1, mode, platform, create, sources }
    const block = entry('\r\n', release)
    fs.appendFileSync('AGENTS.md', block + '\r\n')
    for (const [file, body] of Object.entries(managed(platform, release))) put(file, body)
    put(projectPath, json(project))
    put(manifestPath, json(manifest(project, block, release)))
  }
  fs.appendFileSync('AGENTS.md', '私有后缀')
  fs.chmodSync('AGENTS.md', 0o640)
  fs.chmodSync(handoff, 0o600)
  const { sources } = JSON.parse(read(projectPath))
  for (const [id, file] of Object.entries(sources)) put(file, '项目事实：' + id)
  put(evidence, '合成验收证据')
  put('openspec/changes/example/design.md', '体验路径及分支')
  put('domain.md', '能力、职责与限制')
  put('design/art.svg', '<svg/>')
  put('local.md', '暂存版本')
  execFileSync('git', ['add', '--', 'local.md'])
  put('local.md', '未暂存版本')
  return [projectPath, ...Object.values(sources), evidence, 'openspec/changes/example/design.md',
    'domain.md', 'design/art.svg', 'local.md', '.git/index']
}

function capture(files, timestamps = true) {
  return files.map(file => {
    const s = fs.statSync(file)
    return [file, fs.readFileSync(file), s.mode, timestamps && s.mtimeMs]
  })
}

for (const target of ['0.5.0','0.6.0',...universalReleases]) test('R09/A08 实际升级中断，恢复后可重跑 ' + target, { skip: !hasHistory }, t => {
  const files = fixture(t, '0.4.0')
  const before = capture(files)
  historicalInstall(path.resolve('..', 'old-cli'), target, 'upgrade', 'web', handoff)
  const preview = run('recover')
  assert.equal(run('recover', '--apply', preview.token).action, 'recovered')
  assert.equal(run('doctor').version, '0.4.0')
  assert.equal(run('upgrade', '--apply', run('upgrade').token).action, 'upgraded')
  assert.deepEqual(capture(files), before)
})

for (const release of Object.keys(releases)) for (const mode of ['bootstrap', 'adopt']) {
  for (const platform of (universalReleases.includes(release) ? ['web'] : ['web','none'])) test(`${mode}/${platform} 从 ${release} 升级，私有内容与索引不变`, t => {
    const files = fixture(t, release, mode, platform)
    const before = capture(files)
    assert.equal(run('doctor').version, release)
    if (release === version) {
      assert.equal(run('upgrade').action, 'unchanged')
      const original = read(handoff)
      put(handoff, original + '定制')
      assert.equal(upgradePlan().action, 'blocked')
      assert.match(read(handoff), /定制/)
      assert.deepEqual(capture(files), before)
      return
    }
    const plan = run('upgrade')
    assert.deepEqual(run('upgrade'), plan)
    assert.equal(plan.from, release)
    assert.equal(plan.version, version)
    const hasRule = ['0.4.0','0.5.0','0.6.0',...universalReleases].includes(release)
    assert.ok(plan.items.some(i => i.file === rule && i.action === (hasRule ? (universalReleases.includes(release)?'复用':'更新') : '创建')))
    assert.ok(plan.items.some(i => i.file === handoff && i.base === i.current && (universalReleases.includes(release) || i.target !== i.base)))
    assert.doesNotMatch(JSON.stringify(plan), /私有前缀|私有后缀|项目事实：|合成验收证据/)
    assert.equal(fs.existsSync(rule), hasRule)
    const done = run('upgrade', '--apply', plan.token)
    assert.equal(done.action, 'upgraded')
    assert.deepEqual(done.files, plan.items.filter(i => i.action !== '复用').map(i => i.file))
    assert.equal(done.files.at(-1), manifestPath)
    assert.equal(read('AGENTS.md'), '私有前缀\r\n' + entry('\r\n') + '\r\n私有后缀')
    assert.equal(fs.statSync('AGENTS.md').mode & 0o777, 0o640)
    assert.equal(fs.statSync(handoff).mode & 0o777, 0o600)
    assert.equal(fs.existsSync('.productflow/adapters/pencil.mjs'), true)
    assert.equal(run('doctor').version, version)
    const after = capture(done.files)
    assert.equal(run('upgrade').action, 'unchanged')
    assert.equal(run('upgrade', '--apply', plan.token).action, 'unchanged')
    assert.deepEqual(capture(done.files), after)
    assert.deepEqual(capture(files), before)
    assert.ok(!fs.existsSync(journal))
  })
}

test('未知版本、格式、组合、疑似退役资产及项目迁移不得改写或删除', t => {
  fixture(t)
  const original = read(manifestPath)
  const index = JSON.parse(original)
  put('old.md', '未确认归属')
  for (const body of ['{', json({ ...index, format: 2 }), json({ ...index, version: '9.0.0' }),
    json({ ...index, adapters: { ...index.adapters, codex: version } }),
    json({ ...index, assets: [...index.assets, { file: 'old.md', owner: 'managed' }] })]) {
    put(manifestPath, body)
    const plan = upgradePlan()
    assert.equal(plan.action, 'blocked')
    assert.ok(!plan.token)
    if (body.includes('old.md')) assert.match(plan.items[0].action, /退役/)
    assert.equal(read(manifestPath), body)
  }
  put(manifestPath, original)
  const project = JSON.parse(read(projectPath))
  project.sources.product = 'old.md'
  put(projectPath, json(project))
  assert.match(upgradePlan().next, /迁移/)
  project.sources.product = '../outside.md'
  put(projectPath, json(project))
  assert.match(upgradePlan().next, /非法/)
  assert.equal(read('old.md'), '未确认归属')
  assert.ok(!fs.existsSync(rule))
})

test('保留定制，恢复基准后旧摘要失效；阻塞预览不给写入凭据', t => {
  fixture(t)
  const old = run('upgrade')
  const baseline = read(handoff)
  fs.appendFileSync(handoff, '本地定制')
  const blocked = spawnSync(process.execPath, [cli, 'upgrade', '--apply', old.token, '--json'], { encoding: 'utf8' })
  assert.equal(blocked.status, 1)
  const report = JSON.parse(blocked.stdout)
  assert.match(report.items.find(i => i.file === handoff).reason, /漂移/)
  assert.ok(!report.token && !fs.existsSync(rule))
  assert.equal(read(handoff), baseline + '本地定制')
  put('local.md', '未暂存版本\n本地定制')
  put(handoff, baseline)
  const current = run('upgrade')
  assert.notEqual(current.token, old.token)
  assert.match(spawnSync(process.execPath, [cli, 'upgrade', '--apply', old.token], { encoding: 'utf8' }).stderr, /过期/)
  assert.equal(run('upgrade', '--apply', current.token).action, 'upgraded')
  assert.match(read('local.md'), /本地定制/)
})

test('升级摘要绑定根、区外私有内容、来源、权限和复用文件的现场', t => {
  fixture(t)
  const copy = path.join(process.cwd(), '..', 'second')
  fs.cpSync(process.cwd(), copy, { recursive: true })
  const refuse = (change, ...extra) => {
    const token = run('upgrade').token
    change()
    const result = spawnSync(process.execPath, [cli, 'upgrade', ...extra, '--apply', token], { encoding: 'utf8' })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /过期/)
    assert.ok(!fs.existsSync(rule) && !fs.existsSync(path.join(copy, rule)))
  }
  refuse(() => {}, '--root', copy)
  const agents = read('AGENTS.md')
  refuse(() => fs.appendFileSync('AGENTS.md', '项目新约束'))
  put('AGENTS.md', agents)
  const source = read('policy.md')
  refuse(() => put('policy.md', '改变了事实'))
  put('policy.md', source)
  refuse(() => fs.chmodSync(handoff, 0o640))
  const reused = '.productflow/adapters/codex.md'
  const old = read(reused)
  put(reused, '不要接管')
  const blocked = upgradePlan()
  assert.equal(blocked.action, 'blocked')
  assert.ok(blocked.items.some(item => item.file === reused && item.action === '冲突'))
  put(reused, old)
  assert.equal(run('upgrade', '--apply', run('upgrade').token).action, 'upgraded')
  assert.equal(fs.statSync(handoff).mode & 0o777, 0o640)
})

test('未登记同名、标记异常、权限、链接、大小写别名和事务占用均阻止整份升级', t => {
  fixture(t)
  const agents = read('AGENTS.md')
  const blocked = reason => {
    const plan = upgradePlan()
    assert.equal(plan.action, 'blocked')
    assert.match(JSON.stringify(plan), reason)
    assert.equal(JSON.parse(read(manifestPath)).version, '0.3.0')
  }
  put(rule, '私有文件')
  blocked(/同名/)
  fs.unlinkSync(rule)
  fs.symlinkSync('../../local.md', rule)
  blocked(/链接/)
  fs.unlinkSync(rule)
  fs.linkSync('local.md', rule)
  blocked(/硬链接/)
  fs.unlinkSync(rule)
  put('.productflow/rules/Upgrade.md', '私有文件')
  blocked(/别名/)
  fs.unlinkSync('.productflow/rules/Upgrade.md')
  fs.chmodSync(handoff, 0o444)
  blocked(/不可写/)
  fs.chmodSync(handoff, 0o600)
  fs.chmodSync('.productflow/rules', 0o555)
  try { blocked(/不可写/) } finally { fs.chmodSync('.productflow/rules', 0o755) }
  put('AGENTS.md', agents + '\n<!-- productflow:end -->')
  blocked(/标记/)
  put('AGENTS.md', agents.replace('## ProductFlow', '定制'))
  blocked(/漂移/)
  put('AGENTS.md', agents)
  fs.mkdirSync(journal)
  blocked(/存在事务/)
})

test('写完清单后失败，逆序恢复；复核复用文件和来源时保护并发编辑', t => {
  const files = fixture(t, '0.1.0', 'bootstrap')
  const original = capture([...files, 'AGENTS.md', handoff, manifestPath], false)
  const plan = upgradePlan()
  assert.throws(() => apply(plan, plan.token, (phase, file) => {
    if (phase === 'after' && file === manifestPath) throw new Error('模拟失败')
  }), /本次写入已恢复/)
  assert.deepEqual(capture([...files, 'AGENTS.md', handoff, manifestPath], false), original)
  assert.ok(!fs.existsSync(rule) && !fs.existsSync(journal))
  verify('0.1.0')
  const retry = upgradePlan()
  assert.throws(() => apply(retry, retry.token, (phase, file) => {
    if (phase === 'after' && file === handoff) put(defaults.product, '并发编辑')
  }), /引用已变化/)
  assert.equal(read(defaults.product), '并发编辑')
  verify('0.1.0')
  const fresh = upgradePlan()
  assert.equal(apply(fresh, fresh.token).action, 'upgraded')
})

function interrupt() {
  const body = `import {apply} from '${new URL('../lib/transaction.js', import.meta.url)}'
    import {upgradePlan} from '${new URL('../lib/upgrade.js', import.meta.url)}'
    const plan = upgradePlan()
    apply(plan, plan.token, (phase, file) => {
      if (phase === 'after' && file === '${manifestPath}') process.exit(77)
    })`
  const child = spawnSync(process.execPath, ['--input-type=module', '--eval', body], { encoding: 'utf8' })
  assert.equal(child.status, 77, child.stderr)
  assert.match(run('doctor').installation, /事务/)
  assert.equal(upgradePlan().action, 'blocked')
}

test('升级中断：拒绝越界日志，重新授权恢复旧版并重试', t => {
  fixture(t, '0.2.0')
  interrupt()
  const file = journal + '/state.json'
  const original = read(file)
  const state = JSON.parse(original)
  state.entries[0].file = projectPath
  put(file, JSON.stringify(state))
  assert.match(spawnSync(process.execPath, [cli, 'recover'], { encoding: 'utf8' }).stderr, /越界/)
  put(file, original)
  const preview = run('recover')
  assert.equal(run('recover', '--apply', preview.token).action, 'recovered')
  verify('0.2.0')
  assert.equal(run('upgrade', '--apply', run('upgrade').token).action, 'upgraded')
})

test('中断后出现用户编辑：保留冲突与恢复依据，其余目标可恢复', t => {
  fixture(t)
  interrupt()
  put(rule, '中断后的编辑')
  const preview = run('recover')
  assert.match(preview.items.find(item => item.file === rule).action, /冲突/)
  const child = spawnSync(process.execPath, [cli, 'recover', '--apply', preview.token], { encoding: 'utf8' })
  assert.match(child.stderr, /保留用户修改/)
  assert.equal(read(rule), '中断后的编辑')
  assert.ok(fs.existsSync(journal + '/state.json'))
  verify('0.3.0')
})
