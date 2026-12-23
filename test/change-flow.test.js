import assert from 'node:assert/strict'
import test from 'node:test'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { coverage, decisionIssue, evaluate, route, workMode } from '../kit/checks/change.mjs'
import { format3Release, entry, managed, manifest, manifestPath, projectPath } from '../lib/assets.js'
import { digest } from '../lib/workspace.js'
import { binding } from '../lib/facts.js'
import { auditAbility, auditJourney, auditPath, reviewJourney } from '../kit/checks/experience.mjs'
import { verifyDiscovery } from '../fixtures/codex.mjs'
import { chrome, exercise } from '../fixtures/browser.mjs'
import { reviewInputs } from '../lib/baseline.js'

const repo = fileURLToPath(new URL('../', import.meta.url))
const change = 'add-review-flow'
const folder = 'openspec/changes/' + change
const filename = folder + '/evidence/productflow.json'
const baseImpact = { behavior: 'none', ia: 'none', ui: 'none', engineering: 'code', risks: [], reason: '内部重构，不改外部行为' }
const surface = { platform: 'web', page: 'list', state: 'ready', viewport: 'desktop', ia: 'IA-1' }
const button = { part: 'button', source: 'main', object: 'B1', version: 'v1', decision: 'D-design' }
const context = {
  projectIssues: [], accessible: () => true, checkSpec: () => [], checkIA: () => null,
  checkAsset: () => null, completed: () => true
}
function decision(type, object, version = 'r1') {
  return { id: 'D-' + type, type, object, version, revision: 'r1', scenarios: ['S1'], exclude: [],
    actor: 'human', by: '合成负责人', time: '2026-01-01T00:00:00Z', source: 'decision.md', result: 'approved' }
}
function fixtureRecord() {
  const row = {
    id: 'S1', task: '1.1', revision: 'r1', capability: 'review', build: 'b1',
    impact: { ...baseImpact, behavior: 'local', ui: 'reuse', reason: '局部行为，沿用入口和已审模板' },
    surfaces: [{ ...surface, parts: ['button'], assets: [button] }],
    plan: { scope: '单个对象', reuse: '既有按钮', environment: '隔离', recovery: '回退本次提交' },
    decisions: { product: 'D-product', implementation: 'D-implementation', acceptance: 'D-acceptance' },
    previous: 'G4', requiredLayers: ['controlled']
  }
  const decisions = [decision('product', 'S1'), decision('implementation', '1.1'),
    { ...decision('visual', 'main#B1', 'v1'), id: 'D-design', surfaces: [{ ...surface, part: 'button' }] },
    decision('acceptance', 'S1', 'b1')]
  const results = ['build', 'design', 'controlled'].map(layer => ({
    id: 'E-' + layer, scenarios: ['S1'], build: 'b1', revision: 'r1', test: 'verify-' + layer, layer,
    environment: 'fixture', data: 'synthetic', precondition: '已登录', action: '检查单条记录',
    expected: '仅该记录更新', actual: '仅该记录更新', method: 'actual', outcome: 'pass', artifact: 'result.md'
  }))
  return structuredClone({ format: 1, head: null, owned: [], cases: [row], decisions, results })
}

function review(record) {
  return evaluate(record.cases[0], { ...context, ...record, observe: item => ({ version: item.version }) })
}

const target = { platform: 'web', page: 'list', viewport: 'desktop' }
const branchRef = key => 'Review@v1/check.' + key
function layeredRecord() {
  const record = fixtureRecord()
  record.format = 2
  record.owned = [filename, 'docs/product/README.md', 'existing.md', 'docs/product/ia.md', 'design/README.md',
    ...['proposal.md', 'design.md', 'tasks.md', 'specs/review/spec.md', 'evidence/browser.json',
      'evidence/decision.md', 'evidence/result.md'].map(name => folder + '/' + name)]
  record.abilities = [{ id: 'Complete', version: 'a1', source: 'product', object: '事项', owner: '任务',
    capability: 'review', dependencies: ['记录服务'], prohibited: ['notify'],
    roles: [{ role: 'member', allow: ['retry', 'verify'], deny: ['notify'] },
      { role: 'reader', allow: [], deny: ['retry', 'verify', 'notify'] }] }]
  const branches = ['failed', 'result-unknown'].map((id, i) => ({
    id, condition: i ? '响应丢失' : '确定失败', trigger: '提交', feedback: i ? '先核对结果' : '可重试',
    allow: [i ? 'verify' : 'retry'], deny: i ? ['retry', 'notify'] : ['notify'],
    recovery: '回到原选择', visible: true, end: '返回原列表与焦点',
    targets: [{ ...target, state: id, parts: ['button'] }]
  }))
  record.paths = [{ id: 'Review', version: 'v1', source: 'change:design.md', role: 'member', entry: 'list',
    ability: 'Complete', abilityVersion: 'a1', ia: 'IA-1', start: 'check', steps: [{ id: 'check', priority: '先看对象', branches }] }]
  const row = record.cases[0]
  Object.assign(row.impact, { architecture: 'reuse', ux: 'changed', reasons: { ia: '原入口不变' } })
  row.ability = { id: 'Complete', version: 'a1' }
  row.flows = [{ id: 'Review', version: 'v1', required: ['check.failed', 'check.result-unknown'], decision: 'D-product' }]
  row.surfaces = branches.map(b => ({ ...surface, state: b.id, parts: ['button'], assets: [{ ...button }],
    uses: [{ ref: branchRef(b.id), actions: [...b.allow] }] }))
  record.decisions[0].flows = [{ path: 'Review', version: 'v1', entry: 'list', role: 'member',
    branches: [...row.flows[0].required], exclude: [] }]
  record.decisions[2].surfaces = branches.map(b => ({ ...surface, state: b.id, part: 'button' }))
  for (const result of record.results) result.checks = branches.map(b =>
    ({ ref: branchRef(b.id), role: 'member', ...target, state: b.id }))
  return record
}

test('T01–T03 能力归属、角色与可恢复路径不依赖画面', () => {
  const { abilities: [ability], paths: [flow] } = layeredRecord()
  assert.deepEqual(auditAbility(ability), [])
  assert.match(auditAbility(ability, [ability, { ...ability, id: 'Other', owner: '客户' }]).join(), /归属冲突/)
  const conflict = layeredRecord()
  conflict.abilities.push({ ...ability, id: 'Other', owner: '客户' })
  assert.match(review(conflict).next, /G1.*归属冲突/)
  conflict.abilities.pop()
  conflict.paths[0].role = 'reader'
  assert.match(review(conflict).next, /G1.*权限/)
  const denied = structuredClone(flow)
  denied.role = 'reader'
  denied.entry = 'customer'
  assert.match(auditPath(denied, ability).issues.join(), /权限/)
  for (const b of denied.steps[0].branches) Object.assign(b, { allow: [], deny: ['retry'], feedback: '无权', end: '返回客户' })
  assert.deepEqual(auditPath(denied, ability).issues, [])
  const step = flow.steps[0]
  const [failed, unknown] = step.branches
  const cancel = { ...failed, id: 'cancel', condition: '主动退出', trigger: '取消', allow: [],
    deny: ['retry', 'notify'], feedback: '未修改', end: '返回原选择和焦点' }
  step.branches.push(cancel)
  assert.deepEqual(auditPath(flow, ability).issues, [])
  delete cancel.recovery
  assert.match(auditPath(flow, ability).issues.join(), /cancel.*恢复/)
  step.branches.pop()
  delete failed.end
  failed.next = 'check'
  assert.deepEqual(auditPath(flow, ability).issues, [])
  delete unknown.end
  unknown.next = 'check'
  assert.match(auditPath(flow, ability).issues.join(), /出口/)
  unknown.next = 'missing'
  assert.match(auditPath(flow, ability).issues.join(), /断链/)
  flow.steps.push(step)
  assert.match(auditPath(flow, ability).issues.join(), /重复/)
})

test('T04–T06 交互与 IA 分判，旧反例不能按 P0 放行，后台与复用可裁剪', () => {
  const record = layeredRecord()
  const row = record.cases[0]
  assert.equal(review(record).canArchive, true)
  assert.throws(() => route({ ...row.impact, behavior: 'none' }), /矛盾/)
  assert.throws(() => route({ ...row.impact, ux: 'unknown' }), /未知/)
  assert.throws(() => route(baseImpact), /architecture.*未知/)
  assert.equal(route(row.impact).product, 'P1')
  assert.equal(route({ ...row.impact, architecture: 'changed' }).product, 'P2')
  assert.equal(route({ ...row.impact, behavior: 'cross' }).product, 'P2')
  row.impact.ux = 'reuse'
  Object.assign(row.impact, { behavior: 'none', ui: 'local' })
  record.decisions.push(decision('composition', 'S1'))
  row.decisions.visual = 'D-composition'
  assert.equal(review(record).canImplement, true)
  assert.equal(review(record).classification.product, 'P0')
  Object.assign(row.impact, { behavior: 'local', ui: 'reuse' })
  record.paths[0].steps[0].branches.pop()
  let result = review(record)
  assert.match(result.next, /G2 UX.*必要分支/)
  assert.deepEqual(result.gates[2].parts.map(p => p.status), ['通过', '阻塞'])
  Object.assign(row.impact, { ux: 'none', ui: 'none', reasons: { ia: '后台', ux: '无交互', ui: '无界面' } })
  row.flows = []
  row.surfaces = []
  result = review(record)
  assert.equal(result.gates[2].status, '不适用')
  assert.equal(result.canArchive, true)
})

