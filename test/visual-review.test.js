import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chrome } from '../fixtures/browser.mjs'
import { directionPlan } from '../kit/checks/visual.mjs'
import { propagationProbe } from '../kit/adapters/pencil.mjs'

test('R16–17 同任务比较结构，选择不授权，局部否决保留有效方向', () => {
  const target={task:'call',sample:'Mira',scope:'queue',version:'1',existing:'A'}
  const a={...target,id:'A',layout:'list',primary:'due',tradeoff:'易扫读，易误触'}
  const b={...a,id:'B',layout:'detail',primary:'outcome',tradeoff:'核对明确，需切换'}
  assert.equal(directionPlan(target,[a,{...a,id:'B',color:'red'}],[]).comparable,false)
  const plan = decisions=>directionPlan(target,[a,b],decisions)
  assert.equal(plan([]).next,'提交方向取舍')
  const d={...target,id:'D',type:'direction',actor:'human',source:'fixture',option:'B',result:'approved'}
  assert.equal(plan([d]).promote,false)
  assert.equal(plan([d]).selected,'B')
  const reject={...d,id:'R',supersedes:'D',result:'rejected'}
  assert.equal(plan([d,reject]).selected,undefined)
  const again = {...d,id:'D2',supersedes:'R'}
  const renewed = {...again,id:'D3',supersedes:'D2',expiresAt:'2999-01-01T00:00:00Z'}
  assert.equal(plan([renewed,again,reject,d]).selected,'B')
  assert.equal(plan([renewed,again,reject,d,{...reject,id:'R2'}]).selected,undefined)
  assert.equal(plan([d,{...again,supersedes:'D',expiresAt:'invalid'}]).selected,undefined)
  assert.equal(plan([reject,{...again,option:'A'}]).rejected.includes('B'),true)
  for (const expiresAt of ['2000-01-01T00:00:00Z','invalid']) {
    assert.equal(plan([{...d,expiresAt}]).selected,undefined)
    assert.equal(plan([{...d,type:'baseline',option:'A',expiresAt}]).selected,undefined)
    assert.deepEqual(plan([d,reject,{...again,expiresAt}]).rejected,['B'])
  }
  for (const change of [{scope:'elsewhere'},{version:'2'},{actor:'agent'},{source:''},{supersedes:'other'}]) {
    assert.deepEqual(plan([d,reject,{...again,...change}]).rejected,['B'])
  }
  for (const result of ['rejected','revoked']) {
    const restored = plan([again,{...reject,result},d])
    assert.equal(restored.selected,'B')
    assert.equal(restored.promote,false)
  }
  assert.equal(plan([reject,{...d,id:'B0',type:'baseline',option:'A'}]).next,'复用并核对局部差异')
})

test('R18 合成候选传播探针拒绝越界和非独占写入',()=>{
  const ref={uri:'fixture',object:'A'}
  const grant={uri:'fixture',writer:'only',exclusiveWriter:'only',zone:'candidate',synthetic:true,
    action:'probe-and-restore',objects:['A','B'],name:'accent',before:'#095C50',temporary:'#973A28'}
  assert.match(propagationProbe(ref,grant).input,/finally/)
  for(const change of [{zone:'official'},{writer:'other'},{objects:['A']},{uri:'other'},{synthetic:false}]){
    assert.throws(()=>propagationProbe(ref,{...grant,...change}))
  }
})

test('R20 真实键盘切换短队列、长队列、详情，定位并复测跳动和警示', {skip:!chrome,timeout:30000}, async t=>{
  const dir=fs.mkdtempSync(fileURLToPath(new URL('../.pf-browser-',import.meta.url)))
  const child=spawn(chrome,['--headless','--disable-background-networking','--disable-sync','--no-first-run',
    '--host-resolver-rules=MAP * ~NOTFOUND','--user-data-dir='+dir,'--remote-debugging-pipe','about:blank'],
  {stdio:['ignore','ignore','ignore','pipe','pipe']})
  const closed=once(child,'close')
  t.after(async()=>{child.kill();await closed;fs.rmSync(dir,{recursive:true,force:true})})
  let serial=0,sessionId,buffer=''
  const pending=new Map()
  child.stdio[4].setEncoding('utf8').on('data',chunk=>{
    const parts=(buffer+chunk).split('\0')
    buffer=parts.pop()
    for(const raw of parts){
      const message=JSON.parse(raw)
      pending.get(message.id)?.(message)
      pending.delete(message.id)
    }
  })
  const send=(method,params={})=>new Promise((resolve,reject)=>{
    const id=++serial
    pending.set(id,m=>m.error?reject(Error(m.error.message)):resolve(m.result))
    child.stdio[3].write(JSON.stringify({method,params,id,sessionId})+'\0')
  })
  const {targetId}=await send('Target.createTarget',{url:'about:blank'})
  sessionId=(await send('Target.attachToTarget',{targetId,flatten:true})).sessionId
  const js=async expression=>{
    const out=await send('Runtime.evaluate',{expression,returnByValue:true})
    assert.ok(!out.exceptionDetails,out.exceptionDetails?.exception?.description)
    return out.result.value
  }
  const key=async(key,windowsVirtualKeyCode)=>{
    for(const type of ['keyDown','keyUp']) await send('Input.dispatchKeyEvent',{key,type,windowsVirtualKeyCode,
      text:type==='keyDown' && key==='Enter'?'\r':''})
  }
  for(const [width,height] of [[340,260],[640,400]]){
    await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false})
    const url=new URL('../fixtures/review.html',import.meta.url)
    url.search='?width='+width
    await send('Page.navigate',{url:url.href})
    for(let n=0;n<100 && !await js('location.search==="?width='+width+'" && typeof queue==="function"');n++)
      await new Promise(resolve=>setTimeout(resolve,25))
    for(const before of [true,false]){
      await js('location.hash="'+(before?'before':'after')+'";queue();main.children[0].focus()')
      assert.deepEqual(await js('[innerWidth,innerHeight,main.children.length,main.children[0].offsetTop]'),[width,height,2,66])
      await key('Enter',13)
      const check=await js('[document.querySelector("header").offsetTop,document.querySelector("p").offsetHeight>0,document.activeElement.id]')
      assert.deepEqual(check,[before?12:0,!before,'confirm'])
      t.diagnostic(JSON.stringify({width,height,before,check}))
      await key('Escape',27)
      assert.equal(await js('document.activeElement===main.children[0]'),true)
      await js('queue(true);main.children[0].focus()')
      await key('Tab',9)
      assert.equal(await js('document.activeElement===main.children[1]'),true)
      await js('main.lastElementChild.focus()')
      assert.equal(await js('main.scrollTop>0 && scrollY===0'),true)
      await key('Enter',13)
      assert.equal(await js('document.activeElement.getBoundingClientRect().bottom<=innerHeight'),true)
      await key('Escape',27)
      assert.equal(await js('document.activeElement===main.lastElementChild'),true)
    }
  }
})
