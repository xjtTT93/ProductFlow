import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { chrome, exercise } from '../fixtures/browser.mjs'

const repo = fileURLToPath(new URL('../', import.meta.url))

for (const mode of ['bootstrap', 'adopt']) {
  test(`真实 Web 构建及低窄窗回归：${mode}`, { skip: !chrome && '需指定 CHROME_BIN' }, t => {
    const root = fs.mkdtempSync(path.join(repo, '.pf-web-'))
    t.after(() => fs.rmSync(root, { recursive: true, force: true }))
    const cli = args => JSON.parse(execFileSync(process.execPath,
      [path.join(repo, 'productflow.js'), '--root', root, '--json', ...args], { encoding: 'utf8' }))
    execFileSync('git', ['init', '-q', root])
    const source = path.join(root, 'src')
    const samples = path.join(repo, 'fixtures/web')
    const args = ['init', '--mode', mode]
    let previous
    if (mode === 'adopt') {
      fs.cpSync(samples, source, { recursive: true })
      previous = exercise(root, source, 'before')
      fs.rmSync(path.join(root, 'profile-before'), { recursive: true, force: true })
      args.push('--review', cli(args).review, '--scope', 'rules', '--source', 'none')
    }
    cli([...args, '--apply', cli(args).token])
    if (mode === 'bootstrap') fs.cpSync(samples, source, { recursive: true })
    for (const file of fs.readdirSync(samples)) {
      assert.deepEqual(fs.readFileSync(path.join(source, file)), fs.readFileSync(path.join(samples, file)))
    }
    const result = exercise(root, source, 'after')
    assert.deepEqual(result, { width: 340, height: 260, calls: [47, 47], notifications: [], result: 'passed' })
    if (previous) assert.deepEqual(result, previous)
  })
}
