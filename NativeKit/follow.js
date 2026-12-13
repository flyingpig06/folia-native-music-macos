let macEpoch=0
async function followMacTrack(track) {
  const epoch=++macEpoch
  if(!track?.pid||!track.title)return
  const clean=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[\s\p{P}]/gu,'')
  const found=s=>clean(s.title)===clean(track.title)&&s.artists.some(a=>clean(a.name)===clean(track.artist))&&Math.abs(s.durationMs-track.durationMs)<2500
  const art=host().call('macArt',track.pid).catch(()=>null)
  let song
  // Keep playback running when the catalog or network is unavailable.
  try{
    const page=await Promise.race([searchAppleMusic(track.title+' '+track.artist,12,0),new Promise(r=>setTimeout(r,1800))])
    const candidates=page?.items?.filter(found)||[]
    song=candidates.find(s=>clean(s.album?.name)===clean(track.album))||(candidates.length===1?candidates[0]:null)
  }catch{}
  const cover=await Promise.race([art,new Promise(r=>setTimeout(r,3500))])
  if(epoch!==macEpoch)return
  if(!song)song={id:'i.Mac'+track.pid,title:track.title,artists:[{id:'',name:track.artist}],album:{id:'',name:track.album},durationMs:track.durationMs,data:{resourceType:'library-songs'}}
  if(cover)song={...song,album:{...song.album,coverUrl:cover}}
  const ref={kind:'online',providerId:'appleMusic',mediaId:song.id,providerData:{...song.data,macPid:track.pid,macFollow:true}}
  const item={id:song.id,name:song.title,artists:song.artists,album:song.album,durationMs:track.durationMs,sourceRef:ref}
  console.info('[MacMusic] adopting',!!song.album?.coverUrl)
  window.dispatchEvent(new CustomEvent('folia-mac-track',{detail:item}))
}
function macMetadata(song){
  return {pid:song.data?.macPid,follow:song.data?.macFollow===true,adopting:song.data?.macFollow===true,
    title:song.title,album:song.album?.name,artist:song.artists.map(a=>a.name).join(', '),durationMs:song.durationMs}
}
