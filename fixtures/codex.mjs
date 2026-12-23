import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline'

// Local discovery only: no thread, model turn, account or user-level installation.
export async function verifyDiscovery(root) {
  const home = fs.mkdtempSync(path.join(path.dirname(root), '.pf-host-'))
  const proxy = 'http://127.0.0.1:1'
  const env = {
    PATH: process.env.PATH, HOME: home, TMPDIR: home, XDG_CONFIG_HOME: home,
    CODEX_HOME: home, GIT_CONFIG_NOSYSTEM: '1', DO_NOT_TRACK: '1',
    HTTPS_PROXY: proxy, HTTP_PROXY: proxy, ALL_PROXY: proxy
  }
  const server = spawn('codex', ['app-server', '--listen', 'stdio://', '-c', 'analytics.enabled=false',
    '-c', 'projects.' + JSON.stringify(root) + '.trust_level="trusted"'],
  { cwd: root, env, stdio: ['pipe', 'pipe', 'ignore'], timeout: 20000 })
  const closed = once(server, 'close')
  const lines = createInterface({ input: server.stdout })
  const send = message => server.stdin.write(JSON.stringify(message) + '\n')
  try {
    send({ id: 1, method: 'initialize', params: {
      clientInfo: { name: 'productflow_test', title: 'ProductFlow', version: '1' },
      capabilities: { experimentalApi: true }
    } })
    for await (const line of lines) {
      const response = JSON.parse(line)
      assert.ok(!response.error, response.error?.message)
      if (response.id === 1) {
        send({ method: 'initialized' })
        send({ id: 2, method: 'skills/list', params: { cwds: [root], forceReload: true } })
      }
      if (response.id === 2) {
        const data = response.result.data.find(item => item.cwd === root)
        assert.ok(data)
        assert.deepEqual(data.errors, [])
        const names = ['acceptance', 'architecture', 'bootstrap', 'change', 'handoff', 'ia', 'inventory', 'redesign', 'ux', 'visual']
        for (const suffix of names) {
          const name = 'productflow-' + suffix
          const skill = data.skills.find(s => s.name === name && s.enabled)
          assert.ok(skill, name)
          assert.equal(skill.path, path.join(root, '.agents/skills', name, 'SKILL.md'))
        }
        return
      }
    }
    assert.fail('未获得 Codex skills/list 响应')
  } finally {
    server.kill()
    try { await closed } finally { fs.rmSync(home, { recursive: true, force: true }) }
  }
}
