const {execFile}=require('node:child_process')
const {nativeImage}=require('electron')
const script=`on run argv
tell application "Music"
  if not running then return ""
  set t to current track
  if (persistent ID of t) is not (item 1 of argv) then return ""
  if (count artworks of t) is 0 then return ""
  set rawImage to raw data of artwork 1 of t
  if (persistent ID of current track) is not (item 1 of argv) then return ""
  return rawImage
end tell
end run`
const cache=new Map()
module.exports=function artwork(pid){
 if(!/^[0-9a-f]{16}$/i.test(pid))return null
 if(cache.has(pid))return cache.get(pid)
 return new Promise(resolve=>execFile('/usr/bin/osascript',['-e',script,pid],{maxBuffer:22*1024*1024,timeout:5500},(err,raw)=>{
   try{
     if(err)throw err
     const hex=raw.trim().match(/^«data ....([a-fA-F0-9]+)»$/)?.[1]
     if(!hex)return resolve(null)
     let img=nativeImage.createFromBuffer(Buffer.from(hex,'hex'))
     if(img.isEmpty())return resolve(null)
     if(img.getSize().width>720)img=img.resize({width:720,quality:'best'})
     const url='data:image/jpeg;base64,'+img.toJPEG(89).toString('base64')
     if(cache.size>=10)cache.delete(cache.keys().next().value)
     cache.set(pid,url)
     console.info('[MacMusic] local artwork',img.getSize().width,url.length)
     resolve(url)
   }catch(e){console.warn('[MacMusic] missing artwork',e.code);resolve(null)}
 }))
}