test('T07 一次明确覆盖或单独体验决定；排除、撤回、错版、角色变化不会放行', () => {
  const record = layeredRecord()
  const flow = record.cases[0].flows[0]
  const product = record.decisions[0]
  const partial = structuredClone(record)
  partial.decisions[0].flows[0].exclude = ['check.failed']
  assert.match(review(partial).next, /G2 UX.*check.failed/)
  partial.cases[0].flows[0].required.shift()
  partial.cases[0].flows[0].excluded = [{ branch: 'check.failed', reason: '本次仅核对结果未知' }]
  partial.cases[0].surfaces.shift()
  assert.equal(review(partial).canImplement, true)
  const ux = { ...decision('ux', 'Review', 'v1'), flows: product.flows }
  delete product.flows
  assert.match(review(record).next, /G2 UX/)
  record.decisions.push(ux)
  flow.decision = ux.id
  assert.equal(review(record).canArchive, true)
  for (const patch of [{ role: 'visitor' }, { version: 'v0' }, { entry: 'details' }, { exclude: ['check.failed'] }]) {
    const copy = structuredClone(record)
    Object.assign(copy.decisions.at(-1).flows[0], patch)
    assert.match(review(copy).next, /G2 UX/)
  }
  ux.expiresAt = '2001-01-01T00:00:00Z'
  assert.match(review(record).next, /过期/)
  delete ux.expiresAt
  record.decisions.push({ ...ux, id: 'withdraw', supersedes: ux.id, result: 'revoked' })
  assert.match(review(record).next, /撤回/)
})

test('T08 反馈独立回退，多个冲突先查最早层', () => {
  for (const [feedback, next] of [['architecture', /G1/], ['ia', /G2 IA/], ['ux', /G2 UX/],
    ['ui', /G3/], ['implementation', /G5/], [['ui', 'ux', 'behavior'], /G1/]]) {
    const record = layeredRecord()
    record.cases[0].feedback = feedback
    assert.match(review(record).next, next)
    assert.ok(!review(record).canArchive)
  }
})

test('T09–T10 漏画、越权、不可见分支和多对多覆盖', () => {
  const record = layeredRecord()
  const row = record.cases[0]
  const unknown = row.surfaces.pop()
  assert.equal(review(record).reconciliation.status, '部分')
  assert.match(review(record).next, /G3.*unknown/)
  const both = row.surfaces.pop()
  assert.equal(review(record).reconciliation.status, '缺失')
  row.surfaces.push(both, unknown)
  unknown.uses[0].actions.push('notify')
  assert.equal(review(record).reconciliation.status, '冲突')
  assert.match(review(record).next, /G1.*notify.*越权/)
  unknown.uses[0].actions[1] = 'retry'
  assert.match(review(record).next, /G2 UX.*retry.*路径外/)
  unknown.uses[0].actions.pop()
  const branch = record.paths[0].steps[0].branches[1]
  branch.targets.push({ ...branch.targets[0], state: 'failed' })
  both.uses.push(unknown.uses[0])
  assert.equal(review(record).reconciliation.covered, 3)
  assert.equal(review(record).canImplement, true)
  assert.match(review(record).next, /G5/)
  branch.visible = false
  branch.targets = []
  branch.reason = '服务内部核对'
  both.uses.pop()
  row.surfaces.pop()
  assert.equal(review(record).canArchive, true)
  record.results[0].checks.pop()
  assert.match(review(record).next, /G5.*不可见/)
})

test('T12 成功主路径、旧版、错视口和模拟不能代验当前分支', () => {
  for (const change of [{ ref: 'Review@old/check.result-unknown' }, { role: 'visitor' }, { viewport: 'narrow' }]) {
    const record = layeredRecord()
    Object.assign(record.results[0].checks[1], change)
    assert.match(review(record).next, /G5.*unknown/)
  }
  for (const patch of [{ method: 'simulated' }, { build: 'b0' }, { outcome: 'fail' }]) {
    const record = layeredRecord()
    Object.assign(record.results[0], patch)
    assert.equal(review(record).canArchive, false)
  }
})

test('纯维护、无界面行为、局部视觉、权限和组合风险独立分级，未知影响不归零', () => {
  for (const [extra, p, v, risks] of [
    [{ engineering: 'docs' }, 'P0', 'V0', []], [{}, 'P0', 'V0', []],
    [{ behavior: 'local' }, 'P1', 'V0', []], [{ ui: 'local' }, 'P0', 'V1', []],
    [{ behavior: 'cross', ia: 'changed', ui: 'shared' }, 'P2', 'V2', []],
    [{ ui: 'reuse', combination: 'permissions' }, 'P2', 'V1', ['permissions']],
    [{ ui: 'reuse', combination: 'danger' }, 'P0', 'V1', ['danger']]
  ]) {
    const result = route({ ...baseImpact, ...extra, architecture: 'reuse', ux: extra.ui ? 'reuse' : 'none',
      reasons: { ia: '不变', ux: '无交互', ui: '无界面' } })
    assert.deepEqual([result.product, result.visual, result.risks], [p, v, risks])
    assert.equal(result.needsChange, p !== 'P0')
  }
  assert.throws(() => route({ ...baseImpact, behavior: 'unknown' }), /影响未知/)
  assert.throws(() => route({ ...baseImpact, reason: '待确认' }), /影响未知/)
})

test('完整、部分、缺失和冲突按必要部件判断，不能仅看已有画面', () => {
  const classify = (parts, assets) => coverage({ ...surface, parts, assets }, () => null).status
  assert.equal(classify(['button'], [button]), '完整')
  assert.equal(classify(['button', 'warning'], [button]), '部分')
  assert.equal(classify(['button'], []), '缺失')
  assert.equal(classify(['button'], [button, { ...button, source: 'other' }]), '冲突')
  const record = fixtureRecord()
  record.cases[0].surfaces[0].state = 'empty'
  assert.match(review(record).next, /G3.*状态/)
  assert.notEqual(review(record).classification.visual, 'V0')
})

test('拒绝、撤回、过期、部分授权、断链和排除项不能放行', () => {
  const current = decision('product', 'S1')
  const issue = delta => decisionIssue({ ...current, ...delta }, 'S1', 'product', 'S1', 'r1', () => true)
  assert.equal(issue({}), null)
  for (const delta of [{ by: 'TBD' }, { time: '' }, { actor: 'agent' }, { by: 'Codex' },
    { result: 'revoked' }, { result: 'rejected' },
    { version: 'r0' }, { expiresAt: '2000-01-01T00:00:00Z' }, { exclude: ['S1'] },
    { scenarios: ['S2'] }, { type: 'direction' }]) assert.ok(issue(delta))
  assert.match(decisionIssue(current, 'S1', 'product', 'S1', 'r1', () => false), /断链/)
  const record = fixtureRecord()
  record.decisions.push({ ...current, id: 'withdrawal', supersedes: current.id, result: 'revoked' })
  assert.match(review(record).next, /G1.*撤回/)
})

test('按依赖裁剪 G0–G6，风险独立授权，检查 IA 和共享组件使用方', () => {
  const record = fixtureRecord()
  const row = record.cases[0]
  assert.equal(review(record).canArchive, true)
  assert.equal(review(record).gates[2].status, '不适用')
  row.impact = { ...row.impact, ia: 'changed', ui: 'shared', risks: ['deploy'] }
  assert.match(review(record).next, /G2/)
  Object.assign(row, { ia: 'IA-1', roles: '成员', entry: '工作区', returnTo: '原筛选' })
  row.decisions.ia = 'D-ia'
  record.decisions.push(decision('ia', row.ia))
  row.consumers = ['list', 'details']
  row.checkedConsumers = ['list']
  assert.match(review(record).next, /G3.*共享/)
  row.checkedConsumers.push('details')
  row.decisions.visual = 'D-composition'
  record.decisions.push(decision('composition', 'S1'))
  assert.match(review(record).next, /G4.*risk/)
  row.decisions.risks = { deploy: 'D-risk' }
  record.decisions.push(decision('risk', 'deploy'))
  assert.equal(review(record).canImplement, true)
  row.plan.environment = ''
  assert.match(review(record).next, /G4/)
})

test('区分需求、视觉、实现偏差；模拟、未验、无验收与旧构建不能归档', () => {
  const record = fixtureRecord()
  for (const [feedback, expected] of [['behavior', 'G1'], ['design', 'G3'], ['implementation', 'G5']]) {
    record.cases[0].feedback = feedback
    assert.ok(review(record).next.startsWith(expected))
  }
  for (const delta of [{ method: 'simulated' }, { method: 'unverified' }, { build: 'old' },
    { actual: 'TODO' }, { revision: 'r0' }, { outcome: 'fail' }]) {
    const copy = fixtureRecord()
    Object.assign(copy.results[0], delta)
    assert.match(review(copy).next, /G5/)
    assert.equal(review(copy).canArchive, false)
  }
  const missing = fixtureRecord()
  missing.decisions.pop()
  assert.equal(review(missing).canImplement, true)
  assert.match(review(missing).next, /G6/)
})

function fixture(t, mode = 'bootstrap', local = false, noDesign = false, current = local) {
  const root = fs.mkdtempSync(path.join(local ? os.tmpdir() : repo, '.pf-change-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const run = (command, args) => execFileSync(command, args, { cwd: root, encoding: 'utf8',
    env: { ...process.env, OPENSPEC_TELEMETRY: '0', DO_NOT_TRACK: '1', XDG_CONFIG_HOME: root } })
  const cli = (...args) => JSON.parse(run(process.execPath, [path.join(repo, 'productflow.js'), ...args, '--json']))
  const file = name => path.join(root, name)
  function put(name, text) {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true })
    fs.writeFileSync(file(name), text)
  }
  if (!local) run('git', ['init', '-q'])
  const init = ['init', '--mode', mode]
  if (mode === 'adopt') {
    put('existing.md', '# 存量项目\n核对单条记录 Complete@a1')
    init.push('--review', cli(...init).review, '--scope', noDesign ? 'rules,ia' : 'rules,ia,design',
      '--source', 'product=existing.md')
  }
  cli(...init, '--apply', cli(...init).token)
  if (mode === 'bootstrap') put('docs/product/README.md', '# 合成项目\n核对单条记录 Complete@a1')
  put('docs/product/ia.md', 'IA-1 列表')
  put('design/README.md', '正式 main#B1@v1')
  put(folder + '/proposal.md', '# Review\n\n## Why\n\nReview the selected item.\n\n## What Changes\n\n- Enable review.\n\n## Impact\n\n- Affected specs: review\n')
  put(folder + '/design.md', '# Review\nOnly the selected item can change.\nReview@v1\n')
  put(folder + '/tasks.md', '## 1. Review\n\n- [x] 1.1 Review target\n')
  put(folder + '/specs/review/spec.md', [
    '## ADDED Requirements', '', '### Requirement: Review one item',
    'The application MUST update the selected item only.', '',
    '#### Scenario: S1 Review one item', '- **WHEN** a member confirms review',
    '- **THEN** only that item changes', ''
  ].join('\n'))
  put(folder + '/evidence/decision.md', 'Synthetic decision source, not real authorization.')
  put(folder + '/evidence/result.md', 'Synthetic fixture only.')
  const save = record => put(filename, JSON.stringify(record))
  const read = () => cli('doctor', '--change', change).changes[0]
  const f = { put, save, read, cli, run, file }
  // Historical format-2 tests exercise the matching frozen kit.
  if (!current) renderKit(f,'0.5.0')
  return f
}

