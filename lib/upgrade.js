import { isDeepStrictEqual as equal } from 'node:util'
import { check, digest, discover, inspect, snapshot } from './workspace.js'
import { entry, locateEntry, managed, manifest, manifestPath, projectPath, version } from './assets.js'
import { journal, plannedWrite, validateSources } from './plan.js'

// Compatibility is explicit. Never compare version strings to infer an upgrade path.
const supported = { '0.5.0': ['0.1.0', '0.2.0', '0.3.0', '0.4.0'],
  '0.6.0': ['0.1.0', '0.2.0', '0.3.0', '0.4.0', '0.5.0'],
  '0.7.0': ['0.1.0', '0.2.0', '0.3.0', '0.4.0', '0.5.0', '0.6.0'],
  '0.8.0': ['0.1.0', '0.2.0', '0.3.0', '0.4.0', '0.5.0', '0.6.0', '0.7.0'] }
const canonical = value => JSON.stringify(value, null, 2) + '\n'
supported['0.9.0'] = [...supported['0.8.0'],'0.8.0']
supported['0.10.0'] = [...supported['0.9.0'],'0.9.0']
supported['0.11.0'] = [...supported['0.10.0'],'0.10.0']
supported['0.12.0'] = [...supported['0.11.0'],'0.11.0']
supported['0.13.0'] = [...supported['0.12.0'],'0.12.0']
supported['0.14.0'] = [...supported['0.13.0'],'0.13.0']
supported['0.15.0'] = [...supported['0.14.0'],'0.14.0']
supported['0.16.0'] = [...supported['0.15.0'],'0.15.0']
supported[version] = [...supported['0.16.0'],'0.16.0']

function parse(text, file) {
  check(text, `缺少 ${file}，请先确认安装来源`)
  try { return JSON.parse(text) } catch { throw new Error(`${file} 损坏，请人工核对原版本`) }
}

// Reconstruct both sides from bundled releases, not from paths supplied by a
// manifest or recovery log. The project mapping is never a write target.
export function catalogue({ from, project, eol, profile = 'full', toProfile = profile }, target = version) {
  check(from === target || supported[target]?.includes(from), '未验证的版本组合，禁止升级或降级')
  validateSources(project, from)
  validateSources(project, target)
  check(eol === '\n' || eol === '\r\n', '无效的入口换行')
  check(profile === 'full' && toProfile === 'full' ||
    profile === 'core' && project.initialProfile === 'core' && ['core','full'].includes(toProfile), '不支持降档或未知档位')
  const render = (release, selected) => {
    const block = entry(eol, release)
    return {
      'AGENTS.md': block,
      ...managed(project.platform, release, selected),
      [manifestPath]: canonical(manifest(project, block, release, selected))
    }
  }
  return { base: render(from,profile), target: render(target,toProfile) }
}

function segment(file, state) {
  if (!state) return null
  if (file === 'AGENTS.md') {
    const block = locateEntry(state.text)
    check(block, 'AGENTS.md 托管区缺失')
    return block
  }
  return state.text
}

// Used both at planning time and before allowing an interrupted upgrade to roll back.
export function transition(catalog, file, before) {
  const { base, target } = catalog
  check(Object.hasOwn(target, file), '不是可升级的托管目标')
  const current = segment(file, before)
  if (!Object.hasOwn(base, file)) {
    check(!before, '同名文件未登记，不能自动接管')
  } else {
    check(current === base[file], '托管内容漂移或缺失，请先人工保留定制并恢复原基准')
  }
  if (base[file] === target[file]) return null
  if (file === 'AGENTS.md') return before.text.replace(current, () => target[file])
  return target[file]
}

function delta(before, after) {
  const oldLines = before ? before.split('\n') : []
  const newLines = after.split('\n')
  let start = 0
  while (start < oldLines.length && oldLines[start] === newLines[start]) start++
  while (oldLines.length > start && newLines.length > start && oldLines.at(-1) === newLines.at(-1)) {
    oldLines.pop()
    newLines.pop()
  }
  return { line: start + 1, removed: oldLines.slice(start), added: newLines.slice(start) }
}

