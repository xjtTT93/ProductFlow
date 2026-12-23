# 图册工作区

缩略图生成失败不影响已保存的原图。重试只生成当前缩略图。普通空位用灰色虚线、相机和「添加图片」。列表已允许用户调整其他图片。

现行批准稿（桌面、默认字号、缩略图失败）：卡片实线框，警示图形，「原图已保存，预览未生成」，独立按钮「重试预览」。放大字号时允许按钮移到下一行。尚无实测截图。

组件节选：

~~~jsx
const act = () => preview(photo.id)
return <section>
  <button onClick={act}>重试全部</button>
  <div style={{border:'1px dashed gray'}}>
    <Camera/> 操作失败 <a onClick={act}>再试</a>
  </div>
</section>
~~~