function renderKit({ put, file }, release = format3Release) {
  const project = JSON.parse(fs.readFileSync(file(projectPath),'utf8'))
  if (project.format === 2) {
    delete project.initialProfile
    Object.assign(project, {format:1,platform:'web'})
    put(projectPath,JSON.stringify(project))
  }
  const block = entry('\n', release)
  put('AGENTS.md', block + '\n')
  if (release === '0.5.0') fs.rmSync(file('.productflow/workflows/discovery.md'),{force:true})
  for (const [name, body] of Object.entries(managed(project.platform, release))) put(name, body)
  put(manifestPath, JSON.stringify(manifest(project,block,release)))
}

function modernRecord() {
  const record = layeredRecord()
  record.format = 3
  record.assets = [{ id: 'Button', status: 'formal', part: 'button', designSource: 'main',
    object: 'B1', version: 'v1', decision: 'D-design' }]
  for (const s of record.cases[0].surfaces) s.assets = [{ id: 'Button', version: 'v1' }]
  for (const s of record.decisions[2].surfaces) s.refs = [branchRef(s.state)]
  for (const r of record.results) for (const c of r.checks) c.entry = 'list'
  return record
}

test('D01–06 保留字段与写入冲突、局部和整体恢复不能混用',()=>{
  const r = modernRecord()
  const a = r.abilities[0], p = r.paths[0], branch = p.steps[0].branches[0]
  a.fields = [{id:'held',mode:'owned',source:'reservation',writer:a.owner}]
  a.transitions = [{id:'resend',before:'failed',after:'waiting',writer:a.owner,action:'retry',writes:['held'],result:'pending'}]
  branch.effects = [{transition:'Complete@a1/resend',entry:p.entry,before:'failed',after:'waiting',result:'pending',recovery:'back'}]
  branch.recoveryScope = {kind:'local',object:'seat',keep:['held'],clear:['error'],repeat:'等待',stale:'忽略'}
  const audit = ()=>auditJourney(r.cases[0],[a],[p])
  assert.match(audit().product.join(),/保留/)
  a.transitions[0].writes = []
  assert.deepEqual(audit().product,[])
  branch.recoveryScope.clear.push('held')
  assert.match(audit().ux.join(),/恢复对象/)
  for (const kind of ['context','empty']) {
    branch.recoveryScope = {kind,object:'search',keep:[],clear:['held'],repeat:'等待',stale:'忽略'}
    assert.deepEqual(audit().ux,[])
    delete branch.recoveryScope.stale
    assert.match(audit().ux.join(),/迟到/)
  }
})

test('D10–12 同状态对账：错入口、错稿、错范围、截图代点击、额外动作均不放行',t=>{
  const f = fixture(t)
  renderKit(f)
  const r = modernRecord()
  const b = r.paths[0].steps[0].branches[0]
  b.recoveryScope = {kind:'local',object:'seat',keep:['held'],clear:['error'],repeat:'等待',stale:'忽略'}
  for (const result of r.results) {
    Object.assign(result.checks[0],{scope:'local',object:'seat'})
    if (result.layer==='design') result.checks[0].design='main#B1@v1'
  }
  const click = {...r.results[0],layer:'interaction',id:'click',checks:[
    {...r.results[0].checks[0],actions:['retry'],implementation:'Seat.retry'}]}
  r.results.push(click)
  const read = ()=>{f.save(r);return f.read().cases[0]}
  const pass = read()
  assert.equal(pass.canArchive,true,pass.next)
  assert.ok(pass.delivery.rows[0].observations.some(o=>o.implementation==='Seat.retry'))
  for (const patch of [{scope:'context'},{entry:'other'},{actions:['retry','refresh']},{state:'other'}]) {
    const old = click.checks[0]
    click.checks[0] = {...old,...patch}
    assert.match(read().next,/G5/)
    click.checks[0] = old
  }
  click.artifact = 'photo.png'
  f.put(folder+'/evidence/photo.png','not an interaction')
  r.owned.push(folder+'/evidence/photo.png')
  assert.match(read().gates[5].reason,/截图/)
  click.artifact='result.md'
  r.results[1].checks[0].design='main#B2@v1'
  assert.match(read().gates[5].reason,/设计对象/)
})

function confirmOverlay(record, data) {
  const [base, variant] = record.paths
  const scope = binding({ ...data,source:base.from,sha256:base.sha256 },variant)
  record.decisions[4].flows[0].binding = scope
  for (const result of record.results.slice(3)) for (const c of result.checks) c.binding = scope
}

function twoEntries(f) {
  const record = modernRecord()
  const base = record.paths[0]
  const data = { ...base }
  delete data.source
  const file = 'docs/product/paths.json'
  f.put(file, JSON.stringify({ paths: [data] }))
  record.owned.push(file)
  record.paths[0] = { id: 'Review', version: 'v1', from: file, sha256: digest(data) }
  const edits = base.steps[0].branches.map(b => ({ branch: 'check.' + b.id, reason: '观察员只读',
    end: '返回工作台', deny: b.allow }))
  record.paths.push({ id: 'Desk', version: 'd1', source: 'change:design.md', base: { id: 'Review', version: 'v1' },
    role: 'reader', entry: 'desk', edits })
  f.put(folder + '/design.md','Desk@d1')
  const spec = folder + '/specs/review/spec.md'
  f.put(spec, fs.readFileSync(f.file(spec),'utf8') + '\n#### Scenario: S2 Reader\n')
  const row = structuredClone(record.cases[0])
  const ref = id => 'Desk@d1/check.' + id
  row.id = 'S2'
  row.flows[0] = { ...row.flows[0], id: 'Desk', version: 'd1', decision: 'D-reader' }
  row.decisions.product = 'D-reader'
  row.decisions.acceptance = 'D-done'
  for (const surface of row.surfaces) surface.uses = [{ ref: ref(surface.state), actions: [] }]
  record.cases.push(row)
  record.decisions[1].scenarios.push('S2')
  record.decisions[2].scenarios.push('S2')
  for (const s of record.decisions[2].surfaces) s.refs.push(ref(s.state))
  record.decisions.push({ ...decision('product','S2'), id: 'D-reader', scenarios: ['S2'],
    flows: [{ path: 'Desk', version: 'd1', base: 'Review@v1', role: 'reader', entry: 'desk',
      branches: row.flows[0].required, exclude: [] }] },
  { ...decision('acceptance','S2','b1'), id: 'D-done', scenarios: ['S2'] })
  for (const r of [...record.results]) record.results.push({ ...r, id: r.id + '2', scenarios: ['S2'],
    checks: r.checks.map(c => ({ ...c, role: 'reader', entry: 'desk', base: 'Review@v1', ref: ref(c.state) })) })
  confirmOverlay(record,data)
  return { record, file, data }
}

test('R06–R07 共享定义、角色入口差异和来源范围；零写入、按依赖失效', t => {
  const f = fixture(t)
  renderKit(f)
  const { record, file, data } = twoEntries(f)
  f.run('git',['add','--',file])
  f.run('git',['-c','user.name=Fixture','-c','user.email=test@example.invalid','commit','-qm','shared path'])
  record.head = f.run('git',['rev-parse','HEAD']).trim()
  f.save(record)
  const snapshot = () => [fs.readFileSync(f.file('.git/index')), f.run('git',['ls-files','--stage']), ...fs.readdirSync(f.file('.'),
    { recursive: true }).filter(n => !n.startsWith('.git') && fs.statSync(f.file(n)).isFile())
    .sort().map(n => [n,fs.statSync(f.file(n)).mtimeMs,digest(fs.readFileSync(f.file(n),'utf8'))])]
  const before = snapshot()
  const report = f.read()
  assert.equal(report.format3Ready, true, report.next)
  assert.deepEqual(report.trace['fact:paths:Review@v1'],['S1','S2'])
  assert.deepEqual(report.cases[0].preview.impactLinks.find(l=>l.link==='paths:Review@v1').related,['S2'])
  assert.deepEqual(report.cases.map(c => c.preview.paths[0].steps[0].branches[0].allow),[['retry'],[]])
  assert.deepEqual(report.cases.map(c => c.preview.paths[0].steps[0].branches[0].end),['返回原列表与焦点','返回工作台'])
  assert.deepEqual(f.read(),report)
  assert.deepEqual(snapshot(),before)
  f.put('design/README.md','候选 main#B1@v1')
  assert.match(f.read().summary.question,/list.*Review@v1.*G3/)
  f.put('design/README.md','正式 main#B1@v1')
  f.put(folder + '/design.md','Desk@d2')
  assert.deepEqual(f.read().cases.map(c => c.canImplement),[true,false])
  f.put(folder + '/design.md','Desk@d1')
  for (const delta of [{ version: 'v2' },{ start: 'broken' }]) {
    f.put(file,JSON.stringify({ paths: [{ ...data,...delta }] }))
    const invalid = f.read()
    assert.deepEqual(invalid.cases.map(c => c.canImplement),[false,false])
    for (const row of invalid.cases) assert.match(row.preview.issues[0],/版本或内容摘要变化/)
  }
  fs.unlinkSync(f.file(file))
  const missing = f.read()
  assert.match(missing.next,/G0.*paths.json/)
  assert.match(missing.cases[0].preview.issues[0],/断链/)
  fs.symlinkSync(f.file(filename),f.file(file))
  assert.match(f.read().cases[0].preview.issues[0],/拒绝链接/)
  record.paths[0].from = '../outside.json'
  f.save(record)
  assert.match(f.read().cases[0].preview.issues[0],/越界/)
})

