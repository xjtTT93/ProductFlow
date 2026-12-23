// Repository-only audit. Never runs archive or writes files.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { posix as path } from 'node:path'

const id = 'establish-productflow-foundation'
const active = 'openspec/changes/' + id + '/'
const files = execFileSync('git',['ls-files','-z'],{encoding:'utf8'}).split('\0').filter(Boolean)
const exists = new Set(files)
const live = exists.has(active + 'proposal.md')
const date = process.argv[2] ?? 'YYYY-MM-DD'
if (process.argv[2]) assert.ok(live && /^\d{4}-\d\d-\d\d$/.test(date), '预演时指定归档日期 YYYY-MM-DD')
const archive = 'openspec/changes/archive/' + date + '-' + id + '/'
const move = file => file.startsWith(active) ? archive + file.slice(active.length) : file
const future = new Set(files.map(move))
assert.equal(future.size, exists.size, '归档路径冲突')
const targetExists = (paths, target) => paths.has(target) ||
  [...paths].some(file => file.startsWith(target.replace(/\/$/, '') + '/'))
const ids = new Set()
const patch = []
let count = 0, inbound = 0, outbound = 0
for (const file of files.filter(f => f.endsWith('.md'))) {
  const source = readFileSync(file,'utf8')
  if (file.startsWith(live ? active + 'specs/' : 'openspec/specs/')) {
    for (const [,key] of source.matchAll(/^#### Scenario: (\S+)/gm)) {
      assert.ok(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(key) && !ids.has(key), file + ': ' + key)
      ids.add(key)
    }
  }
  const changes = []
  for (const line of source.split('\n')) {
    const next = line.replace(/\]\(([^)\s#]+)(#[^)\s]*)?\)/g, (all, link, anchor = '') => {
      if (/^[a-z]+:|^\//i.test(link)) return all
      const destination = path.join(path.dirname(file),link)
      assert.ok(targetExists(exists,destination), file + ': ' + link)
      count++
      const dir = path.dirname(move(file))
      const expected = move(destination)
      assert.ok(targetExists(future,expected), expected)
      if (path.join(dir,link) === expected) return all
      const replacement = path.relative(dir,expected)
      assert.equal(path.join(dir,replacement),expected)
      if (file.startsWith(active)) outbound++
      else inbound++
      return '](' + replacement + anchor + ')'
    })
    if (next !== line) changes.push('@@','-' + line,'+' + next)
  }
  if (changes.length) patch.push('*** Update File: ' + move(file), ...changes)
}
assert.ok(ids.size, '没有找到生效或候选规格')
console.error({ live, scenarios: ids.size, links: count, inbound, outbound })
if (process.argv[2] && patch.length) console.log(['*** Begin Patch',...patch,'*** End Patch'].join('\n'))
