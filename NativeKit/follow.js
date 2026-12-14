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
async function findMacSong(track){
  const clean=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[\s\p{P}]/gu,'')
  const found=s=>clean(s.title)===clean(track.title)&&s.artists.some(a=>clean(a.name)===clean(track.artist))&&Math.abs(s.durationMs-track.durationMs)<2500
  try{
    const page=await Promise.race([searchAppleMusic(track.title+' '+track.artist,12,0),new Promise(r=>setTimeout(r,1800))])
    const candidates=page?.items?.filter(found)||[]
    return candidates.find(s=>clean(s.album?.name)===clean(track.album))||(candidates.length===1?candidates[0]:null)
  }catch{return null}
}
async function macLyrics(song){
  if(!song.data?.macPid||!song.id.startsWith('i.Mac'))return getAppleMusicTtml(song)
  const lookup=macLookup
  if(lookup?.pid!==song.data.macPid)return null
  const match=await lookup.result
  return macLookup===lookup&&match?.data?.resourceType==='songs'?getAppleMusicTtml(match):null
}
async function followMacTrack(track,automatic=false){
  if(!track?.pid||!track.title)return
  const epoch=++macEpoch
  // On reconnect, display the native track before any network or cover lookup.
  const local={id:'i.Mac'+track.pid,title:track.title,artists:[{id:'',name:track.artist}],album:{id:'',name:track.album},durationMs:track.durationMs,data:{resourceType:'library-songs'}}
  const lookup={pid:track.pid,result:Promise.resolve().then(()=>findMacSong(track))}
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
