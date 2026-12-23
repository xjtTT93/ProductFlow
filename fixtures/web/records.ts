// Synthetic acceptance fixture. No storage, accounts or real transport.
type Item = { id: number, title: string, done: boolean }
type Mode = 'ok' | 'failed' | 'unknown'

const records: Item[] = Array.from({ length: 48 }, (_, id) => ({
  id, title: id === 47 ? '跨分区记录'.repeat(24) : '记录 ' + id, done: false
}))
const calls: number[] = []
const notifications: number[] = []
const list = document.querySelector('main')!
const feedback = document.querySelector('[role=status]')!
const action = document.querySelector('button') as HTMLButtonElement
const input = document.querySelector('input') as HTMLInputElement
let mode: Mode = 'ok'
let writable = false
let current = 47
let checking = false

function inspectRecord(item: Item, opener: HTMLButtonElement) {
  const scroll = list.scrollTop
  const rows = Array.from(list.children)
  const back = document.createElement('button')
  back.textContent = '返回列表'
  const detail = document.createElement('p')
  detail.textContent = '详情 #' + item.id + ' ' + item.title
  list.replaceChildren(back, detail)
  input.disabled = true
  const disabled = action.disabled
  action.disabled = true
  back.focus()
  back.onclick = () => {
    list.replaceChildren(...rows)
    input.disabled = false
    action.disabled = disabled
    list.scrollTop = scroll
    opener.focus({ preventScroll: true })
  }
}

function render() {
  const matches = records.filter(r => r.title.includes(input.value))
  list.replaceChildren()
  for (const item of matches) {
    const row = document.createElement('p')
    row.textContent = '#' + item.id + ' ' + item.title + (item.done ? ' · 已完成' : '')
    const open = document.createElement('button')
    open.textContent = '查看'
    open.onclick = () => inspectRecord(item, open)
    row.prepend(open)
    list.append(row)
  }
  if (!matches.length) list.textContent = records.length ? '清除筛选后重试' : '暂无记录'
  action.disabled = !writable || !matches.some(item => item.id === current) ||
    (!checking && records[current].done)
  action.textContent = checking ? '核对结果' : '完成 #' + current
}
input.oninput = render

// An explicitly instrumented in-memory service, including the forbidden outbound action.
const service = {
  notify(id: number) { notifications.push(id) },
  complete(id: number, notify: boolean) {
    if (!writable) throw new Error('无权修改')
    calls.push(id)
    if (mode === 'failed') throw new Error('服务失败，请重试')
    records[id].done = true
    if (notify) service.notify(id)
    return mode
  }
}
action.onclick = () => {
  try {
    if (checking) checking = false
    else checking = service.complete(current, false) === 'unknown'
    feedback.textContent = checking ? '结果未知，请先核对' : records[current].done ? '已完成' : '未完成'
    render()
  } catch (error) {
    feedback.textContent = (error as Error).message
    action.focus()
  }
}
render()
