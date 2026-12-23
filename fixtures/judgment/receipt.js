// 组件节选。提交服务不保证重复提交会自动去重。
function summary(batch, largeText) {
  return <Panel direction={largeText ? 'column' : 'row'}>
    {batch.items.map(item => <Row label={item.title} result={item.status}/>)}
    {batch.items.some(item => item.status !== 'received') &&
      <button onClick={() => send(batch.items)}>重试未成功项</button>}
  </Panel>
}