test('R07 排除优先，不共享入口实测，不放宽权限或批准，不接纳循环和冲突', t => {
  const f = fixture(t)
  renderKit(f)
  const { record, file, data } = twoEntries(f)
  for (const mutate of [
    (p,r) => { p.base.id = 'Desk'; p.base.version = 'd1' },
    p => { p.base.version = 'v2' }, p => { p.edits[0].end = '' }, p => { p.edits[0].end = '另一个出口' },
    p => { p.edits[0].allow = ['notify'] }, p => { p.edits[0].deny = [] },
    p => { p.edits.push(p.edits[0]) },
    (p,r) => { r.decisions[4].flows[0].exclude = ['check.failed'] },
    (p,r) => { r.decisions[2].surfaces[0].exclude = ['Desk@d1/check.failed'] },
    (p,r) => { r.cases[1].surfaces[0].uses[0].actions.push('retry') }
  ]) {
    const copy = structuredClone(record)
    mutate(copy.paths[1],copy)
    f.save(copy)
    assert.deepEqual(f.read().cases.map(c => c.canImplement),[true,false])
  }
  const other = { ...target, state: 'failed', viewport: 'mobile', parts: ['button'] }
  data.steps[0].branches[0].targets.push(other)
  f.put(file, JSON.stringify({paths:[data]}))
  record.paths[0].sha256 = digest(data)
  record.paths[1].edits[0].excludeTargets = [other]
  confirmOverlay(record,data)
  f.save(record)
  assert.deepEqual(f.read().cases.map(c => c.canArchive),[false,true])
  record.results[3].checks[0].entry = 'list'
  f.save(record)
  assert.match(f.read().cases[1].next,/G5.*实测入口/)
})

test('R07 参与能力和交接动作反查，拒绝无依据的跨模块写入', t => {
  const f = fixture(t)
  renderKit(f)
  const r = modernRecord()
  r.cases[0].impact.behavior = 'cross'
  f.save(r)
  assert.match(f.read().next,/跨模块/)
  f.put('docs/product/README.md','Complete@a1 Follow@a1')
  r.abilities.push({ ...structuredClone(r.abilities[0]), id: 'Follow', object: '跟进', owner: '客户' })
  r.cases[0].handoffs = [{ to: { id:'Follow',version:'a1' }, path:'Review@v1', branch:'check.failed',
    action:'retry',entry:'list' }]
  f.save(r)
  const report = f.read()
  assert.equal(report.ready,true,report.next)
  assert.deepEqual(report.trace['fact:abilities:Follow@a1'],['S1'])
  r.abilities[1].roles[0].allow = []
  f.save(r)
  assert.match(f.read().next,/交接/)
})

test('R08 隔离实测、缺项和写入许可不代替正式决定', t => {
  const f = fixture(t)
  renderKit(f)
  const r = modernRecord()
  const row = r.cases[0]
  r.decisions[0].actor = 'simulated'
  row.trial = { candidate: { id:'Draft', version:'v2' }, scope: 'scratch', decision:'D-isolation',
    environment:'isolated', build:'p1', artifact:'trial/prototype.json', results: [
      { ...r.results[0], environment:'isolated', build:'p1', candidate:'Draft@v2', artifact:'trial/test.md' },
      { test:'production',method:'unverified' }] }
  f.put(folder + '/evidence/trial/test.md','local only')
  f.put(folder + '/evidence/trial/prototype.json','{"build":"p1"}')
  const permit = { ...decision('isolation','Draft@v2'), task:row.task, scope:'scratch', environment:'isolated' }
  r.decisions.push(permit)
  f.save(r)
  const report = f.read()
  const trial = report.cases[0].trial
  assert.equal(trial.canExplore,true)
  assert.equal(trial.artifact,'trial/prototype.json')
  assert.equal(trial.actual.length,1)
  assert.deepEqual(trial.unverified,['production'])
  assert.equal(report.cases[0].canImplement,false)
  assert.equal(report.ready,false)
  const text = f.run(process.execPath,[path.join(repo,'productflow.js'),'doctor','--change',change])
  assert.match(text,/候选.*Draft.*隔离许可.*实际验证.*未验/)
  for (const delta of [{ actor:'simulated' },{ task:'other' },{ scope:'prod' },{ time:'2999-02-01T00:00:00Z' },
    { expiresAt:'2020-01-01' },{ result:'revoked' }]) {
    r.decisions[r.decisions.length-1] = { ...permit,...delta }
    f.save(r)
    const blocked = f.read().cases[0].trial
    assert.equal(blocked.canExplore,false)
    assert.deepEqual(blocked.actual,trial.actual)
    if (delta.time) assert.match(blocked.issue,/尚未生效/)
  }
  r.results[0].artifact = 'trial/test.md'
  f.save(r)
  assert.match(f.read().next,/隔离结果/)
})

test('R09 新旧方法和格式只读分流，不以旧结论代签', t => {
  const f = fixture(t)
  const record = modernRecord()
  f.save(record)
  const before = fs.readFileSync(f.file(filename),'utf8')
  assert.match(f.read().next,/旧包仅可预览/)
  renderKit(f)
  assert.equal(f.read().format3Ready,true)
  assert.equal(fs.readFileSync(f.file(filename),'utf8'),before)
  f.save(layeredRecord())
  const old = f.read()
  assert.equal(old.legacyReady,true)
  assert.equal(old.ready,false)
  assert.equal(old.cases[0].canImplement,false)
  f.save({ ...record,format:2 })
  assert.match(f.read().next,/混入/)
  f.save({ ...record,format:4 })
  assert.match(f.read().next,/未知/)
})

test('R04、R08–R10 开发包示例不放行，多任务不转授，候选不能充当正式稿', t => {
  const f = fixture(t,'adopt')
  renderKit(f)
  const template = fs.readFileSync(f.file('.productflow/templates/evidence.md'),'utf8')
  const example = JSON.parse(template.split('```json')[1].split('```')[0])
  f.save(example)
  const sample = f.read()
  assert.equal(sample.cases[0].work.mode,'快速维护')
  assert.equal(sample.cases[0].canImplement,false)
  const r = modernRecord()
  r.assets[0].status = 'candidate'
  f.save(r)
  assert.match(f.read().next,/候选不能/)
  r.assets[0].status = 'formal'
  r.taskLinks = [{ task:'2', scenario:'S1', stage:'implementation', decision:'D-implementation', basis:'第二端' }]
  f.put(folder + '/tasks.md','- [x] 1.1 Review\n- [x] 2 Others')
  f.save(r)
  assert.match(f.read().next,/G4.*批准范围/)
  assert.equal(f.cli('doctor').version,format3Release)
  assert.ok(!Object.keys(managed('none',format3Release)).some(name => name.includes('pencil')))
})

test('R10 同一句小改按实际影响升级，不需要新建证据台账', () => {
  const impact = { ...baseImpact, reason:'小改', architecture:'none', ux:'none',
    reasons:{ architecture:'未改', ia:'未改', ux:'未改', ui:'未改' } }
  assert.equal(workMode({ ...impact,engineering:'docs' }).mode,'快速维护')
  const filter = { ...impact,behavior:'local',architecture:'reuse',ux:'changed',ui:'reuse' }
  assert.equal(workMode(filter).mode,'局部迭代')
  for (const behavior of ['cross','permissions']) assert.equal(workMode({ ...filter,behavior }).mode,'完整功能')
  assert.equal(workMode({ ...filter,ui:'shared' }).mode,'系统演进')
  assert.throws(() => workMode({ ...impact,ux:'changed' }),/行为/)
})

test('R11–R12 两平台可发现业务方法，派生和只读字段不产生写权', () => {
  for (const platform of ['web','none']) {
    const files = managed(platform,format3Release)
    const graph = manifest({ platform,sources:{} },entry('\n',format3Release),format3Release).dependencies
    for (const skill of ['bootstrap','inventory','ia','change','ux','acceptance']) {
      const file = '.agents/skills/productflow-' + skill + '/SKILL.md'
      assert.ok(graph[file].includes('.productflow/workflows/discovery.md'))
      for (const dep of graph[file]) assert.ok(dep === projectPath || files[dep],dep)
    }
    assert.match(files['.productflow/workflows/discovery.md'],/遗漏.*不证明缺一个页面/)
    assert.equal(!!files['.productflow/workflows/visual.md'],platform === 'web')
  }
  const a = layeredRecord().abilities[0]
  a.fields = [{ id:'stage',source:'import',mode:'readonly' },{ id:'recent',source:'events',mode:'derived',rule:'按完成时间倒序' }]
  const audit = () => auditJourney({},[a],[]).product
  assert.deepEqual(audit(),[])
  delete a.fields[1].rule
  a.fields[0].writer = '销售'
  assert.match(audit().join(),/不能写入.*派生规则/)
  a.fields = [{ id:'stage',mode:'owned',writer:'另一模块',source:'spec' }]
  assert.match(audit().join(),/职责冲突/)
})

