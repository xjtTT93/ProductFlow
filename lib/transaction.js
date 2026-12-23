import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual as equal } from 'node:util'
import { check, digest, inspect, snapshot, stat, writable } from './workspace.js'
import { defaults, entry, managed, originalManaged, manifestPath, projectPath, releases, templatesFor, version, unified, profiled } from './assets.js'
import { journal, verify } from './plan.js'
import { catalogue, transition } from './upgrade.js'
import { validateBaselineFile, verifyCapture } from './file-baseline.js'

const record = journal + '/state.json'
const guard = journal + '/recovering'

function writeNew(file, state) {
  const fd = fs.openSync(file, 'wx', 0o600)
  try {
    fs.writeFileSync(fd, state.text)
    fs.fchmodSync(fd, state.mode)
    fs.fsyncSync(fd)
    const { dev, ino } = fs.fstatSync(fd)
    return { dev, ino }
  } catch (error) {
    fs.unlinkSync(file)
    throw error
  } finally {
    fs.closeSync(fd)
  }
}

function save(state) {
  check(inspect(journal)?.isDirectory(), '事务目录异常，停止写入')
  writeNew(record + '.next', { text: JSON.stringify(state), mode: 0o600 })
  fs.renameSync(record + '.next', record)
}

function dirsFor(file) {
  const dirs = []
  for (let dir = path.dirname(file); dir !== '.'; dir = path.dirname(dir)) dirs.unshift(dir)
  return dirs
}

function tempPath(state, file) {
  return path.join(path.dirname(file), '.productflow-' + state.id)
}

function sameFile(current, expected) {
  return current && expected && current.dev === expected.dev && current.ino === expected.ino
}

function replace(state, file, before, after, restoring = false) {
  const temp = tempPath(state, file)
  check(!inspect(temp), `已有临时文件：${temp}`)
  const published = writeNew(temp, after)
  try {
    // Persist the staged inode before publication. Identical bytes alone do not prove ownership.
    if (!restoring) {
      state.entries.push({ file, before, after, published })
      save(state)
    }
    check(equal(snapshot(file), before), `写入前现场变化：${file}`)
    check(sameFile(inspect(temp), published), `临时文件已变化：${temp}`)
    if (before === null) {
      // Exclusive publication: never replace an intervening creation.
      fs.linkSync(temp, file)
    } else {
      fs.renameSync(temp, file)
    }
  } finally {
    if (sameFile(inspect(temp), published)) fs.unlinkSync(temp)
  }
}

function cleanup(recovering) {
  if (recovering) fs.rmdirSync(guard)
  fs.unlinkSync(record)
  fs.rmdirSync(journal)
}

function undo(state) {
  const conflicts = []
  for (const { file, before, after, published } of state.entries.slice().reverse()) {
    try {
      const temp = tempPath(state, file)
      if (inspect(temp)) {
        check(sameFile(inspect(temp), published) && equal(snapshot(temp, { twin: file }), after),
          `临时文件有差异：${temp}`)
        fs.unlinkSync(temp)
      }
      const current = snapshot(file)
      if (equal(current, before)) continue
      check(equal(current, after) && sameFile(inspect(file), published), '文件归属、内容或权限已变化')
      if (before) replace(state, file, current, before, true)
      else fs.unlinkSync(file)
    } catch (error) {
      conflicts.push(`${file}：${error.message}`)
    }
  }
  for (const dir of state.created.slice().reverse()) {
    try {
      const current = inspect(dir.name)
      if (sameFile(current, dir)) fs.rmdirSync(dir.name)
    } catch (error) {
      if (error.code !== 'ENOTEMPTY') conflicts.push(`${dir.name}：${error.message}`)
    }
  }
  check(!conflicts.length, `保留用户修改和 ${record}，请人工核对后再预览恢复：${conflicts.join('；')}`)
}

// The CLI supplies a freshly recomputed plan. Hooks are only used by isolated tests.
export function apply(plan, token, step = () => {}) {
  check(plan.action === 'preview' && typeof token === 'string' && token === plan.token,
    '计划不匹配或已过期，请重新预览')
  const state = { version, bundle: 'universal', baseline: plan.baseline, upgrade: plan.upgrade, id: randomUUID(), pid: process.pid,
    root: process.cwd(), profile:plan.profile, entries: [], created: [] }
  function checkRefs() {
    for (const [file, hash] of Object.entries(plan.refs)) {
      check(digest(snapshot(file)) === hash, `引用已变化：${file}`)
    }
  }
  check(!inspect(journal), '事务占用中')
  checkRefs()
  fs.mkdirSync(journal, { mode: 0o700 })
  try {
    save(state)
    for (const change of plan.changes) {
      const { file, before, after, parent } = change
      step('before', file)
      check(equal(snapshot(file), before), `现场变化：${file}`)
      const dir = parent.dir === '.' ? stat('.') : inspect(parent.dir)
      check(dir && dir.ino === parent.ino && dir.dev === parent.dev && dir.mode === parent.mode,
        `父目录已变化：${parent.dir}`)
      writable(file, before)
      for (const name of dirsFor(file)) {
        if (!inspect(name)) {
          fs.mkdirSync(name)
          const { dev, ino } = inspect(name)
          state.created.push({ name, dev, ino })
        }
      }
      replace(state, file, before, after)
      step('after', file)
    }
    checkRefs()
    for (const { file, after, published } of state.entries) {
      check(equal(snapshot(file), after) && sameFile(inspect(file), published), `写后检查失败：${file}`)
    }
    verify()
    if (state.baseline) verifyCapture(plan.file)
  } catch (error) {
    undo(state)
    if (inspect(record)) cleanup(false)
    else fs.rmdirSync(journal)
    throw new Error(`${error.message}；本次写入已恢复`)
  }
  cleanup(false)
  const files = state.entries.map(e => e.file)
  if (state.baseline) return { action:'saved', files, origin:plan.origin, next:plan.next }
  if (state.upgrade) return { action: 'upgraded', from: state.upgrade.from, version, files,
    next: '运行 doctor，复查来源、项目差异和活动变更；项目迁移另行确认' }
  return { action: 'installed', files, next: '运行 doctor，核对待建档项' }
}

