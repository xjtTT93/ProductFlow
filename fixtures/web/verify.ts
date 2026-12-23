function verify(condition: boolean, message: string) {
  if (!condition) throw new Error(message)
}

try {
  verify(window.innerWidth <= 360 && window.innerHeight <= 300, '视口不正确')
  verify(list.children.length === 48 && action.disabled, '只读权限或列表回归')
  action.click()
  verify(calls.length === 0, '只读越权')
  let denied = false
  try { service.complete(47, false) } catch { denied = true }
  verify(denied && calls.length === 0, '服务权限回归')
  writable = true
  render()
  input.value = '不存在'
  input.dispatchEvent(new Event('input'))
  verify(list.textContent === '清除筛选后重试' && action.disabled, '筛选无结果')
  input.value = ''
  input.dispatchEvent(new Event('input'))
  verify(list.scrollHeight > list.clientHeight && list.scrollWidth === list.clientWidth, '滚动或长文本溢出')
  list.scrollTop = list.scrollHeight
  const rect = action.getBoundingClientRect()
  verify(list.scrollTop > 0 && rect.bottom <= window.innerHeight && rect.top >= list.getBoundingClientRect().bottom,
    '滚动后主操作不可达')
  verify(document.elementFromPoint(rect.left + 3, rect.top + 3) === action, '操作被遮挡')
  verify(getComputedStyle(action).backgroundColor === 'rgb(21, 96, 73)', '主题变量未绑定')
  mode = 'failed'
  action.click()
  verify(action.tabIndex === 0 && document.activeElement === action && feedback.textContent?.includes('重试') &&
    !records[current].done, '失败后焦点或恢复错误')
  mode = 'unknown'
  action.click()
  verify(feedback.textContent?.includes('未知') && action.textContent === '核对结果', '未知结果被当作失败')
  action.click()
  action.click()
  verify(calls.join(',') === '47,47' && action.disabled && records[current].done &&
    records.filter(r => r.done).length === 1, '重复提交或影响错误对象')
  verify(!notifications.length, '触发禁止的通知')
  input.value = '记录 '
  input.dispatchEvent(new Event('input'))
  list.scrollTop = list.scrollHeight
  const origin = list.scrollTop
  const opener = list.lastElementChild!.querySelector('button')!
  opener.click()
  const back = list.querySelector('button')!
  verify(document.activeElement === back && list.textContent?.includes('详情 #46'), '详情对象或焦点错误')
  back.click()
  verify(input.value === '记录 ' && list.children.length === 47 && list.scrollTop === origin &&
    document.activeElement === opener && opener.parentElement?.textContent?.includes('#46'), '返回筛选、列表位置或焦点丢失')
  records.length = 0
  render()
  verify(list.textContent === '暂无记录', '空库语义错误')
  parent.document.querySelector('output')!.textContent =
    JSON.stringify({ width: innerWidth, height: innerHeight, calls, notifications, result: 'passed' })
} catch (error) {
  parent.document.querySelector('output')!.textContent = String(error)
}