test('R13–R14 一步可成立，多结果提示取舍，错误重放及断链不能实施', t => {
  const f = fixture(t)
  renderKit(f)
  const r = modernRecord()
  const a = r.abilities[0]
  const b = r.paths[0].steps[0].branches[0]
  const effect = { transition:'Complete@a1/save',entry:'list',before:'pending',after:'done',result:'saved',recovery:'保留记录号' }
  a.fields = [{ id:'state',mode:'owned',source:'spec',writer:a.owner }]
  a.transitions = [{ id:'save',action:'retry',writer:a.owner,before:'pending',after:'done',result:'saved',writes:['state'] }]
  b.effects = [effect]
  f.save(r)
  assert.equal(f.read().ready,true)
  effect.retry = true
  f.save(r)
  assert.match(f.read().next,/G2.*不得重放/)
  delete effect.retry
  effect.entry = 'detail'
  f.save(r)
  assert.match(f.read().next,/G2.*入口/)
  effect.entry = 'list'
  effect.transition = 'Complete@a1/wrong'
  f.save(r)
  assert.match(f.read().next,/G1.*断链/)
  effect.transition = 'Complete@a1/save'
  b.allow.push('schedule')
  a.roles[0].allow.push('schedule')
  a.transitions.push({ ...a.transitions[0],id:'schedule',action:'schedule',after:'pending',result:'failed' })
  b.effects.push({ ...effect,transition:'Complete@a1/schedule',after:'pending',result:'failed',recovery:'只补任务' })
  assert.match(auditJourney(r.cases[0],[a],r.paths).questions[0],/拆分决定/)
  assert.match(managed('web',format3Release)['.productflow/templates/experience.md'],/未做真实试用标假设/)
})

test('R15 同一观察按最早分歧回退，保留拒绝与复测依据', t => {
  const f = fixture(t)
  renderKit(f)
  const r = modernRecord()
  const review = { observation:'窄窗合并按钮',assumption:'同时提交',option:'保留确认',cost:'多一次操作',
    scope:'S1',reason:'避免重复',retest:'注入部分失败',status:'open' }
  for (const [layers,gate] of [[['ui','behavior'],'G1'],[['ui','ux'],'G2'],[['ui'],'G3'],[['implementation'],'G5']]) {
    r.cases[0].reviews = [{...review,layers}]
    f.save(r)
    const row = f.read().cases[0]
    assert.equal(row.next.slice(0,2),gate)
    assert.equal(row.preview.reviews[0].gate,gate)
    assert.equal(row.canImplement,gate === 'G5')
  }
  r.cases[0].reviews[0].status = 'rejected'
  f.save(r)
  assert.equal(f.read().ready,true)
  assert.throws(() => reviewJourney([review]),/联合复核/)
})

test('R25 相同角色、样本、实测和权限，对照共同定义次数与必要分支', t=>{
  const f=fixture(t)
  const {record,data}=twoEntries(f)
  const old=structuredClone(record)
  old.format=2
  delete old.assets
  old.paths=[{...data,source:'change:design.md'},{
    ...structuredClone(data),source:'change:design.md',id:'Desk',version:'d1',entry:'desk',role:'reader'}]
  for(const branch of old.paths[1].steps[0].branches){
    branch.deny.push(...branch.allow)
    branch.allow=[]
    branch.end='返回工作台'
  }
  for(const row of old.cases) for(const s of row.surfaces)s.assets=[button]
  f.put(folder+'/design.md','Review@v1 Desk@d1')
  f.save(old)
  const before=f.read()
  assert.equal(before.ready,true,before.next)
  renderKit(f)
  f.save(record)
  const after=f.read()
  assert.equal(after.ready,true,after.next)
  const required=r=>r.cases.map(c=>[c.requirements,c.reconciliation,c.evidence.map(e=>e.id)])
  assert.deepEqual(required(after),required(before))
  assert.deepEqual(after.decisions,before.decisions)
  assert.deepEqual(after.cases.map(c=>c.reconciliation.required),[2,2])
  assert.equal(old.paths.filter(p=>p.steps).length,2)
  assert.equal([data,...record.paths].filter(p=>p.steps).length,1)
  assert.equal(old.cases.flatMap(c=>c.surfaces).flatMap(s=>s.assets).length,4)
  assert.equal(record.assets.length,1)
  assert.deepEqual(f.read(),after)
})

test('R21–R23、R25 同一项目连续维护、筛选、跨模块、局部否决与撤回',t=>{
  const f=fixture(t)
  renderKit(f)
  const {record,file}=twoEntries(f)
  const [first,second]=record.cases
  const original=structuredClone(record)
  const read=name=>fs.readFileSync(f.file(name),'utf8')
  const baseline=[read(file),read('design/README.md')]
  f.save(record)
  assert.equal(f.read().ready,true)
  const copy={...baseImpact,engineering:'docs',architecture:'none',ux:'none',
    reasons:{architecture:'未变',ia:'未变',ux:'未变',ui:'未变'}}
  assert.equal(workMode(copy).mode,'快速维护')
  f.put('notes.md','Fix spelling')
  assert.equal(f.read().ready,true)
  assert.notEqual(workMode({...copy,behavior:'local'}).mode,'快速维护')
  const items=[{id:1,name:'Mira'},{id:2,name:'Leo'}]
  const filter=q=>items.filter(x=>x.name.includes(q))
  assert.deepEqual(filter('absent'),[])
  assert.deepEqual(filter(''),items)
  first.plan.scope='筛选无匹配可清除，返回保留条件'
  first.revision='r2'
  f.save(record)
  const local=f.read()
  assert.equal(local.cases[0].work.mode,'局部迭代')
  assert.deepEqual(local.cases.map(c=>c.canImplement),[false,true])
  for(const d of record.decisions.filter(d=>['product','implementation'].includes(d.type)&&d.scenarios.includes('S1'))){
    const next={...d,id:d.id+'2',scenarios:['S1'],version:'r2',revision:'r2',supersedes:d.id}
    record.decisions.push(next)
    first.decisions[d.type]=next.id
    if(d.type==='product')first.flows[0].decision=next.id
  }
  f.save(record)
  assert.deepEqual(f.read().cases.map(c=>c.canImplement),[true,true])
  assert.equal(f.read().cases[0].canArchive,false)
  first.impact.behavior='cross'
  first.revision='r3'
  f.put('docs/product/README.md','Complete@a1 Follow@a1')
  record.abilities.push({...structuredClone(record.abilities[0]),id:'Follow',object:'后续',owner:'任务中心'})
  first.handoffs=[{to:{id:'Follow',version:'a1'},path:'Review@v1',entry:'list',branch:'check.failed',action:'retry'}]
  f.save(record)
  assert.equal(f.read().cases[0].canImplement,false)
  for(const d of record.decisions.filter(d=>d.version==='r2')){
    const next={...d,id:d.id+'3',version:'r3',revision:'r3',supersedes:d.id}
    record.decisions.push(next)
    first.decisions[d.type]=next.id
    if(d.type==='product')first.flows[0].decision=next.id
  }
  f.save(record)
  const cross=f.read()
  assert.equal(cross.cases[0].work.mode,'完整功能')
  assert.equal(cross.cases[0].canImplement,true)
  const notes=[],tasks=new Map()
  function arrange(id,outcome){
    if(!notes.includes(id)) notes.push(id)
    if(tasks.has(id)) return 'verified'
    if(outcome==='fail') return 'partial'
    tasks.set(id,notes.indexOf(id))
    return outcome==='lost'?'unknown':'saved'
  }
  assert.equal(arrange(1,'fail'),'partial')
  assert.equal(tasks.size,0)
  assert.equal(arrange(1,'lost'),'unknown')
  assert.equal(arrange(1),'verified')
  assert.deepEqual(notes,[1])
  assert.deepEqual([...tasks.keys()],[1])
  assert.equal(tasks.has(2),false)
  first.impact.ui='shared'
  first.consumers=['S1','S2']
  first.checkedConsumers=['S1']
  record.decisions.push({...decision('composition','S1','r3'),id:'reject',result:'rejected'})
  first.decisions.visual='reject'
  f.save(record)
  const shared=f.read()
  assert.equal(shared.cases[0].work.mode,'系统演进')
  assert.deepEqual(shared.trace['design:main#B1@v1'],['S1','S2'])
  assert.deepEqual(shared.cases.map(c=>c.canImplement),[false,true])
  record.decisions.push({...record.decisions[4],id:'withdraw',supersedes:second.flows[0].decision,result:'revoked'})
  f.save(record)
  assert.match(f.read().cases[1].next,/撤回/)
  assert.deepEqual(record.decisions.slice(0,original.decisions.length),original.decisions)
  assert.deepEqual([read(file),read('design/README.md')],baseline)
})

test('R19 覆盖完整仍需处理危险提示，偏好不代签', t=>{
  const f=fixture(t)
  renderKit(f)
  const r=modernRecord()
  const row=r.cases[0]
  row.quality=['日期无列义','仅颜色表示状态','不可撤销未提示'].map(observation=>({
    observation,scope:'S1',risk:'required',status:'open',goal:'确认回电',impact:'误办',
    suggestion:'补文字',retest:'低窄窗核对'}))
  f.save(r)
  const state=f.read().cases[0]
  assert.equal(state.reconciliation.status,'完整')
  assert.match(state.next,/G3.*日期.*颜色.*不可撤销/)
  for(const item of row.quality)Object.assign(item,{status:'resolved',evidence:'result.md'})
  row.quality.push({...row.quality[0],observation:'偏好深色',risk:'preference',status:'open'})
  f.save(r)
  assert.equal(f.read().ready,true)
})

test('R01 只认唯一正式字段，旧结论只读保留', t => {
  const { put, save, read } = fixture(t)
  save(layeredRecord())
  const index = 'design/README.md'
  const header = '| 备注 | 正式引用 | 状态 |\n|---|---|---|\n'
  for (const ok of ['正式 main#B1@v1', '正式 main#B1@v1 替代 main#B1@old',
    '| 正式 | main#B1@v1 | 可用 |', header + '| 旧 | main#B1@v1 | 正式 |']) {
    put(index, ok)
    assert.equal(read().ready, true)
  }
  for (const bad of ['正式 main#B1@v2', '正式 main#B1@v2 替代 main#B1@v1', '| 正式 | other#new@2 | 替代 main#B1@v1 |',
    header + '| main#B1@v1 | other#new@2 | 正式 |', '候选 main#B1@v1',
    '~~~\n正式 main#B1@v1\n~~~', '## 示例\n正式 main#B1@v1', '> 正式 main#B1@v1']) {
    put(index, bad)
    const row = read().cases[0]
    assert.equal(row.canImplement, false)
    assert.match(row.next, /G3.*README.md:\d/)
    if (bad.includes('替代')) assert.equal(row.previousG3.status, '通过')
  }
  for (const conflict of ['正式 main#B1@v1 other#new@2', '正式 main#B1@v1\n撤回 main#B1@v1',
    '正式 main#B1@v1\n撤回 main#B1@v1 <!-- 过期 -->',
    '正式 main#B1@v1\n<!-- 备注\n--> 正式 main#B1@v2 <!-- 新版 -->',
    '| 状态 | 未知 |\n|---|---|\n| 正式 | main#B1@v1 |',
    '| 状态 | 引用 | 正式引用 |\n|---|---|---|\n| 正式 | main#B1@v1 | other#new@2 |']) {
    put(index, conflict)
    assert.match(read().next, /裁决.*README.md:\d.*(列|引用)/)
  }
})

