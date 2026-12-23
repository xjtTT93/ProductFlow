import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { stripTypeScriptTypes } from 'node:module'
import { pathToFileURL } from 'node:url'

export const chrome = [process.env.CHROME_BIN, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium'].find(file => file && fs.existsSync(file))

function build(root, source, stage) {
  const read = name => fs.readFileSync(path.join(source, name), 'utf8')
  const code = [read('records.ts'), read('verify.ts')].map(text => stripTypeScriptTypes(text)).join('\n')
  const page = `<!doctype html><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
    <style>${read('theme.css')}</style>
    <input aria-label="筛选"><main></main><footer><span role="status"></span><button class="action"></button></footer>
    <script>${code}</script>`
  const html = `<!doctype html><meta charset="utf-8"><output>pending</output>
    <iframe width="340" height="260" srcdoc="${page.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}"></iframe>`
  const out = path.join(root, 'build-' + stage)
  fs.mkdirSync(out)
  const file = path.join(out, 'index.html')
  fs.writeFileSync(file, html, { flag: 'wx' })
  return pathToFileURL(file).href
}

export function exercise(root, source, stage) {
  const url = build(root, source, stage)
  const dom = execFileSync(chrome, ['--headless', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-sync', '--disable-extensions', '--disable-component-update',
    '--host-resolver-rules=MAP * ~NOTFOUND', '--user-data-dir=' + path.join(root, 'profile-' + stage),
    '--virtual-time-budget=3000', '--dump-dom', url],
  { encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] })
  const output = dom.match(/<output>([^<]*)<\/output>/)?.[1]
  assert.ok(output?.includes('"passed"'), output)
  return JSON.parse(output)
}