function readState() {
  const data = snapshot(record, { limit: 32 * 1024 * 1024 })
  check(data && data.mode === 0o600, '缺少安全的事务记录，禁止自动恢复，请人工核对')
  const state = JSON.parse(data.text)
  check(state.root === process.cwd() && /^[0-9a-f-]{36}$/.test(state.id) &&
    Number.isSafeInteger(state.pid) && state.pid > 0, '事务来源异常')
  try {
    process.kill(state.pid, 0)
    throw new Error('事务进程仍在运行，禁止恢复')
  } catch (error) {
    if (error.code !== 'ESRCH') throw error
  }
  const legacy = state.version === undefined
  check(legacy || (unified(state.version) ? state.bundle === 'universal' :
    releases.includes(state.version) && ['web', 'none'].includes(state.platform)),
    '未知事务版本，停止自动恢复')
  let catalog, known
  if (state.baseline !== undefined) {
    check(unified(state.version) && state.baseline === true && !state.upgrade && state.entries.length <= 1,
      '任务快照事务异常')
    known = {}
    for (const {file, before, after} of state.entries) {
      check(before === null && after.mode === 0o644, '任务快照禁止覆盖')
      const base = validateBaselineFile(file, after.text)
      check(state.version !== '0.7.0' || base.format === 1, '事务与任务快照版本不符')
      known[file] = after.text
    }
  } else if (state.upgrade !== undefined) {
    const expansion = profiled(state.version) && state.upgrade?.profile === 'core' && state.upgrade.toProfile === 'full'
    check((unified(state.version) || ['0.6.0','0.5.0'].includes(state.version)) && (state.upgrade?.from !== state.version || expansion) &&
      (unified(state.version) || state.upgrade?.project?.platform === state.platform), '升级事务版本异常，请用事务原版本核对恢复')
    catalog = catalogue(state.upgrade, state.version)
    known = catalog.target
  } else {
    known = legacy ? originalManaged('web') : managed(state.platform, state.version, state.profile)
    const bodies = templatesFor(state.version ?? '0.1.0')
    if (state.profile !== 'core') for (const [key, file] of Object.entries(defaults)) known[file] = bodies[key]
  }
  const allowed = new Set(catalog || state.baseline ? Object.keys(known) : ['AGENTS.md', projectPath, manifestPath, ...Object.keys(known)])
  const dirs = new Set([...allowed].flatMap(dirsFor))
  check(state.created.every(dir => dirs.has(dir.name)), '事务目录越界')
  for (const { file, before, after } of state.entries) {
    check(allowed.delete(file) && typeof after.text === 'string', '事务目标越界或重复')
    if (catalog) {
      const mode = before === null ? 0o644 : before.mode
      check(Number.isInteger(mode) && mode >= 0 && mode <= 0o777 && after.mode === mode &&
        transition(catalog, file, before) === after.text, `升级恢复依据无效：${file}`)
    } else if (file === 'AGENTS.md') {
      const original = before?.text ?? ''
      const eol = original.includes('\r\n') ? '\r\n' : '\n'
      const addition = original && !original.endsWith('\n') ? eol : ''
      check(after.text === original + addition + entry(eol, state.version ?? '0.1.0') + eol && after.mode === (before?.mode ?? 0o644),
        '入口恢复依据无效')
    } else {
      check(before === null && after.mode === 0o644, '不允许覆盖未托管文件')
      if (Object.hasOwn(known, file)) check(after.text === known[file], `恢复内容异常：${file}`)
    }
  }
  return state
}

export function recover(token) {
  const state = readState()
  const items = state.entries.map(({ file, before, after, published }) => {
    const current = snapshot(file, { twin: tempPath(state, file) })
    const action = equal(current, before) ? '无需恢复' : !equal(current, after) || !sameFile(inspect(file), published) ?
      '冲突：保留现场，需人工核对' : before ? '恢复原内容和权限' : '移除本次新增'
    return { file, action, hash: digest(current) }
  })
  const plan = digest({ state, items })
  if (token === undefined) return { action: 'recovery-preview', items, token: plan, directories: state.created.map(d => d.name) }
  check(token === plan, '恢复计划已变化，请重新预览')
  fs.mkdirSync(guard, { mode: 0o700 })
  try {
    check(equal(readState(), state), '事务已变化')
    undo(state)
  } catch (error) {
    fs.rmdirSync(guard)
    throw error
  }
  cleanup(true)
  return { action: 'recovered', next: state.baseline ? '重新预览任务快照' : state.upgrade ? '重新预览升级计划' : '重新预览安装计划' }
}
