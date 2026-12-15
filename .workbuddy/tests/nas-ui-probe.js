process.stdout.on('error', () => {});
const { app, BrowserWindow } = require('electron');
const fs=require('fs'), path=require('path');
const OUT='/tmp/nas-ui-probe'; fs.rmSync(OUT,{recursive:true,force:true}); fs.mkdirSync(OUT,{recursive:true});
process.env.TTPLAYER_USERDATA=OUT; app.setPath('userData',OUT);
app.disableHardwareAcceleration(); app.commandLine.appendSwitch('no-sandbox'); app.commandLine.appendSwitch('mute-audio');
const HOST=process.env.NAS_HOST||'10.0.0.200', SHARE=process.env.NAS_SHARE||'音乐', USER=process.env.NAS_USER||'', PASS=process.env.NAS_PASS||'';
let pass=0,fail=0;
const ok=(n,c,x)=>{if(c){pass++;console.log('PASS',n);}else{fail++;console.log('FAIL',n,x!==undefined?JSON.stringify(x).slice(0,180):'');}};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const find=kw=>BrowserWindow.getAllWindows().find(w=>!w.isDestroyed()&&w.webContents.getURL().includes(kw));
require(path.join(__dirname,'..','..','main.js'));
app.whenReady().then(async()=>{
  await sleep(2400);
  const mw=find('win=main');
  // 打开 NAS 对话框
  await mw.webContents.executeJavaScript(`window.tt.dialogOpen('nas')`);
  await sleep(1200);
  const dw=find('kind=nas');
  ok('NAS 对话框打开', !!dw);
  if(!dw){console.log('RESULT',pass,fail);app.exit(2);return;}
  // 截图空表单
  fs.writeFileSync('/tmp/nas-dialog-empty.png',(await dw.webContents.capturePage()).toPNG());
  // 填表并连接
  await dw.webContents.executeJavaScript(`(() => {
    const set=(id,v)=>{const e=document.getElementById(id);const s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;s.call(e,v);e.dispatchEvent(new Event('input',{bubbles:true}));};
    set('nas-host',${JSON.stringify(HOST)}); set('nas-share',${JSON.stringify(SHARE)});
    set('nas-user',${JSON.stringify(USER)}); set('nas-pass',${JSON.stringify(PASS)});
    return true;
  })()`);
  await sleep(300);
  await dw.webContents.executeJavaScript(`document.getElementById('nas-connect').click()`);
  // 等待扫描完成（907 首）
  await sleep(4500);
  let msg='';
  const dw2=find('kind=nas');
  if(dw2 && !dw2.webContents.isDestroyed()){
    msg=await dw2.webContents.executeJavaScript(`document.getElementById('nas-msg').textContent`).catch(()=> '');
    fs.writeFileSync('/tmp/nas-dialog-connected.png',(await dw2.webContents.capturePage()).toPNG());
  }
  await sleep(4000);
  console.log('NAS_MSG',msg);
  // 对话框连接成功后会自动关闭，读不到消息是正常的；以主窗列表有歌为准
  ok('连接流程完成（对话框已关闭或提示已读取）', msg === '' || /已读取|正在加入/.test(msg), msg);
  // 主窗列表里应有 NAS 歌曲
  const list=await mw.webContents.executeJavaScript(`(() => {
    const items=[...document.querySelectorAll('#playlist .pl-item .pl-name')].map(x=>x.textContent.trim());
    return {count:items.length, sample:items.slice(0,3)};
  })()`);
  console.log('MAIN_LIST',JSON.stringify(list));
  ok('歌曲已加入主窗列表', list.count>10, list);
  ok('歌曲名解析正常', list.sample.some(s=>s&&s.length>2), list.sample);
  fs.writeFileSync('/tmp/nas-main-list.png',(await mw.webContents.capturePage()).toPNG());
  // 播放列表窗也截图
  await mw.webContents.executeJavaScript(`window.tt.panel('playlist',true)`);
  await sleep(1000);
  const pw=find('win=playlist');
  if(pw) fs.writeFileSync('/tmp/nas-playlist-panel.png',(await pw.webContents.capturePage()).toPNG());
  console.log('RESULT',pass,fail);
  app.exit(fail?2:0);
}).catch(e=>{console.log('FATAL',e&&e.stack);app.exit(3);});
