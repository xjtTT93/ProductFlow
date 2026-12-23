// 推荐区渲染片段；lookup 由带版本校验的服务提供
let retryIndex = null
async function replace(i) {
  retryIndex = null
  try { seats[i] = await lookup(i) }
  catch { retryIndex = i }
}
function remove(i) {
  excludedThisRound.add(seats[i])
  seats[i] = null
  return replace(i)
}
function render() {
  const retry = () => replace(retryIndex)
  const header = retryIndex === null ? null : <button onClick={retry}>重试查询</button>
  return <main>{header}{seats.map((s, i) => s ? <Card seat={s}/> :
    retryIndex !== i ? <span>暂时无人</span> :
    <article style={{border:'1px dashed gray'}}>
      <span>🍴</span><h3>查询出错</h3><p>可以再试</p>
      <a onClick={retry}>重试</a>
    </article>)}</main>
}
