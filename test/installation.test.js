import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { validateGraph, defaults, skillPath, manifestPath, projectPath, start } from '../lib/assets.js'
import { plan, journal } from '../lib/plan.js'
import { apply } from '../lib/transaction.js'

const repo = fileURLToPath(new URL('../', import.meta.url))
const cli = path.join(repo, 'productflow.js')
const bootstrap = ['init', '--mode', 'bootstrap']
const adopt = ['init', '--mode', 'adopt']
const git = (...args) => execFileSync('git', args, { stdio: 'pipe' })
const read = file => fs.readFileSync(file, 'utf8')
const parse = file => JSON.parse(read(file))
function put(file, body) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, body)
}

function fixture(t) {
  const base = fs.mkdtempSync(path.join(repo, '.pf-test-'))
  const root = path.join(base, 'project')
  fs.mkdirSync(root)
  process.chdir(root)
  t.after(() => {
    process.chdir(repo)
    fs.rmSync(base, { recursive: true, force: true })
  })
  git('init', '-q')
  return base
}

function tree(dir = '.') {
  const result = {}
  for (const name of fs.readdirSync(dir).sort()) {
    const file = path.join(dir, name)
    const s = fs.lstatSync(file)
    result[file] = [s.mode, s.isDirectory() ? tree(file) :
      s.isSymbolicLink() ? fs.readlinkSync(file) : [s.mtimeMs, fs.readFileSync(file, 'base64')]]
  }
  return result
}

function run(args, failure, env = process.env) {
  const result = spawnSync(process.execPath, [cli, ...args, '--json'], { encoding: 'utf8', env })
  if (failure) {
    assert.equal(result.status, 1, result.stdout)
    assert.match(JSON.parse(result.stdout).next, failure)
    return
  }
  assert.equal(result.status, 0, result.stderr)
  return JSON.parse(result.stdout)
}

const install = args => run([...args, '--apply', run(args).token])
const choose = (...extra) => [...adopt, '--review', run(adopt).review, ...extra]

test('空白预览、授权、引用与清单、重复执行、只读诊断', t => {
  fixture(t)
  const empty = tree()
  assert.equal(run(['init']).project.mode,'bootstrap')
  run(['doctor', '--apply', 'x'], /ProductFlow/)
  const preview = run(bootstrap)
  assert.deepEqual(preview, run(bootstrap))
  run([...bootstrap, '--apply', 'stale'], /过期/)
  assert.deepEqual(tree(), empty)
  assert.equal(run([...bootstrap, '--apply', preview.token]).action, 'installed')
  const index = parse(manifestPath)
  assert.deepEqual(new Set(index.assets.map(a => a.owner)), new Set(['managed', 'project']))
  assert.deepEqual(index.derived, ['doctor'])
  for (const item of index.assets) assert.ok(fs.existsSync(item.file))
  assert.ok(read('AGENTS.md').includes(skillPath))
  assert.doesNotMatch(read('AGENTS.md'), /这里开发框架本身/)
  for (const key of ['输入', '步骤', '写入范围', '输出位置', '通过条件', '停止条件', '交接']) {
    assert.ok(read(skillPath).includes(key))
  }
  for (const file of Object.values(defaults)) assert.match(read(file), /待确认/)
  assert.ok(!fs.existsSync('openspec'))
  const after = tree()
  assert.equal(run(bootstrap).action, 'unchanged')
  assert.equal(run([...bootstrap, '--apply', preview.token]).action, 'unchanged')
  const doctor = run(['doctor'])
  assert.match(doctor.info.openspec, /缺失/)
  assert.equal(doctor.installation, '已安装')
  assert.equal(doctor.documentation, '未建档')
  assert.match(doctor.baseline, /未确认/)
  assert.match(doctor.implementation, /阻塞/)
  assert.deepEqual(tree(), after)
})

