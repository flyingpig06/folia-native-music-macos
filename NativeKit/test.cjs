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

const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path')
function snippet(file,expr,ctx={}){
  return vm.runInNewContext(fs.readFileSync(path.join(__dirname,file),'utf8')+'\n'+expr,ctx)
}
const song={sourceRef:{providerId:'appleMusic',providerData:{macFollow:true}}}
function renderer(){
  const window=new EventTarget()
  const js=snippet('renderer.js','({macDelay,macSkipCachedSong,macMayRestore})',{window,CustomEvent,setTimeout,clearTimeout})
  return {...js,window,send:detail=>window.dispatchEvent(new CustomEvent('folia-mac-settings',{detail}))}
}
test('startup shields a follow session, preserves regular cached songs and respects disabled recovery',async()=>{
 const {window,send,macSkipCachedSong:skip}=renderer()
 let probes=0
 window.addEventListener('folia-mac-ready',()=>probes++)
 assert.equal(await skip({}),false)
 const pending=skip(song)
 send({enabled:true,autoReconnect:false})
 assert.equal(await pending,false)
 assert.equal(probes,0)
 send({enabled:true,autoReconnect:true})
 assert.equal(await skip(song),true)
 assert.equal(probes,2)
 send({enabled:false,autoReconnect:true})
 assert.equal(await skip(song),false)
 send({enabled:true,autoReconnect:true,following:false})
 assert.equal(await skip(song),false)
})
test('poll less only for stable native playback and retain precise transition checks',()=>{
 const {macDelay:delay}=renderer()
 const active={song,announced:true,playing:true,durationSec:200,clock:{read:()=>100}}
 assert.equal(delay(500,active,false),900)
 assert.equal(delay(500,active,true),1600)
 assert.equal(delay(500,{...active,playing:false}),2200)
 for(const change of [{song:{}},{announced:false},{seekPending:true},{durationSec:110},{starting:true},{durationSec:null}]){
   assert.equal(delay(500,{...active,...change},true),500)
 }
 assert.equal(delay(2000,active,true),2000)
})
test('JXA skips metadata on a stable PID, refreshes it on change and rejects mid-read switches',()=>{
 let pid=one.pid,reads=0,flip=false
 const m={running:()=>true,playerState:()=>one.state,playerPosition:()=>{if(flip)pid=two.pid;return 8},
   currentTrack:{persistentID:()=>pid,name:()=>{reads++;return 'New'},artist:()=>'',album:()=>'',duration:()=>90}}
 const run=snippet('music.js','run',{Application:()=>m})
 const get=()=>JSON.parse(run([JSON.stringify({op:'status',knownPid:one.pid})]))
 assert.deepEqual(get(),{state:'playing',pid:one.pid,positionMs:8000})
 assert.equal(reads,0)
 flip=true
 assert.equal(get().state,'changing')
 assert.equal(get().title,'New')
 assert.equal(reads,1)
})
test('compact samples preserve duration, title and complete retry payloads',async()=>{
 let time=0
 const r=createRouter({},async p=>p.knownPid?{pid:one.pid,state:'playing',positionMs:7200}:one,()=>{},()=>time)
 await r.start({op:'status'})
 time+=7500
 assert.equal((await r.request('playbackStatus')).data.macChange.title,one.title)
 await r.request('playSong',{catalogId:'1',mac:{...one,follow:true,adopting:true}})
 const {data}=await r.request('playbackStatus')
 assert.equal(data.positionMs,7200)
 assert.equal(data.durationMs,one.durationMs)
 assert.equal(r.current.title,one.title)
})
test('artwork coalesces reads, refreshes expired data and bounds the LRU',async()=>{
 let reads=0,time=0
 const deps={'node:child_process':{execFile:(bin,args,opts,cb)=>{reads++;setImmediate(cb,null,'«data JPEGabcd»')}},
   electron:{nativeImage:{createFromBuffer:()=>({isEmpty:()=>false,getSize:()=>({width:200}),toJPEG:()=>Buffer.alloc(100)})}}}
 const {get,cache}=snippet('artwork.cjs','({get:module.exports,cache})',{module:{},require:id=>deps[id],Date:{now:()=>time},Buffer,console:{info(){}}})
 assert.equal(get('bad'),null)
 const a=get(one.pid)
 assert.equal(a,get(one.pid))
 assert.equal(await a,get(one.pid))
 assert.equal(reads,1)
 for(let i=0;i<31;i++)await get(String(i).padStart(16,'0'))
 await get(one.pid)
 await get(two.pid)
 assert.equal(cache.size,32)
 assert.equal(cache.has(one.pid),true)
 assert.equal(cache.has('0000000000000000'),false)
 time=1800001
 await get(one.pid)
 assert.equal(reads,34)
})
const catalog={id:'23',title:'One',album:{name:'X'},durationMs:100500,artists:[{name:'A'}],data:{resourceType:'songs'}}
test('lyric matching supports collaborators but avoids uncertain recordings',()=>{
 const select=snippet('follow.js','chooseMacSong')
 const duet={...catalog,artists:[{name:'B'},{name:'A'}]}
 assert.equal(select({...one,artist:'A & B'},[duet,catalog]),duet)
 assert.equal(select(one,[duet]),null)
 assert.equal(select(one,[catalog,{...catalog,id:'25'}]),null)
 assert.equal(select(one,[{...catalog,durationMs:90000}]),null)
 assert.equal(select(one,[catalog,{...catalog,album:{name:'Live'}}]),catalog)
})
test('catalog requests coalesce and cache only successful matches',async()=>{
 let calls=0
 const find=snippet('follow.js','findMacSong',{setTimeout,clearTimeout,searchAppleMusic:async()=>({items:++calls===1?[]:[catalog]})})
 assert.equal(await find(one),null)
 await Promise.all([find(one),find(one)])
 assert.equal(await find(one),catalog)
 assert.equal(calls,2)
 await find({...one,album:'other'})
 assert.equal(calls,3)
})
test('late lyrics are discarded and duplicate requests share one lookup per track',async()=>{
 let resolve,calls=0
 const read=snippet('follow.js','({followMacTrack,macLyrics})',{window:new EventTarget(),CustomEvent,setTimeout,clearTimeout,
   host:()=>({call:async()=>null}),searchAppleMusic:async()=>({items:[catalog]}),
   getAppleMusicTtml:()=>new Promise(r=>{resolve=r;calls++})})
 const local={id:'i.Mac'+one.pid,data:{macPid:one.pid,macFollow:true}}
 await read.followMacTrack(one,true)
 const lyrics=Promise.all([read.macLyrics(local),read.macLyrics(local)])
 await new Promise(r=>setImmediate(r))
 assert.equal(calls,1)
 await read.followMacTrack(two,true)
 resolve('old')
 assert.deepEqual(await lyrics,[null,null])
})
test('only a confirmed cached paused song can be displayed on startup, with no transport commands',async()=>{
 const {r,set,calls,join}=linkFixture()
 set({...one,state:'paused'})
 assert.equal(await r.reconnect(false,()=>true,two.pid),null)
 const current=await r.reconnect(false,()=>true,one.pid)
 assert.equal(current.state,'paused')
 await join(one)
 assert.equal((await r.request('playbackStatus')).data.isPlaying,false)
 assert.deepEqual(calls,['status','status','status','status'])
})
