/* 封面老唱片 + 皮肤面板可拉伸 回归测试
   跑法：env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron .workbuddy/tests/cover-resize-test.js */
process.stdout.on('error', () => {});
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const OUT = '/tmp/tt-cover-test';
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
process.env.TTPLAYER_USERDATA = OUT;
app.setPath('userData', OUT);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('mute-audio');
require(path.join(__dirname, '..', '..', 'main.js'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const find = (kw) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().includes(kw));

let pass = 0, fail = 0;
const ok = (cond, msg) => {
  if (cond) { pass += 1; console.log('  ✓', msg); } else { fail += 1; console.log('  ✗', msg); }
};

// 造一个"歌名 - 歌手"的音频，封面接口按这个名字去查
const SRC = '/tmp/tt-audio/beat120.wav';
const TRACK = '/tmp/tt-audio/稻香 - 周杰伦.wav';
if (fs.existsSync(SRC) && !fs.existsSync(TRACK)) fs.copyFileSync(SRC, TRACK);

app.whenReady().then(async () => {
  let main = null;
  for (let i = 0; i < 50; i++) { main = find('win=main'); if (main) break; await sleep(300); }
  if (!main) { console.log('main window not found'); app.exit(2); return; }
  await sleep(1200);
  const js = (c) => main.webContents.executeJavaScript(c).catch((e) => ({ __err: e.message }));

  console.log('\n[1] 封面抓取');
  ok(fs.existsSync(TRACK), `测试曲目 ${path.basename(TRACK)}`);
  await js(`window.TTActions.addFiles([${JSON.stringify(TRACK)}]); 1`);
  await sleep(1000);
  await js('(() => { const a = document.getElementById("audio"); a.play(); return 1; })()');
  let cov = null;
  for (let i = 0; i < 40; i++) {
    cov = await js('window.__TTCOVER__()');
    if (cov && cov.len > 1000) break;
    await sleep(700);
  }
  console.log('  cover:', JSON.stringify(cov));
  ok(cov && /稻香/.test(cov.key || '') && /周杰伦/.test(cov.key || ''), `封面请求键带上歌名与歌手（${cov && cov.key}）`);
  ok(cov && cov.len > 1000, `抓到封面（data URL ${cov && cov.len} 字节）`);
  ok(cov && /^data:image\//.test(cov.head || ''), `返回的是图片 data URL（${cov && cov.head}…）`);

  console.log('\n[2] 歌词窗老唱片');
  await js('window.tt.panel("lyric", true); 1');
  await sleep(1800);
  const lyr = find('win=lyric');
  ok(!!lyr, '歌词窗已打开');
  const ljs = (c) => lyr.webContents.executeJavaScript(c).catch((e) => ({ __err: e.message }));
  let disc = null;
  for (let i = 0; i < 15; i++) {
    disc = await ljs('window.__TTDISC__()');
    if (disc && disc.has) break;
    await sleep(400);
  }
  console.log('  disc:', JSON.stringify(disc));
  ok(disc && disc.has, '唱片节点已插入歌词视图');
  ok(disc && disc.cover === 1, '中心封面已贴上（background-image）');
  ok(disc && disc.paused === false, '播放中：外盘在转（未暂停）');

  // 封面是 data URL，直接看它有没有被画进元素
  const bgi = await ljs('(() => { const c = document.querySelector(".lrc-disc-cover"); return c ? getComputedStyle(c).backgroundImage.slice(0, 30) : ""; })()');
  ok(/^url\("data:image/.test(bgi), `封面背景真的是图片（${bgi}…）`);

  // 暂停 → 唱片停转
  await js('window.TTActions.pause(); 1');
  await sleep(700);
  disc = await ljs('window.__TTDISC__()');
  ok(disc && disc.paused === true, '暂停后唱片停转（animation-play-state: paused）');
  await js('window.TTActions.play(); 1');
  await sleep(700);
  disc = await ljs('window.__TTDISC__()');
  ok(disc && disc.paused === false, '继续播放后唱片恢复转动');

  console.log('\n[3] 右键开关 / 持久化');
  await js('window.TTActions.setShowCover(false); 1');
  await sleep(600);
  disc = await ljs('window.__TTDISC__()');
  ok(disc && disc.has === false, '关闭后唱片移除');
  await js('window.TTActions.setShowCover(true); 1');
  await sleep(600);
  disc = await ljs('window.__TTDISC__()');
  ok(disc && disc.has === true, '重新打开后唱片回来');
  const saved = JSON.parse(fs.readFileSync(path.join(OUT, 'player-state.json'), 'utf8'));
  ok(saved.showCover === true, `showCover 已落盘（${saved.showCover}）`);

  console.log('\n[4] 皮肤模式下列表 / 歌词窗可拉伸');
  const skins = await js('window.tt.skinList()');
  const pick = (skins || []).find((s) => /F1/i.test(s.name || s.id || ''));
  ok(!!pick, `找到测试皮肤 ${pick && (pick.name || pick.id)}`);
  if (pick) {
    await js(`window.tt.dialogOpen('skin', ${JSON.stringify(pick.id)}); 1`);
    await sleep(1400);
    const dlg = find('win=dialog');
    if (dlg) await dlg.webContents.executeJavaScript(`window.tt.dialogPick(${JSON.stringify(pick.id)}); 1`).catch(() => {});
    await sleep(2600);

    const pl = find('win=playlist');
    ok(!!pl, '列表窗仍在');
    const pjs = (c) => pl.webContents.executeJavaScript(c).catch((e) => ({ __err: e.message }));
    const before = await pjs('window.__TTSKN__()');
    console.log('  before:', JSON.stringify(before));
    ok(before && before.on === true, '列表窗已进入皮肤模式');
    ok(pl.isResizable() === true, '皮肤模式下列表窗 resizable = true（原来被钉死）');

    // 模拟用户从右下角拖大（原生 resize 和这里 setContentSize 走同一条路）
    const [w0, h0] = pl.getContentSize();
    pl.setContentSize(w0 + 90, h0 + 70);
    await sleep(900);
    const after = await pjs('window.__TTSKN__()');
    console.log('  after :', JSON.stringify(after));
    ok(after && after.win.w === w0 + 90, `窗口宽度真的变了（${after && after.win.w}）`);
    ok(after && after.canvas && after.canvas.w === w0 + 90, `画布跟着重排（${after && after.canvas && after.canvas.w}）`);
    ok(after && after.slot && after.slot.h === (before.slot.h + 70), `列表内容槽长高 ${before.slot.h} → ${after && after.slot.h}（多露几行歌）`);
    ok(after && after.slot && after.slot.w === (before.slot.w + 90), `列表内容槽同步变宽 ${before.slot.w} → ${after && after.slot.w}`);

    // 皮肤层的抓手：resizeBy 走的是皮肤底图算出来的上下限（不能用默认皮肤的 240x200）
    const [gw, gh] = pl.getContentSize();
    await pjs('window.tt.resizeBy(50, 40); window.tt.resizeEnd(); 1');
    await sleep(800);
    const gst = await pjs('window.__TTSKN__()');
    ok(gst && gst.win.w === gw + 50 && gst.win.h === gh + 40,
      `皮肤抓手可拉（${gw}x${gh} → ${gst && gst.win.w}x${gst && gst.win.h}）`);
    const gripCount = await pjs('document.querySelectorAll("#skn-panel .skn-grip").length');
    ok(gripCount === 3, `皮肤层挂了 ${gripCount} 个抓手（右下 / 右 / 下）`);

    // 歌词窗同样可拉，唱片跟着放大
    const lyr2 = find('win=lyric');
    const lj2 = (c) => lyr2.webContents.executeJavaScript(c).catch((e) => ({ __err: e.message }));
    const d0 = await lj2('window.__TTDISC__()');
    const [lw, lh] = lyr2.getContentSize();
    lyr2.setContentSize(lw + 60, lh + 60);
    await sleep(900);
    const d1 = await lj2('window.__TTDISC__()');
    const skn1 = await lj2('window.__TTSKN__()');
    console.log('  lyric disc:', JSON.stringify(d0), '→', JSON.stringify(d1));
    ok(skn1 && skn1.win.h === lh + 60, `歌词窗高度变了（${skn1 && skn1.win.h}）`);
    ok(d1 && d1.size >= d0.size, `唱片直径随窗口变大 ${d0.size} → ${d1.size}`);
    ok(d1 && d1.has, '换肤后唱片仍在（皮肤歌词槽里）');

    // 每个皮肤都能拉伸，不只 F1
    const others = (skins || []).filter((s) => s.id !== pick.id && s.id !== '__classic__').slice(0, 2);
    for (const sk of others) {
      await js(`window.tt.dialogOpen('skin', ${JSON.stringify(sk.id)}); 1`);
      await sleep(1200);
      const d2 = find('win=dialog');
      if (d2) await d2.webContents.executeJavaScript(`window.tt.dialogPick(${JSON.stringify(sk.id)}); 1`).catch(() => {});
      await sleep(2200);
      const pl2 = find('win=playlist');
      const st2 = await pl2.webContents.executeJavaScript('window.__TTSKN__()').catch(() => null);
      ok(pl2.isResizable() === true, `${sk.name || sk.id}：列表窗可拉伸`);
      ok(!!st2 && st2.canvas.w === st2.win.w, `${sk.name || sk.id}：画布与窗口同宽（${st2 && st2.canvas && st2.canvas.w}）`);
    }

    // 切回经典：尺寸回到默认皮肤，唱片还在
    await js('window.tt.dialogOpen("skin", "__classic__"); 1');
    await sleep(1200);
    const d3 = find('win=dialog');
    if (d3) await d3.webContents.executeJavaScript('window.tt.dialogPick("__classic__"); 1').catch(() => {});
    await sleep(2400);
    const lyr3 = find('win=lyric');
    const d4 = await lyr3.webContents.executeJavaScript('window.__TTDISC__()').catch(() => null);
    ok(!!d4 && d4.has, '切回经典皮肤后唱片还在');
  }

  console.log(`\n==== 结果：${pass} 通过 / ${fail} 失败 ====`);
  app.exit(fail ? 1 : 0);
}).catch((e) => { console.log('FATAL', e); app.exit(2); });