test('只读接管：保留 Git 索引、自定义 OpenSpec、既有规则和来源，不创建项目设计源', t => {
  fixture(t)
  put('AGENTS.md', '私有规则\r\n禁止外发')
  fs.chmodSync('AGENTS.md', 0o640)
  put('openspec/config.yaml', 'schema: local')
  put('openspec/templates/local.md', 'local')
  put('openspec/specs/legacy/spec.md', 'current')
  put('openspec/changes/active/tasks.md', 'pending')
  put('notes/context.md', '原有事实')
  git('add', '--', 'notes/context.md')
  put('notes/context.md', '本地修改')
  const before = tree()
  run(bootstrap, /存量/)
  const scan = run(adopt)
  assert.ok(scan.info.staged.includes('notes/context.md'))
  assert.ok(scan.info.unstaged.includes('notes/context.md'))
  assert.ok(scan.info.untracked.includes('AGENTS.md'))
  run([...adopt, '--apply', scan.review], /盘点/)
  run([...adopt, '--review', scan.review], /scope/)
  const args = choose('--scope', 'rules,ia', '--source', 'product=notes/context.md')
  const preview = run(args)
  assert.ok(!JSON.stringify(preview).includes('禁止外发'))
  assert.deepEqual(tree(), before)
  run([...args, '--apply', preview.token])
  assert.ok(read('AGENTS.md').startsWith('私有规则\r\n禁止外发\r\n' + start))
  assert.equal(fs.statSync('AGENTS.md').mode & 0o777, 0o640)
  assert.equal(read('AGENTS.md').split(start).length, 2)
  assert.ok(fs.existsSync(defaults.ia))
  for (const file of [defaults.product, defaults.design]) assert.ok(!fs.existsSync(file))
  for (const file of ['.productflow/adapters/pencil.md',
    '.productflow/templates/design.md', '.productflow/rules/design.md']) assert.ok(fs.existsSync(file))
  assert.equal(parse(projectPath).sources.product, 'notes/context.md')
  const after = tree()
  for (const dir of ['.git', 'openspec', 'notes']) assert.deepEqual(after[dir], before[dir])
  put('AGENTS.md', read('AGENTS.md') + '更多规则\n')
  put(defaults.ia, '项目已编辑')
  const updated = tree()
  assert.equal(run(args).action, 'unchanged')
  assert.deepEqual(tree(), updated)
})

test('计划绑定盘点、映射来源、内容和权限，不接受过期计划', t => {
  fixture(t)
  put('notes.md', 'A')
  const args = choose('--scope', 'rules', '--source', 'product=notes.md')
  const { token } = run(args)
  put('notes.md', 'B')
  run([...args, '--apply', token], /过期/)
  put('new.md', 'C')
  run(args, /重新只读/)
  assert.ok(!fs.existsSync(journal))
  const updated = choose('--scope', 'rules', '--source', 'product=notes.md')
  const next = run(updated)
  fs.chmodSync('notes.md', 0o600)
  run([...updated, '--apply', next.token], /过期/)
})

test('冲突、越界、权限和异常区块均在写入前停止', t => {
  const base = fixture(t)
  const outside = path.join(base, 'outside')
  fs.mkdirSync(outside)
  put(path.join(outside, 'source.md'), 'outside')
  fs.symlinkSync(outside, 'escape')
  const args = choose('--scope', 'rules')
  for (const source of ['../outside/source.md', 'escape/source.md', '/etc/a.md', '.git/a.md']) {
    run([...args, '--source', 'product=' + source], /链接|非法|来源/)
  }
  fs.symlinkSync(outside, '.agents')
  run([...choose('--scope', 'rules'), '--source', 'none'], /链接/)
  fs.unlinkSync('.agents')
  assert.deepEqual(fs.readdirSync(outside), ['source.md'])
  put('AGENTS.md', start)
  run([...choose('--scope', 'rules'), '--source', 'none'], /标记/)
  put('AGENTS.md', 'private')
  fs.chmodSync('AGENTS.md', 0o444)
  run([...choose('--scope', 'rules'), '--source', 'none'], /不可写/)
  fs.chmodSync('AGENTS.md', 0o644)
  fs.mkdirSync('.agents', { mode: 0o555 })
  run([...choose('--scope', 'rules'), '--source', 'none'], /不可写/)
  fs.chmodSync('.agents', 0o755)
  put(skillPath, '有人在用')
  const before = tree()
  assert.ok(run(adopt).issues.some(issue => issue.includes(skillPath)))
  run([...choose('--scope', 'rules'), '--source', 'none'], /已存在/)
  run(['doctor', '--root', '.agents'], /Git 根/)
  assert.deepEqual(tree(), before)
})

