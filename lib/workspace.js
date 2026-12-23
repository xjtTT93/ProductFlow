import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'

export const digest = value => createHash('sha256').update(
  typeof value === 'string' ? value : JSON.stringify(value)
).digest('hex')

export function check(condition, message) {
  if (!condition) throw new Error(message)
}

export function relative(file) {
  check(typeof file === 'string' && !/[\\:\x00-\x1f]/.test(file) &&
    file.split('/').every(part => part && part !== '.' && part !== '..' &&
      !/^\.git$/i.test(part) && !/[ .]$/.test(part)), `非法项目路径：${file}`)
  return file
}

export const alias = file => file.normalize('NFC').toLowerCase()
export const stat = file => fs.lstatSync(file, { throwIfNoEntry: false })

// All callers work from the verified project root. Never follow a symlink in any segment.
export function inspect(file) {
  let parent = '.'
  for (const part of relative(file).split('/')) {
    const entry = path.join(parent, part)
    const item = stat(entry)
    const names = fs.readdirSync(parent).filter(n => alias(n) === alias(part))
    check(names.length === 0 || (names.length === 1 && names[0] === part),
      `路径别名冲突：${entry}`)
    if (!item) return undefined
    check(!item.isSymbolicLink(), `拒绝链接：${entry}`)
    if (entry === file) return item
    check(item.isDirectory(), `不是目录：${entry}`)
    check(!stat(path.join(entry, '.git')), `不能跨入嵌套 Git 工作树：${entry}`)
    parent = entry
  }
}

export function snapshot(file, { twin, limit = 2097152, binary = false } = {}) {
  check(!sensitive(file), '不读取敏感路径')
  const item = inspect(file)
  if (!item) return null
  const pending = twin && inspect(twin)
  const linked = item.nlink === 2 && pending?.dev === item.dev && pending.ino === item.ino
  check(item.isFile() && (item.nlink === 1 || linked) && !(item.mode & 0o7000),
    `拒绝非普通文件、硬链接或特殊权限：${file}`)
  check(item.size <= limit && (item.mode & 0o444), `文件过大或不可读：${file}`)
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
  try {
    const opened = fs.fstatSync(fd)
    check(opened.dev === item.dev && opened.ino === item.ino, `文件已变化：${file}`)
    const bytes = fs.readFileSync(fd)
    if (binary) return { bytes, mode: item.mode & 0o777 }
    const text = bytes.toString('utf8')
    check(!text.includes('\0') && Buffer.from(text).equals(bytes), `需要 UTF-8 文本：${file}`)
    return { text, mode: item.mode & 0o777 }
  } finally {
    fs.closeSync(fd)
  }
}

export function writable(file, before) {
  let dir = path.dirname(file)
  while (dir !== '.' && !stat(dir)) dir = path.dirname(dir)
  const parent = stat(dir)
  check(parent.isDirectory() && (parent.mode & 0o222) && (!before || (before.mode & 0o222)),
    `不可写：${file}（检查文件和父目录权限）`)
  fs.accessSync(dir, fs.constants.W_OK | fs.constants.X_OK)
  if (before) fs.accessSync(file, fs.constants.W_OK)
  return { dir, mode: parent.mode, dev: parent.dev, ino: parent.ino }
}

export function git(...args) {
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0',
    GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1' }
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR']) delete env[key]
  return execFileSync('git', ['-c', 'core.fsmonitor=false', ...args],
    { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16777216 })
}

export function enterRoot(target) {
  check(!fs.lstatSync(target).isSymbolicLink(), '不能以链接作为项目根')
  process.chdir(target)
  check(process.platform !== 'win32', '首版仅支持本地 POSIX 文件系统')
  check(process.cwd() !== '/', '不能选择文件系统根')
  for (let dir = process.cwd(); ; dir = path.dirname(dir)) {
    check(path.basename(dir).toLowerCase() !== '.git', '不能在 Git 元数据内操作')
    if (stat(path.join(dir, '.git'))) {
      check(dir === process.cwd(), '必须明确选择 Git 根：' + dir)
      break
    }
    if (dir === '/') break
  }
  gitState()
}

