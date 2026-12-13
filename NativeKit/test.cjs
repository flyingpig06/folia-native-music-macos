const {test}=require('node:test')
const assert=require('node:assert/strict')
const {createRouter,match}=require('./router.cjs')
const one={pid:'AAAAAAAAAAAAAAAA',title:'One',artist:'A',album:'X',durationMs:100000,positionMs:97000,state:'playing'}
const two={...one,pid:'BBBBBBBBBBBBBBBB',title:'Two',positionMs:3900}
function fixture(){
  let current=one
  const events=[]
  const native=async p=>{
    events.push(p.op)
    if(p.op==='library')return [one,two]
    if(p.op==='play')current=p.pid===two.pid?two:one
    return current
  }
  const web={request:async(op,p)=>{events.push('web:'+op);assert(!p.mac&&!p.macNext);return {ok:true}}}
  const r=createRouter(web,native)
  return {r,events,set:s=>current=s}
}
test('reject duplicate and wrong version',()=>{
 assert.equal(match([one,{...one,pid:two.pid}],one),null)
 assert.equal(match([one],{...one,durationMs:120000}),null)
})
test('follow natural overlap without interrupting or restarting Music',async()=>{
 const {r,events,set}=fixture()
 await r.start({op:'playlist'})
 const adopt=(s,id)=>r.request('playSong',{catalogId:id,mac:{...s,follow:true,adopting:true}})
 await adopt(one,'1')
 set({state:'changing'})
 assert.equal((await r.request('playbackStatus')).data.isPlaying,true)
 set(two)
 const data=(await r.request('playbackStatus')).data
 assert.equal(data.macChange.pid,two.pid)
 await adopt(two,'2')
 const state=(await r.request('playbackStatus')).data
 assert.equal(state.catalogId,'2')
 assert.equal(state.positionMs,3900)
 assert.deepEqual(events.filter(x=>x!=='status'),['playlist'])
})
test('native point play, controls and transition to web',async()=>{
 const {r,events}=fixture()
 assert.equal((await r.request('playSong',{catalogId:'1',mac:one})).data.nativePid,one.pid)
 for(const op of ['pause','resume','seek'])await r.request(op,{seconds:5})
 await r.request('playSong',{catalogId:'3',mac:{...one,title:'Unknown'}})
 assert.deepEqual(events,['library','play','pause','resume','seek','pause','web:playSong'])
})
test('hand over matching native next track without restarting',async()=>{
 const {r,events,set}=fixture()
 await r.request('playSong',{catalogId:'1',mac:one})
 await r.request('prepareNext',{macNext:two,nextIds:['2']})
 set(two)
 assert.equal((await r.request('playbackStatus')).data.catalogId,'2')
 await r.request('playSong',{catalogId:'2',mac:two,adoptCurrent:true})
 assert.deepEqual(events,['library','play','status'])
})
test('web mode preserves existing Apple Music requests',async()=>{
 const {r,events}=fixture()
 r.setEnabled(false)
 await r.request('playSong',{catalogId:'1',mac:one})
 await r.request('prepareNext',{macNext:two,nextIds:['2']})
 await r.request('lyrics',{songId:'1'})
 assert.deepEqual(events,['web:playSong','web:prepareNext','web:lyrics'])
})
