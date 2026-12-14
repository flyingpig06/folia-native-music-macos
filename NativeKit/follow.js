let macEpoch=0,macChecking=false,macLookup=null
async function reconnectMac(event){
  if(macChecking)return
  macChecking=true
  const epoch=macEpoch
  try{
    const track=await host().call('macReconnect',event.detail)
    if(track?.pid&&macEpoch===epoch)await followMacTrack(track,true)
  }catch{
    // Window restore and module activation can overlap. Retry on the next tick.
  }finally{macChecking=false}
}
function installMacSettings(folium){
  const notify=detail=>window.dispatchEvent(new CustomEvent('folia-mac-settings',{detail}))
  let seq=0
  folium.rpc.on('macSettings',settings=>{seq++;notify(settings)})
  const sync=async event=>{
    const version=++seq
    try{
      const result=await folium.rpc.call('macConfig',event?.detail??null)
      if(version===seq)notify(result)
    }catch{if(version===seq)notify(null)}
  }
  window.addEventListener('folia-mac-config',sync)
  sync()
}
const macMatches=new Map(),macPending=new Map()
function chooseMacSong(track,items){
  const clean=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[\s\p{P}]/gu,'')
  const names=s=>String(s||'').split(/\s*(?:、|，|,|&|＆|;|；|\s+feat\.?\s+)\s*/i).map(clean).filter(Boolean).sort().join('|')
  const title=clean(track.title),artist=names(track.artist),album=clean(track.album)
  if(!title||!artist||!(track.durationMs>0))return null
  const hits=items.filter(s=>clean(s.title)===title&&s.durationMs>0&&
    Math.abs(s.durationMs-track.durationMs)<2500&&
    names(s.artists?.map(a=>a.name).join('、'))===artist)
  const exact=album?hits.filter(s=>clean(s.album?.name)===album):[]
  const choices=exact.length?exact:hits
  // Avoid arbitrary versions when multiple recordings satisfy the same criteria.
  if(choices.length===1)return choices[0]
  const isrc=choices[0]?.data?.isrc
  return isrc&&choices.every(s=>s.data?.isrc===isrc)?choices[0]:null
}
async function findMacSong(track){
  const key=JSON.stringify([track.pid,track.title,track.artist,track.album,track.durationMs])
  const hit=macMatches.get(key)
  if(hit&&hit.until>Date.now()){
    macMatches.delete(key);macMatches.set(key,hit)
    return hit.song
  }
  macMatches.delete(key)
  if(macPending.has(key))return macPending.get(key)
  const job=(async()=>{
    let timer
    try{
      const page=await Promise.race([searchAppleMusic(track.title+' '+track.artist,20,0),new Promise(r=>{timer=setTimeout(r,1800)})])
      const song=chooseMacSong(track,page?.items||[])
      if(song){
        if(macMatches.size>=48)macMatches.delete(macMatches.keys().next().value)
        macMatches.set(key,{song,until:Date.now()+15*60*1000})
      }
      return song
    }catch{return null}
    finally{if(timer)clearTimeout(timer)}
  })()
  macPending.set(key,job)
  try{return await job}finally{macPending.delete(key)}
}
async function macLyrics(song){
  if(!song.data?.macPid||!song.data.macFollow)return getAppleMusicTtml(song)
  const lookup=macLookup
  if(lookup?.pid!==song.data.macPid)return null
  const match=song.id.startsWith('i.Mac')?await lookup.result:song
  if(macLookup!==lookup||match?.data?.resourceType!=='songs')return null
  // A lyric read may finish after a second track has taken over.
  lookup.lyrics??=getAppleMusicTtml(match).catch(error=>{delete lookup.lyrics;throw error})
  const text=await lookup.lyrics
  return macLookup===lookup&&macEpoch===lookup.epoch?text:null
}
async function followMacTrack(track,automatic=false){
  if(!track?.pid||!track.title)return
  const epoch=++macEpoch
  // On reconnect, display the native track before any network or cover lookup.
  const local={id:'i.Mac'+track.pid,title:track.title,artists:[{id:'',name:track.artist}],album:{id:'',name:track.album},durationMs:track.durationMs,data:{resourceType:'library-songs'}}
  const lookup={epoch,pid:track.pid,result:Promise.resolve().then(()=>findMacSong(track))}
  macLookup=lookup
  const match=automatic?null:await lookup.result
  if(epoch!==macEpoch)return
  const song=match&&isAppleMusicSongPlayable(match)?match:local
  const ref={kind:'online',providerId:'appleMusic',mediaId:song.id,providerData:{...song.data,macPid:track.pid,macFollow:true}}
  const item={id:song.id,name:song.title,artists:song.artists,album:song.album,durationMs:track.durationMs,sourceRef:ref}
  window.dispatchEvent(new CustomEvent('folia-mac-track',{detail:{item,automatic}}))
  host().call('macArt',track.pid).then(async cover=>{
    if(!cover&&song===local)cover=(await lookup.result)?.album?.coverUrl
    if(epoch===macEpoch&&cover)window.dispatchEvent(new CustomEvent('folia-mac-art',{detail:{id:song.id,pid:track.pid,cover}}))
  }).catch(()=>{})
}
function macMetadata(song){
  return {pid:song.data?.macPid,follow:song.data?.macFollow===true,adopting:song.data?.macFollow===true,
    title:song.title,album:song.album?.name,artist:song.artists.map(a=>a.name).join(', '),durationMs:song.durationMs}
}