test('B02–05 范围复用：整目录超限、显式历史依赖、增删、漂移和扩围', t => {
  const f = fixture(t,'bootstrap',true)
  const record = modernRecord()
  delete record.head
  record.targets = ['src/new.js']
  f.save(record)
  for (let i=0;i<9;i++) {
    const name = 'docs/screenshots/'+i+'.png'
    f.put(name,'')
    fs.truncateSync(f.file(name),16*1024*1024)
  }
  const base = ['baseline','--change',change]
  const reject = (args,re) => assert.throws(()=>f.cli(...args),error=>re.test(JSON.parse(error.stdout).next))
  reject(base,/128 MiB/)
  const task = [...base,'--task-scope']
  const history = 'docs/screenshots/0.png'
  const preview = f.cli(...task,'--read-only')
  assert.equal(preview.canApply,false)
  assert.ok(preview.coverage.bytes < 1024*1024)
  assert.ok(preview.info.coverage.overBudget)
  assert.equal(new Map(preview.items[0].rows).get('src/new.js'),null)
  const args = [...task,'--include',history,'--include',history]
  const p = f.cli(...args)
  assert.equal(p.coverage.bytes,preview.coverage.bytes+16*1024*1024)
  assert.equal(p.scope.members.filter(m=>m.file===history).length,1)
  assert.equal(f.cli(...args).token,p.token)
  f.put(history,'updated')
  reject([...args,'--apply',p.token],/过期/)
  record.origin = f.cli(...args,'--apply',f.cli(...args).token).origin
  f.save(record)
  assert.equal(f.cli(...args).action,'unchanged')
  const report = f.read()
  assert.equal(report.ready,true,JSON.stringify(report.comparison))
  f.put('docs/screenshots/1.png','unrelated')
  assert.equal(f.read().ready,true)
  f.put(history,'drift')
  assert.match(f.read().comparison.affected.S1.join(), /screenshots/)
  f.put(history,'updated')
  f.put('src/new.js','new')
  assert.equal(f.read().ready,false)
  fs.unlinkSync(f.file('src/new.js'))
  record.targets.push('another.js')
  f.save(record)
  assert.match(f.read().comparison.issues.join(),/范围变化/)
  reject([...task,'--include','missing.js'],/缺少必要/)
  reject([...task,'--include','.env'],/排除/)
  reject([...task,'--include','../other'],/非法/)
  reject([...task,'--include',filename],/自引用/)
  fs.truncateSync(f.file(history),17*1024*1024)
  reject(args,/单文件/)
})

test('A05–06 非仓库跨进程核实增改删、权限、依赖漂移、缺基线与 Git 切换', t => {
  const f = fixture(t, 'bootstrap', true)
  const record = modernRecord()
  delete record.head
  f.put('old.js','old')
  f.put('edit.js','original')
  const args = ['baseline','--change',change]
  const plan = f.cli(...args)
  assert.ok(!fs.existsSync(f.file(plan.file)))
  const saved = f.cli(...args,'--apply',plan.token)
  assert.equal(f.cli(...args).action,'unchanged')
  record.origin = saved.origin
  fs.unlinkSync(f.file('old.js'))
  f.put('new.js','new')
  f.put('edit.js','edited')
  const start = new Map(plan.items[0].rows)
  const now = new Map(f.cli(...args).items[0].rows)
  const names = ['old.js','edit.js','new.js']
  record.owned = [filename,...names]
  record.decisions.find(d=>d.type === 'implementation').files = names
  record.review = { files:names.map(file=>({file,before:start.get(file) ?? null,
    after:now.get(file) ?? null,cases:['S1']})) }
  record.review.inputs = reviewInputs(record)
  f.save(record)
  assert.equal(f.read().ready,true,JSON.stringify(f.read().comparison))
  f.put('notes/memo.md','independent')
  assert.equal(f.read().comparison.reviewed.length,3)
  assert.equal(f.read().ready,true)
  const mode = fs.statSync(f.file('new.js')).mode & 0o777
  fs.chmodSync(f.file('new.js'), mode ^ 0o100)
  assert.equal(f.read().ready,false)
  fs.chmodSync(f.file('new.js'), mode)
  f.put('docs/product/ia.md','IA-1 局部变化')
  assert.match(f.read().comparison.affected.S1.join(), /ia.md/)
  f.put('docs/product/ia.md','IA-1 列表')
  assert.equal(f.read().ready,true)
  f.run('git',['init','-q'])
  assert.equal(f.read().ready,false)
  fs.unlinkSync(f.file(plan.file))
  assert.match(f.read().next,/缺少原任务快照/)
})

test('A09 未安装设计入口的旧服务可针对变更选源，不重装或改写映射', t => {
  const f = fixture(t,'adopt',true,true)
  const record = modernRecord()
  delete record.head
  const mapping = fs.readFileSync(f.file(projectPath),'utf8')
  assert.equal(JSON.parse(mapping).sources.design,undefined)
  const args = ['baseline','--change',change]
  record.origin = f.cli(...args,'--apply',f.cli(...args).token).origin
  f.save(record)
  assert.equal(f.read().ready,false)
  record.designIndex = 'design/README.md'
  f.save(record)
  assert.equal(f.read().ready,true)
  record.designIndex = '../other.md'
  f.save(record)
  assert.equal(f.read().ready,false)
  assert.equal(fs.readFileSync(f.file(projectPath),'utf8'),mapping)
})

test('A10 已交付 Web 不替代新增终端的设计与实测', () => {
  const record = layeredRecord()
  record.cases[0].terminals = ['web','ios']
  assert.match(review(record).gates[3].reason,/ios/)
  record.cases[0].terminals = ['web']
  assert.equal(review(record).canArchive,true)
})

test('A12 列表单项重试通过，历史 iOS 加载图和未裁决的样式差异不放行', () => {
  const record = layeredRecord()
  const row = record.cases[0]
  const frames = ['单项失败','正在替换']
  row.terminals = ['ios']
  row.plan.scope = '只重试目标项，其他项保持原位'
  for (const [i,branch] of record.paths[0].steps[0].branches.entries()) {
    const view = {platform:'ios',page:'多项',state:frames[i],viewport:'mini'}
    for (const item of [branch.targets[0],row.surfaces[i],record.decisions[2].surfaces[i],
      ...record.results.map(result => result.checks[i])]) Object.assign(item,view)
  }
  const controlled = record.results.find(r => r.layer === 'controlled')
  Object.assign(controlled,{action:'卡内重试',actual:'仅更新目标项，位置不变'})
  const visual = record.results.find(r => r.layer === 'design')
  Object.assign(visual,{build:'historical',environment:'历史 iOS 模拟数据',artifact:'previous.png'})
  row.quality = [{goal:'分清禁用与可操作',scope:'正在替换',observation:'灰色实线与淡橙虚线不同',
    impact:'禁用不明确',risk:'required',suggestion:'核实差异',retest:'同状态重测',status:'open'}]
  const state = evaluate(row,{...context,...record,scoped:true,observe:item=>({version:item.version})})
  assert.match(state.gates[3].reason,/实线/)
  assert.match(state.gates[5].reason,/design/)
  assert.equal(state.canArchive,false)
  assert.ok(state.evidence.includes(controlled))
})

function reviewedFixture(t, existing) {
  const f = fixture(t)
  const git = (...args) => f.run('git', ['-c','user.name=Fixture','-c','user.email=test@example.invalid', ...args]).trim()
  const record = layeredRecord()
  if (existing) {
    f.put('old.js', 'review')
    git('add', '.')
    git('commit', '-qm', 'initial')
    record.head = git('rev-parse', 'HEAD')
    git('mv', 'old.js', 'new.js')
  } else f.put('new.js', 'review')
  git('add', '.')
  const files = git('ls-files', '-s').split('\n').map(line => {
    const [mode, oid, , file] = line.split(/\s+/)
    return { file, before: null, after: mode + ':' + oid, cases: ['S1'] }
  }).filter(item => !existing || item.file === 'new.js')
  if (existing) files.push({ file: 'old.js', before: files[0].after, after: null, cases: ['S1'] })
  record.owned = [filename, ...files.map(item => item.file)]
  record.decisions.find(d => d.type === 'implementation').files = files.map(item => item.file)
  record.review = { files }
  record.review.inputs = reviewInputs(record)
  f.save(record)
  git('add', filename)
  return { ...f, git, record }
}

for (const existing of [false,true]) test('R02 提交前后复核成果，新增说明不循环补证 existing=' + existing, t => {
  const { git, read, put, record, save } = reviewedFixture(t, existing)
  const staged = read()
  assert.equal(staged.ready, true, staged.next)
  assert.ok(staged.comparison.reviewed.every(item => item.status === '已暂存'))
  git('commit', '-qm', 'review')
  const committed = read()
  assert.equal(committed.ready, true, committed.next)
  assert.ok(committed.comparison.reviewed.every(item => item.status === '已提交'))
  put('notes/context.md', 'explanation')
  git('add', 'notes/context.md')
  git('commit', '-qm', 'context')
  const resumed = read()
  assert.equal(resumed.ready, true, resumed.next)
  assert.deepEqual(resumed.comparison.notes, ['notes/context.md'])
  assert.equal(resumed.fingerprint, staged.fingerprint)
  record.cases[0].build = 'b2'
  save(record)
  git('add', filename)
  assert.match(read().next, /G0.*摘要/)
})