function gitState() {
  const marker = stat('.git')
  if (!marker) {
    check(!(stat('HEAD') && stat('objects') && stat('refs')), '不能把裸仓库作为普通项目')
    return '非仓库'
  }
  check(marker.isDirectory() || marker.isFile(), 'Git 元数据异常')
  if (!available('git')) return 'Git 程序不可用'
  let root
  try { root = git('rev-parse', '--show-toplevel').trimEnd() } catch {
    throw new Error('Git 元数据异常，请核对项目根与权限')
  }
  check(fs.realpathSync(root) === process.cwd(), '必须明确选择 Git 根：' + root)
  return '可用'
}

function visibility(command) {
  let result = '当前不可见'
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!path.isAbsolute(dir)) continue
    try {
      fs.accessSync(path.join(dir, command), fs.constants.X_OK)
      return '可见'
    } catch (error) {
      if (!['ENOENT','ENOTDIR'].includes(error.code)) result = '检查受限'
    }
  }
  return result
}
const available = command => visibility(command) === '可见'

const omit = /^(?:\.git|node_modules|dist|build|vendor|Pods|\.productflow-txn|\.gradle|\.expo|\.next|coverage|\.cache)$/i
export const sensitive = file => /(^|\/)(?:\.env(?:\..*)?|\.npmrc|\.netrc|\.ssh|\.aws|\.gnupg|\.git-credentials|id_rsa|id_ed25519|(?:secrets?|credentials?)(?:\..*)?|[^/]+\.(?:pem|key|p12|pfx|keystore))($|\/)/i.test(file)
export const excludedPath = file => sensitive(file) || file.split('/').some(part=>omit.test(part))
export const limits = { file: 16*1024*1024, total: 128*1024*1024, count: 10000, manifest: 2097152 }

export function cost(sizes, incomplete = false) {
  const groups = new Map(), oversized = []
  let bytes = 0, largestFile = null
  for (const [file,size] of sizes) {
    bytes += size
    if (!largestFile || size > largestFile.bytes) largestFile = {file,bytes:size}
    const parts = file.split('/')
    const dir = parts.length === 1 ? '.' : parts.slice(0,Math.min(2,parts.length-1)).join('/')
    groups.set(dir,(groups.get(dir) ?? 0) + size)
    if (size > limits.file) oversized.push(file)
  }
  const largest = [...groups].sort((a,b)=>b[1]-a[1]).slice(0,6).map(([path,bytes])=>({path,bytes}))
  return { count:sizes.size, bytes, largest, largestFile, oversized, limits, incomplete,
    overBudget: oversized.length > 0 || bytes > limits.total || sizes.size > limits.count,
    estimate: incomplete ? '可见下界，未完整核对' : '当前现场估算，不代表可保存或 Git 核验' }
}

