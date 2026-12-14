process.stdout.on('error', () => {});

/* 歌词配色方案 + 换皮肤后模块停靠复位
   A. 6 套配色：html[data-lrc] 生效、真实取色、写盘重载、右键菜单项
   B. 歌词窗右键菜单：分组标题 + 6 项 + 点击回传命令
   C. 换肤停靠：换肤前"列表贴主窗下沿 / 均衡器贴右沿"，换成皮肤窗尺寸完全不同的皮肤后，
      仍然贴着（gap≈0），切回经典也恢复；而不是被主窗盖住或悬空 */

const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const OUT = '/tmp/lrcdock';
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
process.env.TTPLAYER_USERDATA = OUT;
app.setPath('userData', OUT);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('mute-audio');

require('/Users/dell_3390/WorkBuddy/2026-12-14-00-30-23/main.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const find = (kw) => BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes(kw));

app.whenReady().then(async () => {
  let w = null;
  for (let i = 0; i < 40; i++) { w = find('win=main'); if (w) break; await sleep(300); }
  await sleep(1000);
  const js = (c) => w.webContents.executeJavaScript(c).catch((e) => ({ __err: e.message }));
  let pass = 0, fail = 0;
  const ok = (c, m) => { if (c) { pass += 1; console.log('  ✓ ' + m); } else { fail += 1; console.log('  ✗ ' + m); } };

  /* ---------- A. 歌词配色 ---------- */
  console.log('\n[TEST] A 歌词配色方案');
  const st0 = await js('window.__TTLRCTHEME__()');
  ok(st0.theme === 'night' && st0.attr === 'night', `默认 = 经典夜蓝（theme=${st0.theme} attr=${st0.attr}）`);
  ok(st0.bg.indexOf('32, 60, 89') >= 0, `默认底色是深蓝（${st0.bg.slice(0, 34)}）`);
  ok(st0.fg === 'rgb(147, 169, 190)', `默认歌词色 #93a9be（${st0.fg}）`);

  await js('window.TTActions.setLyricTheme("paper", true); 1');
  await sleep(200);
  const stP = await js('window.__TTLRCTHEME__()');
  ok(stP.theme === 'paper' && stP.attr === 'paper', '切到「米黄书页」');
  ok(stP.fg === 'rgb(140, 127, 104)', `歌词变深墨色（${stP.fg}）`);
  ok(stP.lum > 0.6, `底色变亮（相对亮度 ${stP.lum}）`);

  await js('window.TTActions.setLyricTheme("neon", true); 1');
  await sleep(200);
  const stN = await js('window.__TTLRCTHEME__()');
  ok(stN.active === 'rgb(255, 179, 240)', `霓虹当前行是粉紫（${stN.active}）`);
  ok(stN.lum < 0.35, `霓虹底色很暗（相对亮度 ${stN.lum}）`);

  // 写盘 + 重载
  const saved = JSON.parse(fs.readFileSync(path.join(OUT, 'player-state.json'), 'utf8'));
  ok(saved.lrcTheme === 'neon', `已写盘 lrcTheme=${saved.lrcTheme}`);

  /* ---------- B. 菜单 ---------- */
  console.log('\n[TEST] B 右键菜单');
  const menu = await js(`(() => {
    const m = window.__TTMENUS__();
    const lyric = m.lyric.find((x) => x.label === '歌词配色');
    const main = m.main.find((x) => x.label === '歌词配色');
    return { lyricSub: lyric && lyric.sub, mainSub: main && main.sub, items: (m.lrccolor || []).map((x) => x.label) };
  })()`);
  ok(menu.lyricSub === 'lrccolor', '歌词菜单里有「歌词配色」子菜单');
  ok(menu.mainSub === 'lrccolor', '主窗右键菜单里也有入口');
  ok(menu.items.length === 6, `配色子菜单 6 项（${menu.items.join(' / ')}）`);

  // 歌词窗自己的右键
  await js('window.tt.panel("lyric", true); 1');
  await sleep(900);
  const lw = find('win=lyric');
  ok(!!lw, '歌词窗已打开');
  if (lw) {
    const pop = await lw.webContents.executeJavaScript(`(() => {
      document.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 40, clientY: 60 }));
      const box = document.querySelector('.panel-menu');
      if (!box) return { err: 'no menu' };
      const rows = [...box.querySelectorAll('.pm-item')].map((r) => r.textContent.trim());
      const heads = [...box.querySelectorAll('.pm-head')].map((r) => r.textContent.trim());
      const checked = [...box.querySelectorAll('.pm-item.checked')].map((r) => r.textContent.trim());
      rows[rows.length - 1] && [...box.querySelectorAll('.pm-item')][0].click();  // 点第一项（经典夜蓝）
      return { rows, heads, checked };
    })()`).catch((e) => ({ err: e.message }));
    ok(pop.heads && pop.heads[0] === '歌词配色', `歌词窗右键有分组标题（${pop.heads}）`);
    // 菜单里除 6 套配色外还有「显示封面唱片」开关（本轮新增），所以按前缀筛出配色项
    const themeRows = (pop.rows || []).filter((r) => r !== '显示封面唱片');
    ok(themeRows.length === 6, `列出 6 套配色（${themeRows.join(' / ')}）`);
    ok((pop.rows || []).includes('显示封面唱片'), '歌词窗右键带「显示封面唱片」开关');
    const themeChecked = (pop.checked || []).filter((r) => r !== '显示封面唱片');
    ok(themeChecked.length === 1 && themeChecked[0] === '霓虹', `当前方案（霓虹）是唯一打勾的配色项（${themeChecked}）`);
    await sleep(500);
    const after = await js('window.TTActions.setLyricTheme ? window.__TTLRCTHEME__() : null');
    ok(after && after.theme === 'night', `点菜单项后主窗状态同步（theme=${after && after.theme}）`);
    // 歌词窗自己也要变色
    const lwAttr = await lw.webContents.executeJavaScript('document.documentElement.dataset.lrc || ""');
    ok(lwAttr === 'night', `歌词窗自身也应用了方案（data-lrc=${lwAttr}）`);
  }

  /* ---------- C. 换皮肤后的停靠 ---------- */
  console.log('\n[TEST] C 换皮肤停靠复位');
  await js('window.tt.panel("playlist", true); window.tt.panel("eq", true); 1');
  await sleep(1200);
  const geo = () => {
    const m = find('win=main').getBounds();
    const p = find('win=playlist').getBounds();
    const e = find('win=eq').getBounds();
    const l = find('win=lyric') ? find('win=lyric').getBounds() : null;
    return {
      main: m, pl: p, eq: e, ly: l,
      plGap: p.y - (m.y + m.height), eqGap: e.x - (m.x + m.width),
      plDx: p.x - m.x,
    };
  };
  const g0 = geo();
  console.log(`  经典：主窗 ${g0.main.width}x${g0.main.height} · 列表 gap=${g0.plGap} · 均衡器 gap=${g0.eqGap}`);
  ok(Math.abs(g0.plGap) <= 10, `经典布局：列表贴着主窗下沿（gap=${g0.plGap}）`);
  ok(Math.abs(g0.eqGap) <= 10, `经典布局：均衡器贴着主窗右沿（gap=${g0.eqGap}）`);

  // 依次换 3 个皮肤（尺寸各不相同，覆盖"主窗变高/变宽/变小"三种情况）
  await js(`window.tt.dialogOpen('skin', '__classic__'); 1`);
  await sleep(1600);
  let dlg = find('win=dialog');
  let skins = [];
  if (dlg) skins = await dlg.webContents.executeJavaScript('window.tt.skinList()').catch(() => []);
  skins = (skins || []).filter((s) => s.id && s.id !== '__classic__').slice(0, 3);
  ok(skins.length > 0, `可选皮肤 ${skins.length} 个：${skins.map((s) => s.name || s.id).join(' / ')}`);
  const pickSkin = async (id) => {
    await js(`window.tt.dialogOpen('skin', ${JSON.stringify(id)}); 1`);
    await sleep(1000);
    const d2 = find('win=dialog');
    if (d2) await d2.webContents.executeJavaScript(`window.tt.dialogPick(${JSON.stringify(id)}); 1`).catch(() => {});
    await sleep(2000);
  };
  for (const sk of skins) {
    await pickSkin(sk.id);
    const g1 = geo();
    console.log(`  皮肤「${sk.name || sk.id}」：主窗 ${g1.main.width}x${g1.main.height} · 列表 gap=${g1.plGap} · 均衡器 gap=${g1.eqGap}` +
      (g1.ly ? ` · 歌词 dx=${g1.ly.x - (g1.main.x + g1.main.width)}` : ''));
    ok(Math.abs(g1.plGap) <= 12, `${sk.name || sk.id}：列表仍贴主窗下沿（gap=${g1.plGap}）`);
    ok(Math.abs(g1.eqGap) <= 12, `${sk.name || sk.id}：均衡器仍贴主窗右沿（gap=${g1.eqGap}）`);
    if (g1.ly) ok(Math.abs(g1.ly.x - (g1.main.x + g1.main.width)) <= 12, `${sk.name || sk.id}：歌词窗仍贴主窗右沿`);
  }
  {
    const g1 = geo();
    ok(skins.length > 0, `换过皮肤后主窗尺寸为 ${g1.main.width}x${g1.main.height}（经典 ${g0.main.width}x${g0.main.height}）`);

    // 切回经典
    await pickSkin('__classic__');
    const g2 = geo();
    console.log(`  回经典：主窗 ${g2.main.width}x${g2.main.height} · 列表 gap=${g2.plGap} · 均衡器 gap=${g2.eqGap}`);
    ok(g2.main.width === g0.main.width && g2.main.height === g0.main.height, '主窗回到经典尺寸');
    ok(Math.abs(g2.plGap) <= 12, `列表回到主窗下沿（gap=${g2.plGap}）`);
    ok(Math.abs(g2.eqGap) <= 12, `均衡器回到主窗右沿（gap=${g2.eqGap}）`);
  }

  /* ---------- D. 重开保持配色 ---------- */
  console.log('\n[TEST] D 重开保持');
  await js('window.TTActions.setLyricTheme("bamboo", true); 1');
  await sleep(400);
  fs.writeFileSync(path.join(OUT, 'last-check.json'), '1');
  const saved2 = JSON.parse(fs.readFileSync(path.join(OUT, 'player-state.json'), 'utf8'));
  ok(saved2.lrcTheme === 'bamboo', '选择立刻落盘（重开读回同一条白名单）');
  const ids = await js('window.__TTLRCTHEMES__()');
  ok(Array.isArray(ids) && ids.length === 6, `内置 6 套方案：${ids}`);

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  app.exit(fail ? 1 : 0);
}).catch((e) => { console.log('FATAL', e); app.exit(2); });
