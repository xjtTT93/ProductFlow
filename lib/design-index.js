import path from 'node:path'
import { check, digest, inspect, relative, excludedPath, snapshot } from './workspace.js'

// Only primary fields can establish currency. Never tokenize the notes as assets.
const token = /^[^\s|#@`]+#[^\s|#@`]+@[^\s|#@`]+$/u
const label = s => s.trim().replace(/^`([^`]+)`$/, '$1')
const cells = line => line.replace(/^\||\|$/g, '').split('|').map(label)
const state = /^(正式|候选|撤回|已撤回|已替代|废弃)$/
const assetKey = ref => ref.split('@')[0]

function boundedJSON(text) {
  check(Buffer.byteLength(text) <= 524288, '设计清单超过 512 KiB')
  let data
  try { data = JSON.parse(text) } catch { throw new Error('设计清单 JSON 无效') }
  function visit(value, depth) {
    check(depth <= 12, '设计清单层级过深')
    if (value && typeof value === 'object') for (const child of Object.values(value)) visit(child, depth + 1)
  }
  visit(data, 0)
  return data
}

const valid = s => typeof s === 'string' && /^[\w.-]{1,128}$/.test(s)

// Never return prose, actor identities or instructions from a candidate decision.
function approvalClues(data, file, approval, version) {
  const clues = []
  const nodes = new Set(data.roots.map(node=>node.id))
  function collect(value, origin, field) {
    check(clues.length < 512, '批准候选过多，请限定范围')
    const clue = { file:origin, field, status:'候选，另核决定' }
    if (!value || typeof value !== 'object' || Array.isArray(value)) clue.status = '结构未知'
    else {
      for (const key of ['object','version','platform','state','decision']) {
        if (valid(value[key])) clue[key] = value[key]
      }
      clue.missing = ['object','version','platform','state','decision'].filter(k=>!clue[k])
      if (clue.missing.length === 5) clue.status = '范围未知'
      const fields = ['scope','baseline','userMessage','evidence','date','confirmedOn','frames']
      clue.fields = fields.filter(k=>Object.hasOwn(value,k))
      clue.invalid = []
      for (const k of ['scope','baseline','userMessage']) {
        if (clue.fields.includes(k) && typeof value[k] !== 'string') clue.invalid.push(k)
      }
      for (const k of ['date','confirmedOn']) if (clue.fields.includes(k)) {
        const date = value[k]
        if (typeof date === 'string' && /^\d{4}-\d\d-\d\d$/.test(date) &&
          Number.isFinite(Date.parse(date)) && new Date(date).toISOString().startsWith(date)) clue[k] = date
        else clue.invalid.push(k)
      }
      if (clue.fields.includes('frames')) {
        const ids = value.frames
        if (Array.isArray(ids) && ids.length && ids.length <= 2000 && ids.every(valid)) {
          const seen = new Set(), duplicates = new Set()
          for (const id of ids) seen.has(id) ? duplicates.add(id) : seen.add(id)
          clue.frames = [...seen].map(id=>({id,status:duplicates.has(id)?'歧义':nodes.has(id)?'命中':'缺失'}))
        } else clue.invalid.push('frames')
      }
      clue.deferred = Object.entries(value).filter(([,v])=>v==='deferred' || v==='暂缓')
        .map(([key])=>key).filter(valid).slice(0,32)
      if (Object.hasOwn(value,'revisions') && !Array.isArray(value.revisions)) clue.invalid.push('revisions')
      if (Object.hasOwn(value,'replaces')) {
        const prior = value.replaces
        if (valid(prior?.object) && valid(prior.version)) {
          clue.replaces = {object:prior.object,version:prior.version}
        } else clue.invalid.push('replaces')
      }
      if (clue.fields.includes('scope') || clue.frames) clue.status = '范围线索，另核决定'
      if (clue.invalid.length) clue.status = '不可核实'
      if (version && clue.version && clue.version !== version) clue.status = '错版'
      if (['status','result','decision'].some(key=>clue.deferred.includes(key))) clue.status = '暂缓'
      if (value.revoked || /^(revoked|withdrawn|replaced|superseded|撤回|已撤回|已替代)$/i.test(value.status ?? value.result)) {
        clue.status = '撤回或替代'
      }
      if (value.link || value.url) clue.external = '未追踪外链'
    }
    clues.push(clue)
    if (Array.isArray(value?.revisions)) {
      value.revisions.forEach((row,i)=>collect(row,origin,field+'.revisions['+i+']'))
    }
  }
  for (const name of ['approval','loadingOverlayApproval']) if (Object.hasOwn(data,name)) collect(data[name],file,name)
  const adjacent = path.join(path.dirname(file),'approval.json')
  for (const ref of new Set([approval,adjacent])) {
    if (!ref || ref === file) continue
    const field = ref === approval ? 'approvalFile' : '同目录候选'
    try {
      const raw = snapshot(ref,{limit:524288})
      if (raw) collect(boundedJSON(raw.text),ref,field)
      else if (ref === approval) throw new Error()
    } catch { clues.push({file:ref,field,status:'不可核实'}) }
  }
  const unique = new Map()
  for (const clue of clues) {
    const {file:location,field,...details} = clue
    const key = clue.decision && !clue.missing.length && !clue.fields.length ? digest(details) : digest(clue)
    if (!unique.has(key)) unique.set(key,{...clue,origins:[]})
    unique.get(key).origins.push({file:location,field})
  }
  return [...unique.values()]
}

// A manifest locates objects. ProductFlow still requires an independent scoped decision.
export function jsonIndex(text, file) {
  const data = boundedJSON(text)
  check(typeof data?.source === 'string' && Array.isArray(data.roots) &&
    data.roots.length && data.roots.length <= 2000, '未知设计清单结构，仅作候选')
  const resolve = ref => {
    const name = relative(ref)
    check(!excludedPath(name) && !/[#@]/.test(name), '设计引用越界或不明确')
    return path.join(path.dirname(file), name)
  }
  const source = resolve(data.source)
  const item = inspect(source)
  check(item?.isFile() && item.nlink === 1 && item.size && (item.mode & 0o444), '设计源不可用：' + source)
  const approval = data.approvalFile === undefined ? null : resolve(data.approvalFile)
  if (approval) {
    const doc = inspect(approval)
    check(approval !== source && approval !== file && approval.endsWith('.json') &&
      doc?.isFile() && doc.nlink === 1 && doc.size && (doc.mode & 0o444), '批准引用缺失或不独立')
  }
  const version = data.version ?? digest(text)
  const nodes = data.roots.map(node => node?.id)
  check(valid(version) && nodes.every(valid) && new Set(nodes).size === nodes.length, '节点冲突或版本不明确')
  const pending = data.roots.filter(node => node.placeholder === true ||
    [node.status, data.status].some(s => /^(candidate|revoked|draft|withdrawn|候选|撤回|已撤回)$/i.test(s))).map(node => node.id)
  const clues = approvalClues(data,file,approval,data.version)
  const evolution = replacementHints(clues,nodes,data.version)
  return { source, version, nodes, pending, approval, clues, evolution,
    versionBasis:data.version ? '清单声明' : '仅清单摘要，不是源版本', status:'已定位，批准及实际源版本另验' }
}

// The direction is old -> new. Even an unambiguous link does not confer G3 approval.
function replacementHints(clues,nodes,version) {
  const hints = clues.filter(c=>c.replaces).map(c=>({
    prior:c.replaces, object:c.object, version:c.version, platform:c.platform, state:c.state,
    decision:c.decision, origins:c.origins,
    status:!c.missing.length && c.version===version && nodes.includes(c.object) &&
      ['候选，另核决定','范围线索，另核决定'].includes(c.status) ? '待核决定' : '替代范围或有效性不明'
  }))
  const outgoing = new Map()
  for (const h of hints) {
    const key = JSON.stringify([h.platform,h.state,h.prior.object,h.prior.version])
    if (!outgoing.has(key)) outgoing.set(key,[])
    outgoing.get(key).push(h)
  }
  for (const start of hints) {
    const seen = new Set()
    let h = start
    while (h) {
      if (seen.has(h)) { start.status = '替代循环'; break }
      seen.add(h)
      const options = outgoing.get(JSON.stringify([h.platform,h.state,h.prior.object,h.prior.version]))
      if (options.length!==1) { start.status = '多个替代候选'; break }
      if (h.status!=='待核决定') { start.status = h.status; break }
      h = outgoing.get(JSON.stringify([h.platform,h.state,h.object,h.version]))?.[0]
    }
  }
  return hints
}

export function designIndex(text, file) {
  if (file?.toLowerCase().endsWith('.json')) {
    try {
      const index = jsonIndex(text, file)
      return (asset, surface) => {
        if (asset.source !== index.source || asset.version !== index.version ||
          !index.nodes.includes(asset.object) || index.pending.includes(asset.object)) {
          return '设计清单对象或版本不符，或仍为候选：' + file
        }
        for (const h of index.evolution) {
          if (surface && (h.platform && h.platform!==surface.platform || h.state && h.state!==surface.state)) continue
          if (h.prior.object===asset.object && h.prior.version===asset.version ||
              h.object===asset.object && (h.status!=='待核决定' || h.decision!==asset.decision)) {
            return '设计替代关系需核对：'+h.status
          }
        }
        const conflict = index.clues.find(c => (c.object === asset.object || c.frames?.some(f=>f.id === asset.object) ||
          !c.object && !c.frames) &&
          (!surface || (!c.platform || c.platform === surface.platform) && (!c.state || c.state === surface.state)) &&
          (['撤回或替代','错版','不可核实','暂缓'].includes(c.status) ||
            c.frames?.some(f=>f.id === asset.object && f.status !== '命中') ||
            ((c.object || c.frames) && c.decision && c.decision !== asset.decision)))
        return conflict ? '批准引用冲突或失效，需复核：' + conflict.file + '#' + conflict.field : null
      }
    } catch (error) {
      return () => error.message
    }
  }
  const entries = []
  let fence, columns, example, comment
  const lines = text.split(/\r?\n/)
  for (const [i, raw] of lines.entries()) {
    let line = raw.trim()
    if (fence) {
      if (line.startsWith(fence) && /^[`~]+$/.test(line)) fence = null
      continue
    }
    let visible = ''
    while (comment || line.includes('<!--')) {
      if (!comment) {
        const start = line.indexOf('<!--')
        visible += line.slice(0, start) + ' '
        line = line.slice(start + 4)
      }
      const end = line.indexOf('-->')
      comment = end === -1
      if (comment) {
        line = ''
        break
      }
      line = line.slice(end + 3)
    }
    line = (visible + line).trim()
    fence = line.match(/^(?:`{3,}|~{3,})/)?.[0]
    if (fence || /^(?: {4}|\t|>)/.test(raw)) continue
    const heading = line.match(/^(#+)\s+(.+)/)
    if (heading) {
      if (heading[1].length <= example) example = null
      if (!example && /示例|样例|example/i.test(heading[2])) example = heading[1].length
    }
    if (example) continue
    let status, value, field, ambiguous = false
    if (line.includes('|')) {
      const row = cells(line)
      if (row.every(c => /^:?-{3,}:?$/.test(c))) continue
      const next = lines[i+1]?.trim()
      if (next?.includes('|') && cells(next).every(c => /^:?-{3,}:?$/.test(c))) {
        columns = row
        continue
      }
      if (!row.some(c => state.test(c))) continue
      const where = pattern => columns.flatMap((c, n) => pattern.test(c) ? [n] : [])
      const states = columns ? where(/^(状态|资产状态|设计状态)$/) : [0]
      const refs = columns ? where(/^(正式引用|正式设计引用|设计引用|资产引用|引用)$/) : [1]
      status = row[states[0]]
      value = row[refs[0]]
      field = columns?.[refs[0]] ?? '第2列'
      ambiguous = states.length !== 1 || refs.length !== 1 || !state.test(status) ||
        (columns && columns.length !== row.length) || !token.test(value)
    } else {
      columns = null
      const [first, ...rest] = line.split(/\s+/)
      if (!state.test(first)) continue
      status = first
      value = label(rest[0] ?? '')
      field = '主引用'
      const notes = rest.findIndex((word, n) => n > 0 && /^(?:备注|替代|示例)(?:[：:]|$)/.test(word))
      ambiguous = !token.test(value) || rest.slice(1, notes < 0 ? undefined : notes).some(word => token.test(label(word)))
    }
    const location = (file ?? '设计入口') + ':' + (i+1) + ' ' + field
    if (ambiguous) {
      for (const ref of line.split(/[\s|`]+/).filter(t => token.test(t))) {
        entries.push({ location, ref, status: '字段歧义' })
      }
    } else entries.push({ location, ref: value, status })
  }
  return asset => {
    const ref = asset.source + '#' + asset.object + '@' + asset.version
    const related = entries.filter(e => assetKey(e.ref) === assetKey(ref))
    const active = related.filter(e => e.status === '正式')
    const issues = related.filter(e => e.status === '字段歧义' ||
      (e.ref === ref && e.status !== '正式'))
    if (active.length === 1 && active[0].ref === ref && !issues.length) return null
    const reason = issues.length || active.length > 1 ? '冲突或字段歧义，需裁决' : '缺失或版本变化'
    const locations = related.map(e => e.location + ' ' + e.status).join('、') ||
      lines.flatMap((line, i) => line.includes(ref) ? [file + ':' + (i+1) + ' 非正式字段'] : []).join('、')
    return '正式设计引用' + reason + '：' + ref + '（' + (locations || file || '未映射') + '）'
  }
}