test('拒绝别名、硬链接、同名映射与缺失的设计来源', t => {
  fixture(t)
  put('notes.md', 'A')
  const args = choose('--scope', 'rules', '--source', 'product=notes.md')
  run([...args, '--source', 'ia=NOTES.md'], /别名/)
  run([...args, '--source', 'design=other.md'], /来源不存在/)
  fs.linkSync('notes.md', 'hard.md')
  run([...choose('--scope', 'rules'), '--source', 'product=notes.md'], /硬链接/)
  fs.mkdirSync('.AGENTS')
  run([...choose('--scope', 'rules'), '--source', 'none'], /别名/)
})

test('检查器发现缺失、循环和托管漂移而不修复', t => {
  fixture(t)
  assert.throws(() => validateGraph({ a: ['b'] }), /缺少依赖/)
  assert.throws(() => validateGraph({ a: ['b'], b: ['a'] }), /循环/)
  install(bootstrap)
  const original = read(manifestPath)
  const index = JSON.parse(original)
  index.dependencies[skillPath].push(skillPath)
  put(manifestPath, JSON.stringify(index))
  assert.match(run(['doctor']).next, /循环/)
  put(manifestPath, original)
  put(skillPath, '用户改动')
  const before = tree()
  assert.match(run(['doctor']).next, /漂移/)
  run(bootstrap, /漂移/)
  assert.deepEqual(tree(), before)
  fs.unlinkSync(skillPath)
  assert.match(run(['doctor']).next, /引用缺失/)
})

test('部分写入失败后恢复规则原文、权限和新增目录，可安全重试', t => {
  fixture(t)
  put('AGENTS.md', '原始规则\r\n')
  fs.chmodSync('AGENTS.md', 0o640)
  const preview = plan({ mode: 'bootstrap' })
  assert.throws(() => apply(preview, preview.token, (phase, file) => {
    if (phase === 'after' && file === defaults.ia) throw new Error('模拟写入失败')
  }), /已恢复/)
  assert.deepEqual(fs.readdirSync('.').sort(), ['.git', 'AGENTS.md'])
  assert.equal(read('AGENTS.md'), '原始规则\r\n')
  assert.equal(fs.statSync('AGENTS.md').mode & 0o777, 0o640)
  assert.equal(install(bootstrap).action, 'installed')
})

test('事务互斥和写前复核，拒绝并发替换', t => {
  fixture(t)
  const preview = plan({ mode: 'bootstrap' })
  assert.throws(() => apply(preview, preview.token, (phase, file) => {
    if (phase === 'before' && file === skillPath) {
      run(bootstrap, /未完成事务/)
      run(['recover'], /仍在运行/)
      put(skillPath, '其他任务')
    }
  }), /现场变化/)
  assert.equal(read(skillPath), '其他任务')
  assert.ok(!fs.existsSync('AGENTS.md'))
  assert.ok(!fs.existsSync(journal))
})

test('写后引用失效：本次安装回滚，保留被并发编辑的原文档', t => {
  fixture(t)
  put('existing.md', 'A')
  const preview = plan({ mode: 'adopt', review: run(adopt).review,
    scope: 'rules', source: ['product=existing.md'] })
  assert.throws(() => apply(preview, preview.token, (phase, file) => {
    if (phase === 'after' && file === manifestPath) put('existing.md', 'B')
  }), /引用已变化/)
  assert.deepEqual(fs.readdirSync('.').sort(), ['.git', 'existing.md'])
  assert.equal(read('existing.md'), 'B')
})

