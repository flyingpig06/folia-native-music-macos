const {Menu,MenuItem,dialog,app}=require('electron')
const {createRouter,music}=require('./router.cjs')
module.exports=function install(api,client){
  const pref=require('path').join(app.getPath('userData'),'folia-native-mode.json')
  const fs=require('fs')
  let mode='就绪',menu=null,closed=false
  const router=createRouter(client,music,s=>{mode=s;console.info('[MacMusic]',s);refresh()})
  try{router.setEnabled(JSON.parse(fs.readFileSync(pref,'utf8')).enabled!==false)}catch{}
  const error=e=>{console.warn('[MacMusic]',e.message.slice(-200));dialog.showMessageBox({type:'warning',message:'未能接管「音乐」',detail:e.message.includes('-1743')?'请在系统设置 → 隐私与安全性 → 自动化中允许 Folia 控制「音乐」。':e.message.slice(-240)})}
  function save(enabled){
    router.setEnabled(enabled)
    fs.writeFileSync(pref,JSON.stringify({enabled}))
    refresh()
  }
  async function follow(op,id){
    try{
      const song=await router.start({op,id,pid:router.current?.pid})
      save(true)
      api.rpc.send('macFollow',song)
    }catch(e){error(e)}
  }
  async function lists(){
    try{
      const ps=(await music({op:'lists'})).filter(p=>p.count>0)
      if(!ps.length)throw Error('「音乐」中没有可播放的歌单。')
      Menu.buildFromTemplate(ps.map(p=>({label:p.name+'  ·  '+p.count+' 首',click:()=>follow('playlist',p.id)}))).popup()
    }catch(e){error(e)}
  }
  function refresh(){
    if(closed)return
    const root=Menu.getApplicationMenu()||Menu.buildFromTemplate([{role:'appMenu'},{role:'editMenu'},{role:'windowMenu'}])
    if(!menu){
      menu=new MenuItem({label:'原生音乐',submenu:[]})
      root.append(menu)
    }
    const sub=menu.submenu
    if(!sub.items.length){
      const entries=[
        {label:'当前',enabled:false},
        {type:'separator'},
        {label:'播放原生歌单…',click:lists},
        {label:'跟随「音乐」当前播放',accelerator:'Cmd+Shift+M',click:()=>follow('status')},
        {label:'原生上一首',click:()=>follow('previous')},
        {label:'原生下一首',click:()=>follow('next')},
        {type:'separator'},
        {label:'点歌优先使用本机资料库',type:'radio',click:()=>save(true)},
        {label:'点歌仅使用网页播放',type:'radio',click:()=>save(false)},
        {type:'separator'},
        {label:'关于歌曲过渡…',click:()=>dialog.showMessageBox({message:'由 macOS「音乐」管理歌曲过渡',detail:'从「播放原生歌单」启动连续播放，或接管「音乐」已有队列。过渡样式沿用「音乐」的播放设置。单曲点播不保证过渡，找不到匹配时会使用网页。点歌选项在下次点播时生效。'})}
      ]
      entries.forEach(x=>sub.append(new MenuItem(x)))
    }
    sub.items[0].label='当前 · '+mode
    sub.items[4].enabled=sub.items[5].enabled=!!router.current?.follow
    sub.items[router.enabled?7:8].checked=true
    Menu.setApplicationMenu(root)
  }
  api.rpc.handle('macArt',pid=>router.current?.pid===pid?require('./artwork.cjs')(pid):null)
  api.rpc.handle('macSkip',op=>{if(router.current?.follow&&['next','previous'].includes(op))return follow(op)})
  refresh()
  console.info('[MacMusic] ready')
  api.rpc.handle('request',(op,p)=>router.request(String(op),p&&typeof p==='object'?p:{}))
  api.onPlayersOrphaned(()=>router.pause().catch(()=>{}))
  api.onBeforeUnload(()=>{closed=true;menu.visible=false})
}