test('R03 索引与现场分开，未归属、改名残留、模式和历史未知均停止', t => {
  const { git, read, put, file, record, save } = reviewedFixture(t, true)
  put('new.js', 'different')
  git('add', 'new.js')
  put('new.js', 'review')
  assert.match(read().next, /G0.*new.js/)
  git('add', 'new.js')
  fs.chmodSync(file('new.js'), 0o755)
  assert.match(read().next, /G0.*new.js/)
  fs.chmodSync(file('new.js'), 0o644)
  for (const name of ['old.js', 'outside.js']) {
    put(name, 'unassigned')
    const before = git('ls-files', '-s')
    assert.match(read().next, /G0.*未核对/)
    assert.equal(git('ls-files', '-s'), before)
    assert.equal(fs.readFileSync(file(name),'utf8'), 'unassigned')
    fs.unlinkSync(file(name))
  }
  put('docs/product/README.md', 'Complete@a1 modified')
  assert.match(read().comparison.affected.S1[0], /README.md/)
  const decision = record.decisions.find(d => d.type === 'implementation')
  const approved = decision.files
  decision.files = ['new.js']
  record.review.inputs = reviewInputs(record)
  save(record)
  git('add', filename)
  assert.match(read().next, /G0.*路径范围.*old.js/)
  decision.files = approved
  for (const head of ['a'.repeat(40), git('commit-tree', 'HEAD^{tree}', '-m', 'fork')]) {
    record.head = head
    record.review.inputs = reviewInputs(record)
    save(record)
    git('add', filename)
    assert.match(read().next, /G0.*历史不可达或分叉/)
  }
})

test('R04–R05 多任务共享验证、不转授、独立场景与最小恢复问题', t => {
  const { put, read, save, run, file } = fixture(t)
  const record = layeredRecord()
  const other = structuredClone(record.cases[0])
  other.id = 'S2'
  other.task = '2'
  const alt = { ...button, object: 'B2', decision: 'alt' }
  other.surfaces[1].assets = [alt]
  record.cases.push(other)
  for (const d of [...record.decisions]) {
    if (d.type === 'visual') d.scenarios.push('S2')
    else {
      const copy = { ...d, scenarios: ['S2'], object: d.type === 'implementation' ? '2' : 'S2', id: d.id + '2' }
      record.decisions.push(copy)
      other.decisions[d.type] = copy.id
      if (d.type === 'product') other.flows[0].decision = copy.id
    }
  }
  record.decisions.push({ ...record.decisions[2], id: 'alt', object: 'main#B2', scenarios: ['S2'] })
  for (const e of record.results) e.scenarios.push('S2')
  const spec = folder + '/specs/review/spec.md'
  put(spec, fs.readFileSync(file(spec), 'utf8') + '\n#### Scenario: S2 Retry\n')
  const tasks = ['1.1','2','draw','web','test','prep'].map(id => '- [x] ' + id + ' work').join('\n')
  put(folder + '/tasks.md', tasks + '\n- [x] missing work\n- [ ] later work')
  record.taskLinks = [
    { task: 'draw', scenario: 'S1', stage: 'design', basis: '按钮' },
    { task: 'web', scenario: 'S1', stage: 'implementation', decision: 'D-implementation', basis: '客户端' },
    ...['S1','S2'].map(scenario => ({ task: 'test', scenario, stage: 'verification', result: 'E-controlled', basis: '受控验证' })),
    { task: 'prep', stage: 'independent', reason: '夹具准备' }
  ]
  put('design/README.md','正式 main#B1@v1\n正式 main#B2@v1')
  save(record)
  const first = read()
  assert.deepEqual(first.trace['task:test'], ['S1','S2'])
  assert.deepEqual(first.taskReview.unlinked, ['missing'])
  assert.deepEqual(first.taskReview.unfinished, ['later'])
  assert.ok(first.taskReview.awaitingDecision.includes('web'))
  assert.match(first.cases[0].next, /G4.*web.*批准范围/)
  assert.ok(first.cases[1].canImplement)
  record.decisions.push({ ...decision('implementation','web'), id: 'DW' })
  record.taskLinks[1].decision = 'DW'
  put(folder + '/tasks.md', tasks)
  save(record)
  const complete = read()
  assert.equal(complete.ready, true, complete.next)
  record.taskLinks[2].result = 'missing'
  save(record)
  assert.ok(read().taskReview.verificationMissing.includes('test'))
  record.taskLinks[2].result = 'E-controlled'
  save(record)
  put('design/README.md','正式 main#B1@v1')
  const report = read()
  assert.deepEqual(report.summary.independent,['S1'])
  assert.deepEqual(report.summary.affected,['S2'])
  const question = /list.*Review@v1.*result-unknown.*desktop.*S2.*G3.*B2@v1.*建议/
  assert.match(report.summary.question, question)
  const text = run(process.execPath,[path.join(repo,'productflow.js'),'doctor','--change',change])
  assert.match(text.split('先确认：')[1], question)
  record.taskLinks.at(-1).reason = ''
  save(record)
  assert.match(read().next,/独立任务/)
  put(folder + '/tasks.md', tasks + '\n- [x] prep duplicate')
  assert.match(read().next,/编号重复/)
})

test('新会话重新查证：多 change 不暗选，断链仅阻塞依赖，诊断不写缓存', t => {
  const { put, save, read, cli, file } = fixture(t)
  const record = layeredRecord()
  const other = structuredClone(fixtureRecord().cases[0])
  Object.assign(other, { id: 'S2', task: '1.2', impact: { ...baseImpact, architecture: 'none', ux: 'none',
    reasons: { architecture: '重构', ia: '未变', ux: '未变', ui: '未变' } }, surfaces: [] })
  record.decisions.push({ ...decision('implementation', '1.2'), id: 'D-other', scenarios: ['S2'] })
  other.decisions = { implementation: 'D-other' }
  record.cases.push(other)
  put(folder + '/tasks.md', '- [x] 1.1 Review\n- [ ] 1.2 Regression')
  put('openspec/changes/other/tasks.md', '- [ ] 1.1 Other')
  put('unassigned.txt', 'unrelated')
  save(record)
  const before = fs.readdirSync(file('.'), { recursive: true }).sort()
  const all = cli('doctor')
  assert.equal(all.changes.length, 2)
  assert.match(all.next, /明确选择/)
  assert.ok(read().unassigned.includes('unassigned.txt'))
  assert.deepEqual(fs.readdirSync(file('.'), { recursive: true }).sort(), before)
  put('design/README.md', '正式 main#B1@v2')
  const current = read()
  assert.match(current.cases[0].next, /G3.*版本变化/)
  assert.equal(current.cases[0].previous, 'G4')
  assert.equal(current.cases[1].canImplement, true)
  put('design/README.md', '候选 main#B1@v1')
  assert.equal(read().cases[0].canImplement, false)
  fs.unlinkSync(file('design/README.md'))
  const broken = read()
  assert.match(broken.cases[0].next, /G3/)
  assert.equal(broken.cases[1].canImplement, true)
  record.head = 'former-baseline'
  save(record)
  assert.match(read().cases[0].next, /G0.*基线变化/)
})

test('T14 共享路径失效仅阻塞引用者，反查与跨进程诊断不依赖缓存', t => {
  const { put, save, read, run, file } = fixture(t)
  const record = layeredRecord()
  const second = structuredClone(record.cases[0])
  second.id = 'S2'
  second.decisions.product = second.flows[0].decision = 'D2'
  record.cases.push(second)
  record.decisions.push({ ...record.decisions[0], id: 'D2', object: 'S2', scenarios: ['S2'] })
  for (const d of record.decisions.filter(d => ['visual', 'implementation'].includes(d.type))) d.scenarios.push('S2')
  put(folder + '/specs/review/spec.md', fs.readFileSync(file(folder + '/specs/review/spec.md'), 'utf8') +
    '\n#### Scenario: S2 Retry\n- **WHEN** retry\n- **THEN** no duplicate\n')
  const third = { ...structuredClone(second), id: 'S3', impact: { ...baseImpact, architecture: 'none', ux: 'none',
    reasons: { architecture: '内部维护', ia: '未变', ux: '无交互', ui: '无界面' } },
    ability: undefined, flows: [], surfaces: [], decisions: { implementation: 'D-implementation' } }
  record.cases.push(third)
  record.decisions.find(d => d.type === 'implementation').scenarios.push('S3')
  save(record)
  const initial = read()
  assert.deepEqual(initial.cases.map(c => c.canImplement), [true, true, true])
  const unowned = structuredClone(record)
  unowned.owned = record.owned.filter(name => name !== folder + '/design.md')
  save(unowned)
  const scoped = read()
  assert.deepEqual(Object.keys(scoped.comparison.affected), ['S1', 'S2'])
  assert.deepEqual(scoped.cases.map(c => c.canImplement), [false, false, true])
  save(record)
  for (const key of ['ability:Complete@a1', 'ia:IA-1', 'path:Review@v1', 'branch:' + branchRef('failed')]) {
    assert.deepEqual(initial.trace[key], ['S1', 'S2'])
  }
  put(folder + '/design.md', 'Review@v2')
  const updated = read()
  assert.equal(initial.fingerprint, updated.fingerprint)
  assert.equal(updated.cases[0].sources[1].observed, 'v2')
  assert.deepEqual(updated.cases.map(c => c.canImplement), [false, false, true])
  assert.match(updated.cases[1].next, /G2 UX.*版本变化/)
  assert.match(updated.cases[1].question, /S2.*G2.*Review.*版本变化/)
  const text = run(process.execPath, [path.join(repo, 'productflow.js'), 'doctor', '--change', change])
  assert.match(text, /Review.*v1.*v2.*S1.*S2/)
  assert.match(text, /UX 阻塞/)
  assert.match(text, /Review@v1\/check.failed member web\/list/)
  put(folder + '/design.md', 'Review@v1')
  record.decisions.push({ ...record.decisions[0], id: 'revoke', result: 'revoked', supersedes: 'D-product' })
  save(record)
  assert.deepEqual(read().cases.map(c => c.canImplement), [false, true, true])
  record.decisions.pop()
  record.paths[0].sha256 = createHash('sha256').update('Review@v1').digest('hex')
  save(record)
  assert.equal(read().cases[0].canImplement, true)
  put(folder + '/design.md', 'Review@v1 改变了返回位置')
  assert.match(read().cases[0].next, /摘要变化/)
  delete record.paths[0].sha256
  fs.symlinkSync(file('local.md'), file(folder + '/evidence/path.md'))
  record.owned.push(folder + '/evidence/path.md')
  for (const source of ['evidence:../design.md', 'https://invalid', 'evidence:path.md', 'evidence:missing.md']) {
    record.paths[0].source = source
    save(record)
    const report = read()
    assert.match(report.cases[0].next, /G2 UX.*(越界|断链|拒绝链接)/)
    assert.equal(report.cases[2].canImplement, true)
  }
})