function interrupt() {
  const url = new URL('../lib/', import.meta.url)
  const child = spawnSync(process.execPath, ['--input-type=module', '--eval', `
    import { plan } from '${url}plan.js'
    import { apply } from '${url}transaction.js'
    const preview = plan({ mode: 'bootstrap' })
    apply(preview, preview.token, (phase, file) => {
      if (phase === 'after' && file === 'docs/product/ia.md') process.exit(77)
    })
  `], { encoding: 'utf8' })
  assert.equal(child.status, 77, child.stderr)
}

test('硬中断后只读诊断、授权恢复，保留后续用户修改与恢复依据', t => {
  fixture(t)
  put('AGENTS.md', '原文')
  interrupt()
  const before = tree()
  assert.equal(fs.statSync(journal).mode & 0o777, 0o700)
  assert.match(run(['doctor']).next, /recover/)
  run(bootstrap, /事务/)
  const preview = run(['recover'])
  assert.deepEqual(tree(), before)
  put(defaults.ia, '新的编辑')
  run(['recover', '--apply', preview.token], /已变化/)
  const changed = run(['recover'])
  assert.ok(changed.items.some(item => item.action.includes('冲突')))
  run(['recover', '--apply', changed.token], /人工核对/)
  assert.equal(read(defaults.ia), '新的编辑')
  assert.equal(read('AGENTS.md'), '原文')
  assert.ok(fs.existsSync(journal))
  assert.ok(!fs.existsSync(projectPath))
  fs.renameSync(defaults.ia, 'saved.md')
  assert.equal(install(['recover']).action, 'recovered')
  assert.equal(read('saved.md'), '新的编辑')
  assert.ok(!fs.existsSync(journal))
})

test('中断后拒绝被篡改的越界恢复目标', t => {
  fixture(t)
  interrupt()
  const file = journal + '/state.json'
  const state = parse(file)
  state.entries[0].file = '../other.md'
  put(file, JSON.stringify(state))
  const before = tree()
  run(['recover'], /越界/)
  assert.deepEqual(tree(), before)
})

test('缺少宿主和 OpenSpec 可执行文件时只提示准备步骤，不安装插件', t => {
  const base = fixture(t)
  // Restrict discovery to an isolated PATH with only the existing Git binary.
  const gitDir = process.env.PATH.split(path.delimiter).find(d => fs.existsSync(path.join(d, 'git')))
  fs.symlinkSync(path.resolve(gitDir, 'git'), path.join(base, 'git'))
  const before = tree()
  const diagnosis = run(['doctor'], null, { ...process.env, PATH: base })
  assert.equal(diagnosis.info.tools.codex, false)
  assert.equal(diagnosis.info.tools.openspec, false)
  assert.match(diagnosis.info.openspec, /未找到 OpenSpec CLI/)
  assert.deepEqual(tree(), before)
  assert.deepEqual(fs.readdirSync(base).sort(), ['git', 'project'])
})

test('嵌套工作树与跨项目授权均被拒绝', t => {
  const base = fixture(t)
  const preview = run(bootstrap)
  const sibling = path.join(base, 'sibling')
  fs.mkdirSync(sibling)
  git('init', '-q', sibling)
  run([...bootstrap, '--root', sibling, '--apply', preview.token], /过期/)
  assert.deepEqual(fs.readdirSync(sibling), ['.git'])
  git('init', '-q', '.agents')
  const before = tree()
  run([...choose('--scope', 'rules'), '--source', 'none'], /嵌套 Git/)
  assert.deepEqual(tree(), before)
})

test('中断后即使字节相同，也不删除用户替换的文件', t => {
  fixture(t)
  interrupt()
  put('replacement', read(defaults.ia))
  fs.renameSync('replacement', defaults.ia)
  const preview = run(['recover'])
  assert.match(preview.items.find(i => i.file === defaults.ia).action, /冲突/)
  run(['recover', '--apply', preview.token], /归属/)
  assert.ok(fs.existsSync(defaults.ia))
  assert.ok(fs.existsSync(journal))
})

test('完整恢复中断事务并再次从空仓库安装', t => {
  fixture(t)
  const before = tree()
  interrupt()
  assert.equal(install(['recover']).action, 'recovered')
  assert.deepEqual(tree(), before)
  assert.equal(install(bootstrap).action, 'installed')
})
