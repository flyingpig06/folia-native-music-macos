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
test('late follow metadata cannot replay a stale song or open web playback',async()=>{
 const {r,events,set}=fixture()
 await r.start({op:'status'})
 const adopt=(s,id)=>r.request('playSong',{catalogId:id,mac:{...s,follow:true,adopting:true}})
 await adopt(one,'1')
 set(two)
 assert.equal((await adopt(one,'1')).error,'stale-request')
 assert.equal((await r.request('playbackStatus')).data.macChange.pid,two.pid)
 await adopt(two,'2')
 assert.equal((await adopt(one,'1')).error,'stale-request')
 await r.orphaned()
 assert.equal(r.current.pid,two.pid)
 assert.ok(events.every(op=>op==='status'))
})
test('follow remains intact when only future point-play preference changes',async()=>{
 const {r,events,set}=fixture()
 await r.start({op:'status'})
 r.setEnabled(false)
 set(two)
 await r.request('playbackStatus')
 const res=await r.request('playSong',{catalogId:'2',mac:{...two,follow:true,adopting:true}})
 assert.equal(res.data.native,true)
 assert.equal(r.enabled,false)
 assert.deepEqual(events,['status','status','status'])
})
test('another song takes over near the end of a point request without pause or auto-next',async()=>{
 const {r,events,set}=fixture()
 await r.request('playSong',{catalogId:'1',mac:one})
 set(two)
 const {data}=await r.request('playbackStatus')
 assert.equal(data.state,3)
 assert.equal(data.isPlaying,false)
 assert.equal(r.current,null)
 await r.orphaned()
 assert.deepEqual(events,['library','play','status'])
})
test('failed follow does not pause a running web song',async()=>{
 const {r,events,set}=fixture()
 r.setEnabled(false)
 await r.request('playSong',{catalogId:'1',mac:one})
 set({state:'stopped'})
 await assert.rejects(r.start({op:'status'}),/请先/)
 assert.deepEqual(events,['web:playSong','status'])
})
test('JXA diagnostics only read playback settings, repeat is explicit and bounded',()=>{
 const vm=require('node:vm')
 const source=require('node:fs').readFileSync(require('node:path').join(__dirname,'music.js'),'utf8')
 let running=false,repeat='one',pending,reads=0,writes=[],plays=[]
 const m={running:()=>running,playerState:()=>one.state,shuffleEnabled:()=>true,airplayEnabled:()=>false,
  get songRepeat(){return ()=>{if(pending&&++reads>=3){repeat=pending;pending=null}return repeat}},set songRepeat(v){writes.push(v);pending=v;reads=0},
  libraryPlaylists:[{tracks:{persistentID:()=>[one.pid],0:{persistentID:()=>one.pid}}}],
  play:(t,options)=>plays.push(options?.once),currentTrack:{persistentID:()=>one.pid,name:()=>one.title,
    artist:()=>one.artist,album:()=>one.album,duration:()=>100},playerPosition:()=>1}
 const run=vm.runInNewContext(source+'\nrun',{Application:()=>m,delay:()=>{}})
 const send=p=>JSON.parse(run([JSON.stringify(p)]))
 assert.deepEqual(send({op:'diagnose'}),{state:'closed'})
 running=true
 assert.deepEqual(send({op:'diagnose'}),{state:'playing',shuffle:true,airplay:false,repeat:'one'})
 assert.throws(()=>send({op:'repeat',mode:'invalid'}))
 assert.deepEqual(writes,[])
 for(const mode of ['all','off']) assert.equal(send({op:'repeat',mode}).repeat,mode)
 assert.deepEqual(writes,['all','off'])
 send({op:'play',pid:one.pid})
 assert.deepEqual(plays,[true])
})
function linkFixture(){
 let current=one,now=10000
 const calls=[],modes=[]
 const r=createRouter({request:async op=>{calls.push('web:'+op);return {ok:true}}},async p=>{
   calls.push(p.op)
   if(current instanceof Error)throw current
   return current
 },s=>modes.push(s),()=>now)
 const join=s=>r.request('playSong',{catalogId:'i.Mac'+s.pid,mac:{...s,follow:true,adopting:true}})
 return {r,calls,modes,join,set:s=>current=s,advance:ms=>now+=ms}
}
test('reconnect reads the current position and healthy polling suppresses duplicate probes',async()=>{
 const {r,calls,modes,join,advance}=linkFixture()
 const probe=()=>r.reconnect(true,()=>true)
 assert.equal((await probe()).positionMs,97000)
 assert.equal(modes.at(-1),'正在同步「音乐」')
 assert.equal(await probe(),null)
 assert.equal((await join(one)).ok,true)
 assert.equal(modes.at(-1),'跟随原生队列')
 const {data}=await r.request('playbackStatus')
 assert.equal(data.positionMs,97000)
 advance(5500)
 assert.equal(await probe(),null)
 assert.deepEqual(calls,['status','status','status'])
 advance(600)
 assert.equal((await probe()).pid,one.pid)
 assert.equal(calls.length,4)
})
test('late adoption error permits recovery on the next check and never plays the prior track',async()=>{
 const {r,calls,set,join}=linkFixture()
 await r.reconnect(false,()=>true)
 set(two)
 assert.equal((await join(one)).error,'stale-request')
 assert.equal((await r.reconnect(false,()=>true)).pid,two.pid)
 assert.equal((await join(two)).ok,true)
 assert.ok(calls.every(x=>x==='status'))
})
test('missing Music, paused Music, blocked preferences and web playback never trigger transport',async()=>{
 const {r,calls,set}=linkFixture()
 const probe=()=>r.reconnect(false,()=>true)
 assert.equal(await r.reconnect(false,()=>false),null)
 r.setEnabled(false)
 assert.equal(await probe(),null)
 assert.deepEqual(calls,[])
 r.setEnabled(true)
 for(const s of [{state:'closed'},{state:'changing'},{state:'stopped'},{...one,state:'paused'}]){
  set(s);assert.equal(await probe(),null)
 }
 assert.equal(r.current,null)
 await r.request('playStation',{stationId:'radio'})
 set(two)
 assert.equal(await probe(),null)
 assert.deepEqual(calls,['status','status','status','status','web:playStation'])
})
test('temporary status errors recover the same session without restarting the song',async()=>{
 const {r,calls,set,join,modes}=linkFixture()
 await r.start({op:'status'})
 await join(one)
 set(Error('timed out'))
 for(let i=0;i<5;i++)await r.request('playbackStatus')
 assert.equal(modes.at(-1),'等待「音乐」恢复')
 set({...one,positionMs:99000})
 const {data}=await r.request('playbackStatus')
 assert.equal(data.isPlaying,true)
 assert.equal(data.positionMs,99000)
 assert.equal(modes.at(-1),'跟随原生队列')
 assert.ok(calls.every(x=>x==='status'))
})
test('first reconnect hands off without waiting for catalog or artwork and drops late covers',async()=>{
 const vm=require('node:vm')
 const code=require('node:fs').readFileSync(require('node:path').join(__dirname,'follow.js'),'utf8')
 const events=[],resolvers=[]
 const ctx={window:{dispatchEvent:e=>events.push(e)},CustomEvent:class{constructor(type,{detail}){this.type=type;this.detail=detail}},
   setTimeout:()=>{},searchAppleMusic:()=>new Promise(()=>{}),
   host:()=>({call:op=>op==='macArt'?new Promise(resolve=>resolvers.push(resolve)):Promise.resolve(one)})}
 const follow=vm.runInNewContext(code+'\nfollowMacTrack',ctx)
 const work=follow(one,true)
 assert.equal(events[0].detail.item.name,one.title)
 assert.equal(events[0].detail.automatic,true)
 await work
 await follow(two,true)
 resolvers[0]('first')
 resolvers[1]('second')
 await new Promise(r=>setImmediate(r))
 assert.deepEqual(events.map(e=>e.type),['folia-mac-track','folia-mac-track','folia-mac-art'])
 assert.equal(events.at(-1).detail.cover,'second')
})
test('disabling automatic recovery while a status read is in flight discards the result',async()=>{
 let resolve,enabled=true
 const r=createRouter({},()=>new Promise(r=>{resolve=r}))
 const request=r.reconnect(false,()=>enabled)
 await Promise.resolve()
 enabled=false
 resolve(one)
 assert.equal(await request,null)
 assert.equal(r.current,null)
})
test('connection errors release the serial queue and a later probe succeeds',async()=>{
 const {r,set,calls}=linkFixture()
 set(Error('timeout'))
 await assert.rejects(r.reconnect(false,()=>true),/timeout/)
 set(two)
 assert.equal((await r.reconnect(false,()=>true)).pid,two.pid)
 assert.deepEqual(calls,['status','status'])
})
test('a point request keeps ownership and never becomes automatic follow',async()=>{
 const {r,events}=fixture()
 await r.request('playSong',{catalogId:'1',mac:one})
 assert.equal(await r.reconnect(false,()=>true),null)
 assert.equal(r.current.follow,false)
 assert.deepEqual(events,['library','play'])
})
