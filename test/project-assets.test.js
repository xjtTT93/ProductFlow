import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { auditIA, compareLayers, compareSources } from '../kit/checks/baseline.mjs'
import { expression, inspectSource, promotionPlan, reviewReuse } from '../kit/checks/visual.mjs'
import * as pencil from '../kit/adapters/pencil.mjs'
import { managed, manifest, originalManaged, templatesFor, projectPath,
  manifestPath, entry, defaults } from '../lib/assets.js'

const repo = fileURLToPath(new URL('../', import.meta.url))
function fixture(t) {
  const root = fs.mkdtempSync(path.join(repo, '.pf-assets-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  execFileSync('git', ['init', '-q', root])
  const cli = (...args) => JSON.parse(execFileSync(process.execPath,
    [path.join(repo, 'productflow.js'), ...args, '--root', root, '--json'], { encoding: 'utf8' }))
  return { root, cli }
}

test('项目级 Skill 能从交接入口发现，依赖、模板和可执行检查随实际安装交付', async t => {
  const { root, cli } = fixture(t)
  const args = ['init', '--mode', 'bootstrap']
  const preview = cli(...args)
  assert.equal(cli(...args, '--apply', preview.token).action, 'installed')
  const read = file => fs.readFileSync(path.join(root, file), 'utf8')
  const index = JSON.parse(read(manifestPath))
  const routes = read('.productflow/workflows/handoff.md')
  for (const name of ['bootstrap', 'inventory', 'architecture', 'ia', 'ux', 'visual', 'redesign', 'change', 'acceptance']) {
    const file = `.agents/skills/productflow-${name}/SKILL.md`
    assert.ok(routes.includes(file))
    const text = read(file)
    assert.ok(text.startsWith('---\nname: productflow-' + name + '\n'))
    for (const field of ['输入', '步骤', '写入范围', '输出位置', '通过条件', '停止条件', '交接']) {
      assert.ok(text.includes(field + '：'), `${file} / ${field}`)
    }
    for (const dep of index.dependencies[file]) assert.ok(read(dep).length > 0)
  }
  assert.doesNotMatch(read(defaults.design), /Pencil|MCP|execute/)
  assert.match(read(defaults.ia), /待设计/)
  assert.match(read(defaults.product), /非目标/)
  const installed = await import(pathToFileURL(path.join(root, '.productflow/checks/baseline.mjs')))
  assert.deepEqual(installed.auditIA([]).issues, ['缺少 IA 条目'])
  const change = await import(pathToFileURL(path.join(root, '.productflow/checks/change.mjs')))
  assert.throws(() => change.route({}, 2), /影响未知/)
  assert.deepEqual(index.dependencies['.productflow/checks/change.mjs'], ['.productflow/checks/experience.mjs'])
  assert.equal(cli('doctor').documentation, '未建档')
  assert.equal(cli(...args).action, 'unchanged')
})

test('A09 无 UI 也可发现视觉方法，不要求指定终端', async t => {
  const files = managed()
  assert.ok(files[".productflow/checks/visual.mjs"])
  assert.match(files['.productflow/workflows/handoff.md'], /productflow-visual/)
  const { root, cli } = fixture(t)
  const args = ['init', '--mode', 'bootstrap']
  cli(...args, '--apply', cli(...args).token)
  const change = await import(pathToFileURL(path.join(root, '.productflow/checks/change.mjs')))
  assert.throws(() => change.route({}, 2), /影响未知/)
  assert.match(files['.productflow/workflows/handoff.md'], /productflow-ux/)
})

for (const release of ['0.1.0', '0.2.0', '0.3.0', '0.4.0']) test(`${release} 清单与空白模板仍可诊断，不擅自更新项目`, t => {
  const { root, cli } = fixture(t)
  const project = { format: 1, mode: 'bootstrap', platform: 'web',
    create: Object.keys(defaults).sort(), sources: defaults }
  const block = entry('\n', release)
  const index = manifest(project, block, release)
  const old = release === '0.1.0'
  const method = old ? originalManaged('web') : managed('web', release)
  assert.equal(!!method['.productflow/checks/change.mjs'], ['0.3.0', '0.4.0'].includes(release))
  const files = { ...method, 'AGENTS.md': block + '\n',
    [projectPath]: JSON.stringify(project), [manifestPath]: JSON.stringify(index) }
  for (const [key, file] of Object.entries(defaults)) files[file] = templatesFor(release)[key]
  for (const [name, value] of Object.entries(files)) {
    const file = path.join(root, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, value)
  }
  const result = cli('doctor')
  assert.equal(result.version, release)
  assert.equal(result.documentation, '未建档')
  assert.match(result.next, /仅诊断/)
  assert.equal(fs.readFileSync(path.join(root, manifestPath), 'utf8'), files[manifestPath])
  const folder = path.join(root, 'openspec/changes/old')
  fs.mkdirSync(path.join(folder, 'evidence'), { recursive: true })
  fs.writeFileSync(path.join(folder, 'tasks.md'), '- [ ] 1.1 维护')
  const impact = { architecture: 'none', behavior: 'none', ia: 'none', ux: 'none', ui: 'none',
    engineering: 'code', risks: [], reason: '内部维护',
    reasons: { architecture: '未变', ia: '未变', ux: '无交互', ui: '无界面' } }
  fs.writeFileSync(path.join(folder, 'evidence/productflow.json'), JSON.stringify({
    format: 2, head: null, owned: [], abilities: [], paths: [], decisions: [], results: [],
    cases: [{ id: 'S1', task: '1.1', revision: '1', impact }] }))
  assert.match(cli('doctor', '--change', 'old').changes[0].cases[0].next, /G0.*方法包不支持/)
})

test('T02 正式 IA 和画面不提供隐含的超时路径批准', () => {
  const approved = { value: '详情', version: 'v1', source: '正式引用' }
  const report = compareLayers({ ia: { approved }, ui: { approved },
    ux: { actual: { value: '超时允许重试', source: '页面推断' } } })
  assert.equal(report.ui.columns.approved, approved)
  assert.ok(report.ux.missing.includes('approved'))
  assert.match(report.ux.observation, /推断/)
  assert.equal(report.architecture.candidate, null)
})

test('三方差异保留原来源；仅代码或稿件不升级为已批行为', () => {
  const actual = { value: '可撤销', source: '路由观察', tested: true }
  const expected = { value: '仅本人可撤销', source: '访谈' }
  const approved = { value: '不可撤销', source: '规格 S1', version: 'v1' }
  const report = compareSources({ actual, expected, approved })
  assert.deepEqual(report.columns, { actual, expected, approved })
  assert.match(report.review, /裁决/)
  for (const data of [{ actual: { value: '候选', source: '代码' } }, { design: { value: '候选' } }]) {
    const result = compareSources(data)
    assert.equal(result.candidate, '候选')
    assert.ok(result.missing.includes('approved'))
    assert.match(result.observation, /推断/)
  }
})

test('无稿先走查需求：多入口、逐角色允许与拒绝、返回位置及唯一归属', () => {
  const roles = ['成员', '访客']
  const points = ['全部记录', '搜索']
  const row = { id: 'IA-1', name: '详情', object: '记录', section: '工作区', parent: '根',
    task: '查看', main: points[0], other: [points[1]], roles, scenario: 'S1',
    walks: roles.flatMap(role => points.map(point => ({ role, point, allowed: role === '成员',
      outcome: role === '成员' ? '可查看' : '禁止访问', back: point + '原筛选位置' }))) }
  assert.deepEqual(auditIA([row]), { issues: [], pendingDesign: ['IA-1'] })
  assert.match(auditIA([row, { ...row, id: 'IA-2' }]).issues.join(), /归属重复/)
  assert.match(auditIA([{ ...row, walks: row.walks.slice(1) }]).issues.join(), /成员.*全部记录/)
  assert.match(auditIA([{ ...row, walks: row.walks.map(w => ({ ...w, back: '' })) }]).issues.join(), /返回/)
})

test('正式与候选隔离：非 Pencil 的只读来源、无工具、不同视口、断链和多正式源', () => {
  const ref = { platform: 'web', viewport: 'desktop', scope: 'S1', source: 'remote:alpha',
    object: 'stable-id', version: 'r1', editable: true, zone: 'official' }
  const entries = [ref, { ...ref, zone: 'candidate', version: 'r2' }]
  const reader = { observed: ref, capabilities: { locate: true, version: true, render: true } }
  assert.equal(inspectSource(entries, ref).status, '未验')
  const checked = inspectSource(entries, ref, reader)
  assert.equal(checked.status, '已定位')
  assert.equal(checked.writable, false)
  assert.ok(checked.limitations.includes('variables'))
  assert.equal(inspectSource(entries, { ...ref, viewport: 'mobile' }, reader).status, '缺少可编辑基线')
  assert.equal(inspectSource([{ ...ref, editable: false }], ref, reader).status, '缺少可编辑基线')
  assert.equal(inspectSource([...entries, ref], ref, reader).status, '冲突')
  assert.match(inspectSource(entries, ref, { ...reader, observed: entries[1] }).status, /版本不符/)
  assert.match(inspectSource(entries, ref, { ...reader, observed: null }).status, /断链/)
})

test('结构、画面与五层检查独立；单页不能外推共享批准，变化按决定选粒度', () => {
  const sample = { scenario: 'S1', structure: '列表', variables: '语义颜色', instances: '引用按钮',
    business: '记录反馈', layout: '内容槽', states: '无数据恢复', structuralEvidence: '对象路径',
    renderEvidence: '画面引用', propagation: '继承可见', overrides: '例外未变' }
  assert.equal(reviewReuse([sample]).scope, '仅局部审核')
  assert.equal(reviewReuse([sample, { ...sample, scenario: 'S2' }]).scope, '仅局部审核')
  const detail = { ...sample, scenario: 'S3', structure: '详情' }
  assert.equal(reviewReuse([sample, detail]).scope, '可提交跨页审核')
  for (const key of ['variables', 'instances', 'business', 'layout', 'states', 'structuralEvidence', 'renderEvidence']) {
    assert.deepEqual(reviewReuse([{ ...detail, [key]: '' }]).gaps, ['S3：' + key])
  }
  assert.equal(expression({ operation: true, variant: true }), '上下文与操作分支')
  assert.equal(expression({ hierarchy: true }), '代表稿')
  assert.equal(expression({ dataOnly: true }), '样本')
  assert.equal(expression({ behaviorOnly: true }), '规格')
  assert.equal(expression({ variant: true }), '已有变体')
})

test('重构夹具按场景对账，只提出获准的替代映射，不改旧基线或退役', () => {
  const baseline = { product: 'p1', ia: 'a1', design: 'v1', build: 'b1', scenarios: ['S1', 'S2', 'S3'] }
  baseline.paths = baseline.scenarios.map(scenario => ({ scenario, ref: 'Flow@1/check.ok', actions: '确认', back: '原列表' }))
  const rows = baseline.scenarios.map(scenario => ({ scenario, original: scenario + '-old',
    paths: structuredClone(baseline.paths.filter(p => p.scenario === scenario)),
    candidate: scenario + '-new', version: 'v2', difference: '操作位置', permissions: '仅成员',
    recovery: '保留重试', disposition: scenario === 'S3' ? '拟退役' : '重构' }))
  const original = structuredClone({ baseline, rows })
  const grant = { scenario: 'S1', original: 'S1-old', candidate: 'S1-new', sourceVersion: 'v1',
    version: 'v2', decision: 'synthetic-1', action: 'promote', result: 'approved' }
  for (const grants of [[], [{ ...grant, action: 'direction' }], [{ ...grant, excluded: true }],
    [{ ...grant, sourceVersion: 'older' }], [{ ...grant, result: 'rejected' }], [grant, grant]]) {
    assert.deepEqual(promotionPlan(baseline, rows, grants).changes, [])
  }
  const diff = promotionPlan(baseline, rows, [grant])
  for (const change of [{ ref: 'Flow@2/check.ok' }, { actions: '立即提交' }, { back: '主页' }]) {
    const candidate = structuredClone(rows)
    Object.assign(candidate[0].paths[0], change)
    const result = promotionPlan(baseline, candidate, [grant])
    assert.deepEqual(result.changes, [], 'T11 体验改变不按换肤转正')
    assert.deepEqual(result.deviations[0].expected, rows[0].paths)
  }
  assert.deepEqual(diff.changes, [{ scenario: 'S1', from: 'S1-old', to: 'S1-new',
    version: 'v2', decision: 'synthetic-1' }])
  assert.deepEqual(diff.blocked, ['S2', 'S3'])
  // Apply only the proposed pointer diff to a disposable in-memory registry.
  const registry = new Map(rows.map(row => [row.scenario, row.original]))
  for (const change of diff.changes) {
    assert.equal(registry.get(change.scenario), change.from)
    registry.set(change.scenario, change.to)
  }
  assert.deepEqual([...registry.values()], ['S1-new', 'S2-old', 'S3-old'])
  for (const change of diff.changes) registry.set(change.scenario, change.from)
  assert.deepEqual([...registry.values()], rows.map(row => row.original))
  assert.deepEqual({ baseline, rows }, original)
  assert.throws(() => promotionPlan(baseline, rows.slice(1)), /未对账/)
})

test('Pencil 仅精确定位已打开源，拒绝路径逃逸、缺权、并发及方向批准', () => {
  const uri = pathToFileURL(path.resolve('test/asset-probe.pen')).href
  const ref = pencil.target('test/asset-probe.pen', 'ILag9', [uri])
  assert.throws(() => pencil.target('../main.pen', 'x', [uri]), /相对/)
  assert.throws(() => pencil.target('test/asset-probe.pen', 'x', []), /未打开/)
  assert.throws(() => pencil.snapshot(ref, { id: 'other' }), /断链/)
  assert.equal(pencil.inspectNode(ref, true).uri, uri)
  const base = pencil.snapshot(ref, { id: ref.object, type: 'text', content: 'A' })
  const readOnly = pencil.observation(base, { render: true })
  assert.equal(readOnly.observed.source, 'test/asset-probe.pen')
  assert.equal(readOnly.capabilities.write, false)
  assert.equal(pencil.snapshot({ ...ref, uri: 'another-host' }, base.node).version, base.version)
  const plan = pencil.previewChange(base, 'B')
  const grant = { ...ref, token: plan.token, action: 'apply', zone: 'candidate',
    writable: true, writer: 'owner', exclusiveWriter: 'owner' }
  for (const bad of [{ zone: 'official' }, { writable: false }, { writer: 'other' },
    { exclusiveWriter: null }, { uri: 'another' }, { object: 'other' }, { token: 'stale' }, { action: 'direction' }]) {
    assert.throws(() => pencil.editRequest(plan, { ...grant, ...bad }), /单写者|权限/)
  }
  assert.throws(() => pencil.editRequest(plan, grant, true), /权限/)
  assert.throws(() => pencil.previewChange(pencil.snapshot(ref, { ...base.node, content: '$token' }), 'B'), /普通文本/)
})

test('Pencil 请求在隔离替身中验证单写者、响应丢失、重复提交、版本冲突与恢复', async () => {
  const ref = { uri: 'fixture', source: 'fixture.pen', object: 'note' }
  const base = pencil.snapshot(ref, { id: ref.object, type: 'text', content: 'A' })
  const plan = pencil.previewChange(base, 'B"; Update("other",{}); //')
  const grant = { ...ref, token: plan.token, zone: 'candidate', writable: true,
    writer: 'owner', exclusiveWriter: 'owner', action: 'apply' }
  let node = { ...base.node }
  const run = reverse => {
    const request = pencil.editRequest(plan, reverse ? { ...grant, action: 'restore' } : grant, reverse)
    let result
    vm.runInNewContext(request.input, {
      Get(id) { assert.equal(id, ref.object); return { ...node } },
      Update(id, edit) { assert.equal(id, ref.object); node = { ...node, ...edit } },
      Print(value) { result = value }
    }, { timeout: 1000 })
    return result
  }
  const interrupted = pencil.executeEdit(plan, grant, async () => {
    run(false)
    await Promise.resolve()
    throw new Error('响应丢失')
  })
  await Promise.all([
    assert.rejects(pencil.executeEdit(plan, grant, () => assert.fail('不能并发')), /已有写入/),
    assert.rejects(interrupted, /响应丢失/)
  ])
  assert.equal(pencil.reconcile(plan, node), 'applied')
  assert.equal(run(false), 'unchanged')
  assert.equal(await pencil.executeEdit(plan, { ...grant, action: 'restore' }, () => run(true), true), 'changed')
  assert.equal(pencil.reconcile(plan, node), 'original')
  node.content = '他人修改'
  assert.equal(run(true), 'conflict')
  assert.equal(run(false), 'conflict')
  assert.equal(pencil.reconcile(plan, node), 'conflict')
  assert.equal(node.content, '他人修改')
})