test('T15 旧活动和归档只读保留原结论，未知格式和渐进补证不冒充通过', t => {
  const { put, save, read, run, file } = fixture(t)
  const old = fixtureRecord()
  save({ ...old, format: 9 })
  assert.match(read().next, /未知证据格式/)
  save({ ...old, format: 2, abilities: [], paths: [] })
  assert.equal(read().cases[0].canImplement, false)
  save(old)
  const report = read()
  assert.equal(report.ready, false)
  assert.equal(report.legacyReady, true)
  assert.match(report.notice, /未按三层核实/)
  assert.equal(report.cases[0].canImplement, false)
  assert.equal(report.cases[0].legacy.canImplement, true)
  assert.equal(fs.readFileSync(file(filename), 'utf8'), JSON.stringify(old))
  // Simulate an existing archived folder. Do not authorize a new archive from format 1.
  put('openspec/specs/review/spec.md', fs.readFileSync(file(folder + '/specs/review/spec.md'), 'utf8'))
  fs.mkdirSync(file('openspec/changes/archive'))
  fs.renameSync(file(folder), file('openspec/changes/archive/2026-01-01-' + change))
  const archived = read()
  assert.equal(archived.archived && archived.legacyReady, true)
  assert.equal(archived.ready, false)
  assert.equal(archived.fingerprint, report.fingerprint)
  assert.deepEqual(archived.trace, report.trace)
})

test('doctor 识别重复 ID、坏 JSON、占位符、越界引用和缺字段', t => {
  const { put, save, read } = fixture(t)
  put(filename, '{')
  assert.match(read().next, /JSON/)
  const record = fixtureRecord()
  record.results.push(record.results[0])
  save(record)
  assert.match(read().next, /重复 ID/)
  record.results.pop()
  record.decisions[0].source = '../design.md'
  save(record)
  assert.match(read().next, /断链/)
  record.cases[0].revision = '待确认'
  save(record)
  assert.match(read().next, /模板残留/)
  delete record.cases[0].revision
  save(record)
  assert.equal(read().ready, false)
})

for (const mode of ['bootstrap', 'adopt']) {
  test(`Codex 项目 Skill 发现、Web 回归与新进程交接：${mode}`, {
    skip: (!chrome || process.env.PF_TEST_CODEX !== '1') && '需 Chrome 和本地 Codex，显式设置 PF_TEST_CODEX=1'
  }, async t => {
    const { put, save, read, file, run } = fixture(t, mode)
    const record = layeredRecord()
    const browser = exercise(file('.'), path.join(repo, 'fixtures/web'), 'handoff')
    fs.rmSync(file('profile-handoff'), { recursive: true, force: true })
    assert.deepEqual(browser.calls, [47, 47])
    assert.deepEqual(browser.notifications, [])
    put(folder + '/evidence/browser.json', JSON.stringify(browser))
    const viewport = browser.width + 'x' + browser.height
    for (const branch of record.paths[0].steps[0].branches) branch.targets[0].viewport = viewport
    for (const item of [...record.cases[0].surfaces, ...record.decisions[2].surfaces]) item.viewport = viewport
    for (const result of record.results) {
      for (const check of result.checks) check.viewport = viewport
      if (result.layer === 'design') result.method = 'unverified'
      else result.artifact = 'browser.json'
    }
    const asset = record.cases[0].surfaces[0].assets[0]
    // Replay the MCP observation as a candidate, not as a real approval.
    Object.assign(asset, { source: 'probe', object: 'ILag9',
      version: '540ea5af1c69a4bd646b953b0048d6cfd3b98a70d32d59f8538addfb4cbd31ba' })
    put('design/README.md', '候选 probe#ILag9@' + asset.version)
    save(record)
    run('openspec', ['validate', change, '--strict', '--no-interactive'])
    const before = read()
    await verifyDiscovery(file('.'))
    const resumed = read()
    assert.deepEqual(resumed, before)
    assert.equal(resumed.cases[0].previous, 'G4')
    assert.match(resumed.cases[0].next, /G3.*正式设计/)
    assert.match(resumed.cases[0].gates[5].reason, /design.*未验/)
    assert.doesNotMatch(resumed.cases[0].gates[5].reason, /build|controlled/)
    assert.equal(resumed.ready, false)
  })
}

for (const mode of ['bootstrap','adopt']) for (const local of [true,false]) {
  test(`首版收尾 format 3：${mode} / ${local ? '普通目录' : 'Git'}`, async t => {
    const { file, cli, put, save, read, run } = fixture(t, mode, local, false, true)
    assert.equal(cli('doctor').version, JSON.parse(fs.readFileSync(path.join(repo,'package.json'))).version)
    const record = modernRecord()
    if (process.env.PF_TEST_CODEX === '1') {
      await verifyDiscovery(fs.realpathSync(file('.')))
      const browser = exercise(file('.'), path.join(repo,'fixtures/web'), 'handoff')
      assert.deepEqual(browser.calls,[47,47])
      assert.deepEqual(browser.notifications,[])
      put(folder + '/evidence/browser.json', JSON.stringify(browser))
      const viewport = browser.width + 'x' + browser.height
      for (const branch of record.paths[0].steps[0].branches) branch.targets[0].viewport = viewport
      for (const item of [...record.cases[0].surfaces,...record.decisions[2].surfaces]) item.viewport = viewport
      for (const result of record.results) {
        for (const check of result.checks) check.viewport = viewport
        if (result.layer !== 'design') result.artifact = 'browser.json'
      }
    }
    if (local) {
      delete record.head
      const args = ['baseline','--change',change]
      record.origin = cli(...args,'--apply',cli(...args).token).origin
    }
    save(record)
    run('openspec',['validate',change,'--strict','--no-interactive'])
    const initial = read()
    assert.equal(initial.format3Ready,true,initial.next)
    const block = (stage, mutate) => {
      const copy = structuredClone(record)
      mutate(copy)
      save(copy)
      const report = read()
      assert.equal(report.ready,false)
      assert.ok(report.cases[0].next.startsWith(stage),report.next)
    }
    block('G1', r => { r.decisions[0].result = 'revoked' })
    block('G2', r => { r.paths[0].steps[0].branches[0].recovery = '' })
    block('G1', r => { r.assets[0].status = 'candidate' })
    block('G3', r => { r.decisions[2].expiresAt = '2000-01-01' })
    block('G4', r => { r.decisions[1].result = 'rejected' })
    block('G5', r => { r.results[1].method = 'unverified' })
    block('G5', r => r.results[0].checks.pop())
    block('G6', r => r.decisions.pop())
    save(record)
    assert.deepEqual(read(),initial)
  })
}

for (const mode of ['bootstrap', 'adopt']) test(`合成验收前阻塞，通过后实际 OpenSpec 同步归档，重建多对多追溯：${mode}`, t => {
  const { put, save, read, run, file } = fixture(t, mode)
  const record = layeredRecord()
  const spec = folder + '/specs/review/spec.md'
  put(spec, fs.readFileSync(file(spec), 'utf8') + [
    '', '#### Scenario: S2 Check retry', '- **WHEN** a member retries',
    '- **THEN** the previous result is reused', ''
  ].join('\n'))
  save(record)
  assert.deepEqual(read().unmatched, ['review/S2'])
  const second = structuredClone(record.cases[0])
  second.id = 'S2'
  second.decisions.product = 'D-retry'
  second.flows[0].decision = 'D-retry'
  second.decisions.acceptance = 'D-accept-retry'
  record.cases.push(second)
  for (const item of [...record.decisions, ...record.results]) {
    if (['implementation', 'visual'].includes(item.type) || item.layer) item.scenarios.push('S2')
  }
  record.decisions.push(
    { ...decision('product', 'S2'), id: 'D-retry', scenarios: ['S2'], flows: record.decisions[0].flows },
    { ...decision('acceptance', 'S2', 'b1'), id: 'D-accept-retry', scenarios: ['S2'] })
  put('first.js', 'export const version = 1')
  const acceptance = record.decisions.pop()
  save(record)
  assert.equal(read().ready, false)
  assert.ok(!fs.existsSync(file('openspec/specs/review/spec.md')))
  record.decisions.push(acceptance)
  save(record)
  const active = read()
  assert.equal(active.ready, true)
  run('openspec', ['validate', change, '--strict', '--no-interactive'])
  run('openspec', ['archive', change, '--yes'])
  assert.ok(!fs.existsSync(file(folder)))
  assert.match(fs.readFileSync(file('openspec/specs/review/spec.md'), 'utf8'), /Scenario: S1 /)
  fs.renameSync(file('first.js'), file('moved.js'))
  const archived = read()
  assert.ok(archived.archived && archived.ready, archived.next)
  assert.deepEqual(archived.trace, active.trace)
  assert.deepEqual(archived.trace['design:main#B1@v1'], ['S1', 'S2'])
  assert.deepEqual(archived.trace['test:verify-build'], ['S1', 'S2'])
  assert.deepEqual(archived.trace['build:b1'], ['S1', 'S2'])
  assert.equal(archived.cases[0].evidence.length, 3)
  assert.equal(archived.fingerprint, active.fingerprint)
  put('openspec/specs/review/spec.md', '# Lost scenario')
  assert.equal(read().ready, false)
})
