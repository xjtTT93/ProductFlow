// Build requests for the host's Pencil MCP bridge. Never open a .pen as a local file.
import { createHash } from 'node:crypto'
import { lstatSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const requireValue = (ok, message) => { if (!ok) throw new Error(message) }

export function target(file, object, openUris) {
  requireValue(typeof file === 'string' && file.endsWith('.pen') &&
    !/[\\:\x00-\x1f]/.test(file) && file.split('/').every(p =>
      p && p !== '..' && p !== '.' && p.toLowerCase() !== '.git'), '请提供项目内的相对 .pen 路径')
  requireValue(typeof object === 'string' && /^[a-zA-Z0-9_-]+$/.test(object), '需要稳定的单节点 ID')
  let current = process.cwd()
  for (const part of file.split('/')) {
    current = resolve(current, part)
    const item = lstatSync(current, { throwIfNoEntry: false })
    requireValue(!item?.isSymbolicLink() && (!item?.isFile() || item.nlink === 1), '拒绝设计源链接')
    if (item?.isDirectory()) {
      requireValue(!lstatSync(current + sep + '.git', { throwIfNoEntry: false }), '拒绝跨入其他项目')
    }
  }
  const uri = pathToFileURL(current).href
  requireValue(openUris.includes(uri), '目标未打开，核对 MCP 连接和文件；禁止按焦点换源')
  return { uri, source: file, object }
}

export function inspectNode(ref, render = false) {
  const id = JSON.stringify(ref.object)
  const input = render
    ? `TakeScreenshot([${id}], "detail")`
    : `Print(JSON.stringify(Get(${id})))`
  return { uri: ref.uri, description: render ? '预览指定对象画面' : '读取指定对象结构', input }
}

// One host call, only in an exclusively owned synthetic candidate. Never save or
// retry on transport failure: read variables and instances again first.
export function propagationProbe(ref, grant) {
  requireValue(grant?.zone === 'candidate' && grant.synthetic === true && grant.uri === ref.uri &&
    grant.writer && grant.writer === grant.exclusiveWriter && grant.action === 'probe-and-restore',
  '仅限已授权单写者合成候选')
  const { objects, name, before, temporary } = grant
  requireValue(Array.isArray(objects) && objects.includes(ref.object) && new Set(objects).size >= 2 &&
    objects.every(id => /^[\w-]+$/.test(id)) && /^[a-zA-Z][\w-]*$/.test(name) &&
    [before,temporary].every(v => /^#[0-9a-f]{6}$/i.test(v)) && before !== temporary, '变量或实例范围无效')
  return { uri:ref.uri, description:'验证候选变量传播并恢复', input: [
    'const {objects,name,before,temporary} = ' + JSON.stringify({objects,name,before,temporary}),
    'const initial = GetVariables().variables[name]',
    'const read = () => objects.map(id => Get(id,{resolveInstances:true,resolveVariables:true}).fill)',
    'if(initial?.type !== "color" || initial.value !== before || !read().every(v=>v===before)) throw Error("conflict")',
    'let during',
    'try { SetVariables({[name]:{...initial,value:temporary}}); during=read() } finally { SetVariables({[name]:initial}) }',
    'const restored=read()',
    'if(!restored.every(v=>v===before)) throw Error("restore mismatch")',
    'Print({during,restored,propagated:during.every(v=>v===temporary)})'
  ].join('\n') }
}

// An object-level version, not a claim about the entire file or unrelated components.
export function snapshot(ref, node) {
  requireValue(node?.id === ref.object && node.type, '断链：对象不匹配')
  return { ...ref, node, version: hash([ref.source, ref.object, node]) }
}

// Only advertise capabilities actually exercised by the host on this object.
export function observation(base, verified = {}) {
  requireValue(base.version === snapshot(base, base.node).version, '读取快照不一致')
  const { source, object, version } = base
  return { observed: { source, object, version }, capabilities: {
    ...verified, locate: true, version: true, write: verified.write === true && base.node.type === 'text'
  } }
}

export function previewChange(base, content) {
  requireValue(base.version === snapshot(base, base.node).version, '快照与版本不符')
  requireValue(base.node.type === 'text' && typeof base.node.content === 'string' &&
    !base.node.content.startsWith('$') && !base.node.reusable, '只支持候选区域的普通文本，不覆盖变量或实例')
  requireValue(typeof content === 'string' && content.trim() && !content.startsWith('$'), '需要普通文本')
  const after = { ...base.node, content }
  const next = snapshot(base, after)
  return { base, next, token: hash([base.uri, base.version, next.version]) }
}

// The host must hold exclusive edit authority from review through read-back.
// Check and mutate inside ONE execute; a separate read then unconditional Update is unsafe.
export function editRequest(plan, grant, reverse = false) {
  const { base, next, token } = previewChange(plan.base, plan.next.node.content)
  requireValue(token === plan.token && token === grant?.token && grant.uri === base.uri &&
    grant.object === base.object && grant.zone === 'candidate' && grant.writable === true &&
    grant.action === (reverse ? 'restore' : 'apply'), '写入权限、范围或计划不匹配')
  requireValue(typeof grant.writer === 'string' && grant.writer.trim() &&
    grant.writer === grant.exclusiveWriter, '未确认单写者，保持只读')
  const [from, to] = reverse ? [next, base] : [base, next]
  const input = [
    `const id = ${JSON.stringify(base.object)}`,
    `const before = ${JSON.stringify(from.node)}`,
    `const after = ${JSON.stringify(to.node)}`,
    'const same = (x,y) => JSON.stringify(x) === JSON.stringify(y)',
    'const current = Get(id)',
    'if (same(current,after)) Print("unchanged")',
    'else if (!same(current,before)) Print("conflict")',
    'else {',
    '  Update(id,{content:after.content})',
    '  if (!same(Get(id),after)) throw new Error("read-back mismatch")',
    '  Print("changed")',
    '}'
  ].join('\n')
  return { uri: base.uri, description: reverse ? '恢复候选文本原值' : '更新获准候选文本', input }
}

export function reconcile(plan, observed) {
  const current = snapshot(plan.base, observed)
  if (current.version === plan.base.version) return 'original'
  if (current.version === plan.next.version) return 'applied'
  return 'conflict'
}

// Serialise calls in one host; the caller must still rule out external editors.
const busy = new Set()
export async function executeEdit(plan, grant, execute, reverse = false) {
  const request = editRequest(plan, grant, reverse)
  requireValue(!busy.has(request.uri), '同一设计文档已有写入')
  busy.add(request.uri)
  try {
    return await execute(request)
  } finally {
    busy.delete(request.uri)
  }
}