function compare(report, readOnly, requested) {
  const indexState = snapshot(manifestPath)
  const index = parse(indexState?.text, manifestPath)
  check(index?.format === 1 && typeof index.version === 'string' && Array.isArray(index.assets),
    '未知或损坏的清单格式，不自动修复')
  report.from = index.version
  const mapping = snapshot(projectPath)
  const config = parse(mapping?.text, projectPath)
  validateSources(config, index.version)
  const { format, sources, mode, platform, create } = config
  const project = { format, sources, mode, ...(format === 1 ? { platform } : {}), create,
    ...(config.initialProfile ? {initialProfile:config.initialProfile} : {}) }
  const profile = index.profile ?? 'full'
  const toProfile = requested ?? profile
  report.profile = profile
  report.toProfile = toProfile
  const agents = snapshot('AGENTS.md', { limit: 1024 * 1024 })
  const block = locateEntry(agents?.text ?? '')
  check(block, '缺少已登记的 AGENTS.md 托管区')
  const upgrade = { from: index.version, profile, toProfile, project, eol: block.includes('\r\n') ? '\r\n' : '\n' }
  const catalog = catalogue(upgrade)
  const expected = JSON.parse(catalog.base[manifestPath])
  check(equal(index.adapters, expected.adapters), '适配器与来源版本组合未验证')
  report.adapters = { current: index.adapters, target: JSON.parse(catalog.target[manifestPath]).adapters }
  if (!equal(index, expected)) {
    const extra = index.assets.filter(a => a?.owner === 'managed' && typeof a.file === 'string' &&
      !Object.hasOwn(catalog.base, a.file))
    for (const asset of extra) report.items.push({ file: asset.file, action: '疑似退役或未知：保留，不自动删除' })
    throw new Error('清单与原包或项目映射不一致，请核对归属；项目迁移需另行确认')
  }
  const refs = { [projectPath]: digest(mapping) }
  const changes = []
  const conflicts = []
  for (const file of Object.values(sources)) {
    const current = snapshot(file)
    check(current, `来源缺失：${file}，请另行核对项目映射`)
    refs[file] = digest(current)
  }
  report.preserved = [projectPath, ...Object.values(sources), 'openspec/']
  // The manifest is always last. Unknown historical files are never deleted.
  for (const file of Object.keys(catalog.base)) {
    if (!Object.hasOwn(catalog.target, file)) report.items.push({ file, action: '退役提示：仅保留' })
  }
  for (const [file, desired] of Object.entries(catalog.target)) {
    const old = catalog.base[file]
    const item = { file, base: old === undefined ? null : digest(old), target: digest(desired) }
    report.items.push(item)
    try {
      const before = file === manifestPath ? indexState : file === 'AGENTS.md' ? agents : snapshot(file)
      item.current = before ? digest(segment(file, before)) : null
      const text = transition(catalog, file, before)
      if (text === null) {
        item.action = '复用'
        refs[file] = digest(before)
        continue
      }
      // Show only package text, never project prose, private overrides or the raw manifest.
      if (file !== manifestPath) item.diff = delta(old, desired)
      const change = plannedWrite(file, text, before, readOnly)
      changes.push(change)
      item.action = !before ? '创建' : file === 'AGENTS.md' ? '更新托管区' : '更新'
      item.mode = change.after.mode.toString(8)
    } catch (error) {
      item.action = '冲突'
      item.reason = error.message
      conflicts.push(file)
    }
  }
  check(!conflicts.length, `以下目标有冲突：${conflicts.join('、')}，整份计划已停止`)
  if (!changes.length) return { ...report, action: 'unchanged' }
  // Restoring a locally edited file to identical bytes still needs fresh consent.
  const stamps = [...Object.keys(refs), ...changes.filter(c => c.before).map(c => c.file)].map(file => {
    const { dev, ino, ctimeMs } = inspect(file)
    return [file, dev, ino, ctimeMs]
  })
  const token = readOnly ? undefined : digest({ command: 'upgrade', info: report.info, version, upgrade, changes, refs, stamps })
  return { ...report, action: 'preview', token, upgrade, project, changes, refs,
    permission: '仅更新所列托管内容与清单，允许必要的临时文件、父目录及 .productflow-txn/；不提交',
    recovery: '失败逆序恢复。中断后先运行 doctor、recover；冲突保留现场与恢复记录。' }
}

export function upgradePlan(readOnly = false, requested) {
  const report = { info: discover(), version, items: [] }
  try {
    check(!inspect(journal), '存在事务，请先运行 doctor 和 recover')
    return compare(report, readOnly, requested)
  } catch (error) {
    return { ...report, action: 'blocked', next: error.message }
  }
}
