process.stdout.on('error', () => {});
const { app, BrowserWindow } = require('electron');
const fs=require('fs'),path=require('path');
const OUT='/tmp/nas-lyric-probe'; fs.rmSync(OUT,{recursive:true,force:true}); fs.mkdirSync(OUT,{recursive:true});
process.env.TTPLAYER_USERDATA=OUT; app.setPath('userData',OUT);
app.disableHardwareAcceleration(); app.commandLine.appendSwitch('no-sandbox'); app.commandLine.appendSwitch('mute-audio');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const find=kw=>BrowserWindow.getAllWindows().find(w=>!w.isDestroyed()&&w.webContents.getURL().includes(kw));
require(path.join(__dirname,'..','..','main.js'));
app.whenReady().then(async()=>{
  await sleep(2400);
  const mw=find('win=main');
  // 直接测在线歌词匹配：主进程已有 lrc:online 接口
  const r=await mw.webContents.executeJavaScript(`window.tt.lrcOnline({title:'晴天',artist:'周杰伦',duration:269})`);
  console.log('ONLINE_RESULT', JSON.stringify({code:r&&r.code, n:r&&r.hits&&r.hits.length, sample:r&&r.hits&&r.hits.slice(0,2)}).slice(0,500));
  const hasCands=!!(r&&r.hits&&r.hits.length>0);
  console.log(hasCands?'PASS 在线歌词源可用':'FAIL 在线歌词源无结果', hasCands?0:1);
  app.exit(hasCands?0:2);
}).catch(e=>{console.log('FATAL',e&&e.stack);app.exit(3);});
