const {execFile}=require('node:child_process')
const path=require('node:path')
const fs=require('node:fs')
function music(args){
  return new Promise((resolve,reject)=>execFile('/usr/bin/osascript',['-l','JavaScript',path.join(__dirname,'music.js'),JSON.stringify(args)],
    {timeout:args.op==='status'?2800:16000,maxBuffer:32*1024*1024},(err,data)=>{
      if(err)return reject(err)
      try{resolve(JSON.parse(data))}catch(e){reject(e)}
    }))
}
const key=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[\s\p{P}]/gu,'')
function match(rows,s){
  if(!key(s.title)||!key(s.artist))return null
  const hits=rows.filter(t=>key(t.title)===key(s.title)&&key(t.artist)===key(s.artist)&&
    (!s.durationMs||!t.durationMs||Math.abs(t.durationMs-s.durationMs)<2500))
  const exact=hits.filter(t=>key(t.album)===key(s.album))
  return exact.length===1?exact[0]:hits.length===1?hits[0]:null
}
const ok=(data={})=>({ok:true,data})
function createRouter(web,run=music,changed=()=>{}){
  let active=null,lib=[],expires=0,enabled=true,chain=Promise.resolve(),isWeb=false
  function serial(f){
    const job=chain.then(f)
    chain=job.catch(()=>{})
    return job
  }
  async function pauseNative(){
    if(active)await run({op:'pause',pid:active.pid})
  }
  async function silence(){
    if(isWeb){await web.request('pause');isWeb=false}
  }
  function bind(s,id,follow){
    active={...s,id,follow,missing:0}
    changed(follow?'跟随原生队列':'原生点播')
  }
  async function start(args){
    return serial(async()=>{
      await silence()
      const s=await run(args)
      if(!s.pid)throw Error('请先在「音乐」中播放歌曲，再接管播放。')
      enabled=true
      bind(s,'i.Mac'+s.pid,true);active.pending=Date.now()
      return s
    })
  }
  async function handle(op,p){
    if(op==='playSong'&&enabled&&p.mac&&typeof p.catalogId==='string'&&/^(\d{1,40}|i\.[a-zA-Z0-9]{1,100})$/.test(p.catalogId)){
      const seconds=Number.isFinite(p.startSec)?Math.max(0,p.startSec):0
      if(p.adoptCurrent&&active?.pending&&active.id===p.catalogId&&!active.follow){
        active.pending=0;return ok({native:true,nativePid:active.pid})
      }
      if(p.mac.follow&&/^[0-9A-F]{16}$/i.test(p.mac.pid)){
        const s=await run({op:'status'})
        if(s.pid===p.mac.pid){await silence();bind(s,p.catalogId,true);return ok({native:true})}
        if(p.mac.adopting&&active?.pending)return {ok:false,error:'stale-request'}
      }
      try{
        if(Date.now()>expires){lib=await run({op:'library'});expires=Date.now()+90000}
        const t=match(lib,p.mac) || (p.mac.follow && lib.find(x=>x.pid===p.mac.pid&&key(x.title)===key(p.mac.title)))
        if(t){
          await silence()
          const s=await run({op:'play',pid:t.pid,seconds})
          bind(s,p.catalogId,false)
          return ok({native:true,nativePid:t.pid})
        }
      }catch(e){console.warn('[MacMusic] cannot play',e.message.slice(-170));expires=0}
    }
    if(op==='playSong'||op==='playStation'){
      await pauseNative();active=null
      const {mac,...args}=p
      if(args.catalogId?.startsWith('i.Mac')&&mac?.pid)return {ok:false,error:'playback-failed'}
      changed('网页播放')
      isWeb=true
      return web.request(op,args)
    }
    if(!active){const {macNext,...args}=p;return web.request(op,args)}
    const a=active
    if(op==='playbackStatus'){
      const s=await run({op:'status'}).catch(()=>({state:'changing'}))
      if(s.pid&&s.pid!==a.pid){
        if(a.follow){
          bind(s,'i.Mac'+s.pid,true);active.pending=Date.now()
          return ok({...s,catalogId:active.id,macChange:s,isPlaying:s.state==='playing',state:2})
        }
        // A single-song request owns only that item. Finish the Folia entry.
        if(a.durationMs>0&&a.positionMs>=a.durationMs-18000){
          if(a.next?.pid===s.pid){
            bind(s,a.next.id,false);active.pending=Date.now()
            return ok({catalogId:a.next.id,isPlaying:s.state==='playing',state:2,durationMs:s.durationMs,positionMs:s.positionMs})
          }
          await run({op:'pause',pid:s.pid})
        }
        else {active=null;return ok({catalogId:a.id,isPlaying:false,state:3,durationMs:a.durationMs,positionMs:a.positionMs})}
        active=null
        return ok({catalogId:a.id,positionMs:a.durationMs,durationMs:a.durationMs,isPlaying:false,state:5})
      }
      if(s.pid)Object.assign(a,s,{missing:0})
      else if(++a.missing>4){
        if(!a.follow&&s.state==='stopped')return ok({catalogId:a.id,positionMs:a.durationMs,durationMs:a.durationMs,isPlaying:false,state:5})
        a.state='paused'
      }
      if(a.follow&&a.id==='i.Mac'+a.pid&&a.pending&&Date.now()-a.pending>6500&&s.pid){
        a.pending=Date.now()
        return ok({...s,macChange:s,catalogId:a.id,isPlaying:s.state==='playing',state:2})
      }
      return ok({catalogId:a.id,isPlaying:a.state==='playing',state:a.state==='playing'?2:3,
        durationMs:a.durationMs,positionMs:a.positionMs,macFollow:a.follow})
    }
    if(op==='prepareNext'&&!a.follow){
      const hit=p.macNext&&match(lib,p.macNext)
      a.next=hit&&p.nextIds?.length?{pid:hit.pid,id:p.nextIds[0]}:null
    }
    if(op==='prepareNext'||op==='setRepeatOne')return ok()
    if(['pause','resume','seek','setVolume'].includes(op)){
      if(op==='setVolume'&&!Number.isFinite(p.volume)||op==='seek'&&!Number.isFinite(p.seconds))return {ok:false,error:'invalid-request'}
      if(op==='pause'&&a.pending&&Date.now()-a.pending<3000)return ok()
      if(op==='setVolume'&&a.initialVolume===undefined){a.initialVolume=p.volume;return ok()}
      if(op==='setVolume'&&p.volume===a.initialVolume)return ok()
      if(op==='setVolume')a.initialVolume=p.volume
      const s=await run({op:op==='setVolume'?'volume':op,pid:a.pid,seconds:p.seconds,volume:p.volume})
      if(s.stale&&op==='resume'&&a.state==='paused'&&!a.follow)await run({op:'play',pid:a.pid,seconds:a.positionMs/1000})
      return ok()
    }
    return web.request(op,p)
  }
  return {
    request(op,p={}){
      if(!['playSong','playStation','pause','resume','seek','setVolume','setRepeatOne','prepareNext','playbackStatus'].includes(op))return web.request(op,p)
      return serial(()=>handle(op,p)).catch(e=>{console.warn('[MacMusic]',e.message.slice(-180));return {ok:false,error:'request-failed'}})
    },
    start, pause:()=>serial(pauseNative),setEnabled(v){enabled=v;expires=0},
    get current(){return active},get enabled(){return enabled}
  }
}
module.exports={music,match,createRouter}