function asset(file) {
  const archived = /(^|\/)(archive|history|deprecated)(\/|$)/i.test(file)
  const lifecycle = archived ? '存档' : /(^|\/)current\//i.test(file) ? '现行线索' : '未知'
  const match = [
    [/approval\.json$/i,'批准候选'], [/design-manifest\.json$|^design\/README\.md$/i,'设计索引'],
    [/\.pen$/i,'设计源'], [/^openspec\/.*spec\.md$/,'规格'], [/^openspec\//,'变更与配置'],
    [/screenshots|validation|acceptance/i,'实测线索'], [/session|journey|flow\.md/i,'任务路径'],
    [/(^|\/)(ia|sitemap)\.md$/i,'IA'], [/AGENTS\.md$/i,'项目规则'], [/README\.md$/i,'产品说明候选']
  ].find(([pattern])=>pattern.test(file))
  return { file, role:match?.[1] ?? '待分类', lifecycle, basis:'路径与文件名，内容和权威性未验' }
}

// Inventory reads names and metadata only. Explicitly selected targets still go through inspect().
export function scanFiles() {
  const files = [], excluded = [], stamps = [], sizes = new Map()
  let count = 0, incomplete = false
  function visit(dir, depth) {
    if (depth > 40) { excluded.push(dir); incomplete = true; return }
    let names
    try { names = fs.readdirSync(dir).sort() } catch (error) {
      if (dir === '.') throw error
      incomplete = true; excluded.push(dir); return
    }
    for (const name of names) {
      if (++count > 50000) { incomplete = true; return }
      const file = path.join(dir, name)
      if (omit.test(name) || sensitive(file)) { excluded.push(file); continue }
      let s
      try { s = stat(file) } catch { incomplete = true; excluded.push(file); continue }
      if (!s || s.isSymbolicLink() || !(s.mode & 0o444) || name.includes('\uFFFD')) {
        if (!s || !(s.mode & 0o444) || name.includes('\uFFFD')) incomplete = true
        excluded.push(file)
      } else if (s.isDirectory()) {
        if (!(s.mode & 0o111)) incomplete = true
        if (!(s.mode & 0o111) || stat(path.join(file,'.git'))) excluded.push(file)
        else visit(file, depth + 1)
      } else if (s.isFile() && s.nlink === 1) {
        files.push(file)
        sizes.set(file,s.size)
        stamps.push([file,s.dev,s.ino,s.mode,s.size,s.ctimeMs])
      } else excluded.push(file)
    }
  }
  visit('.', 0)
  return { files, excluded, incomplete, sizes, stamp: digest(stamps) }
}

export function discover(change) {
  const gitStatus = gitState()
  const enabled = gitStatus === '可用'
  const { files, excluded, incomplete, stamp, sizes } = scanFiles()
  for (const file of files) if (file.startsWith('.productflow/baselines/') ||
    (change && file === 'openspec/changes/' + change + '/evidence/productflow.json')) sizes.delete(file)
  const { dev, ino, mode } = stat('.')
  const names = (...args) => git(...args, '-z').split('\0').filter(Boolean).sort()
  let branch = null
  if (enabled) try { branch = git('symbolic-ref', '--short', 'HEAD').trim() } catch { /* detached */ }
  const candidates = files.filter(f => /\.(md|pen)$/i.test(f) || /(^|\/)(design-manifest|approval)\.json$|^openspec\//.test(f))
  const visible = files.filter(f=>!f.startsWith('.productflow/') && !f.startsWith('.agents/'))
  const assets = visible.filter(f=>/\.(md|pen|json)$/i.test(f) && !/package(-lock)?\.json$/.test(f) ||
    /(^|\/)screenshots\/.*\.(png|webp|jpe?g)$/i.test(f)).map(asset)
  const groups = new Map()
  for (const item of assets) {
    if (!groups.has(item.role)) groups.set(item.role,{role:item.role,counts:{},paths:[]})
    const group = groups.get(item.role)
    group.counts[item.lifecycle] = (group.counts[item.lifecycle] ?? 0) + 1
    if (item.lifecycle !== '存档') group.paths.push(item.file)
  }
  const openspec = inspect('openspec')
  const toolStatus = { codex: visibility('codex'), openspec: visibility('openspec') }
  const tools = { codex: toolStatus.codex === '可见', openspec: toolStatus.openspec === '可见', pencil: '未连接' }
  const spec = !openspec ? '缺失：需单独准备 OpenSpec 后复查' :
    openspec.isDirectory() && ['config.yaml', 'config.yml', 'specs', 'changes'].some(f =>
      inspect('openspec/' + f)) ? '已识别结构；自定义配置兼容性需复核' : '结构未知：请人工核对，不迁移'
  return {
    root: process.cwd(), identity: { dev, ino, mode }, kind: enabled ? 'git' : 'snapshot', gitStatus,
    scan: { count: files.length, excluded, incomplete, stamp },
    coverage: cost(sizes,incomplete), toolStatus,
    assets, groups:[...groups.values()].map(({role,counts,paths})=>({role,counts,
      examples:paths.slice(0,3), next:paths.length>1 ? '存在多个候选，核对分歧，不自动切换' :
        paths.length ? '先核对范围与来源' : '仅发现存档，不推定现行'})),
    terminals:[...new Set(visible.map(f=>f.split('/')[0]).filter(d=>['ios','android','web'].includes(d)))],
    branch, head: enabled ? git('rev-parse', '--revs-only', 'HEAD').trim() || null : null,
    staged: enabled ? names('diff', '--cached', '--name-only', '--no-ext-diff', '--ignore-submodules') : [],
    unstaged: enabled ? names('diff', '--name-only', '--no-ext-diff', '--ignore-submodules') : [],
    untracked: enabled ? names('ls-files', '--others', '--exclude-standard') : [],
    candidates, rules: candidates.filter(f => /(^|\/)AGENTS\.md$/i.test(f)),
    platformHint: files.some(f => /\.(html|tsx|vue|svelte|pen)$/i.test(f)) ? '可能有 UI，需确认' : '未知',
    roles: '审批角色、现有改动归属及本地限制须核对项目规则，未自动授权',
    tools, openspec: tools.openspec ? spec : spec + '；当前未找到 OpenSpec CLI（' + toolStatus.openspec + '），请核对环境'
  }
}
