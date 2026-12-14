process.stdout.on('error', () => {});

/* 酷我歌词源验证：
   1. 伪 JSON 能否解析（search.kuwo.cn 返回单引号格式）
   2. 三个源是否都在结果里出现（互相没被挤掉）
   3. kuwo 取词能否转成合法 LRC（[mm:ss.xx] + 递增时间轴）
   4. 中文老歌（用户那份 flac）在酷我上的命中情况
   全程走真实主进程逻辑，只把 userData 指到沙箱。 */

const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const OUT = '/tmp/lrckuwo';
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
process.env.TTPLAYER_USERDATA = OUT;
app.setPath('userData', OUT);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('mute-audio');

require('/Users/dell_3390/WorkBuddy/2026-12-14-00-30-23/main.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CASES = [
  ['/Users/dell_3390/Music/一剪梅 - 费玉清.mp3', 225],
  ['/Users/dell_3390/Downloads/抖抖 - 五百年桑田沧海(国庆版).flac', 0],
  ['/Users/dell_3390/Music/That Girl - Olly Murs.mp3', 177],
];

app.whenReady().then(async () => {
  let w = null;
  for (let i = 0; i < 40; i++) {
    w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('win=main'));
    if (w) break;
    await sleep(300);
  }
  await sleep(700);
  const js = (c) => w.webContents.executeJavaScript(c);
  let pass = 0, fail = 0;
  const ok = (c, msg) => { if (c) { pass += 1; console.log('  ✓ ' + msg); } else { fail += 1; console.log('  ✗ ' + msg); } };

  for (const [p, dur] of CASES) {
    console.log(`\n[TEST] ${path.basename(p)}`);
    let res = null;
    try {
      const t0 = Date.now();
      res = await js(`window.tt.lrcOnline({ path: ${JSON.stringify(p)}, duration: ${dur} })`);
      console.log(`  搜索 ${res.hits.length} 条，用时 ${Date.now() - t0}ms`);
    } catch (e) { console.log('  搜索异常', e.message); continue; }
    const cnt = {};
    for (const h of res.hits) cnt[h.source] = (cnt[h.source] || 0) + 1;
    console.log('  分源:', JSON.stringify(cnt));
    for (const h of res.hits.slice(0, 6)) {
      console.log(`  ${h.source.padEnd(7)} ${h.score.toFixed(2)} ${h.synced ? '同步' : '无轴'} ${String(h.duration).padStart(4)}s | ${h.title} - ${h.artist}`);
    }
    const kw = res.hits.filter((h) => h.source === 'kuwo');
    ok(kw.length > 0, '酷我有结果');
    if (!kw.length) continue;
    ok(Object.keys(cnt).length >= 2, `至少两个源并存（${Object.keys(cnt).join('+')}）`);
    // 依次尝试酷我候选：同一首歌在酷我常有纯音乐/伴奏版，前几条没词是正常的
    let got = null;
    for (const h of kw.slice(0, 5)) {
      try { got = await js(`window.tt.lrcOnlineGet(${JSON.stringify({ ...h, path: p })})`); } catch (e) { got = null; }
      if (got && got.ok) { console.log(`  取到词：${h.title} - ${h.artist}`); break; }
    }
    ok(!!(got && got.ok), '取词成功（酷我任一候选）');
    if (got && got.ok) {
      const lines = got.text.split('\n');
      const stamped = lines.filter((l) => /^\[\d{2}:\d{2}\.\d{2}\]/.test(l));
      const times = stamped.map((l) => {
        const m = l.match(/^\[(\d{2}):(\d{2})\.(\d{2})\]/);
        return +m[1] * 60 + +m[2] + +m[3] / 100;
      });
      const inc = times.every((t, i) => i === 0 || t >= times[i - 1]);
      console.log(`  歌词 ${lines.length} 行 / 带时间轴 ${stamped.length} 行 / 首行 ${times[0]?.toFixed(2)}s 末行 ${times[times.length - 1]?.toFixed(2)}s`);
      console.log('  片段:', stamped.slice(0, 3).map((l) => l.slice(0, 40)).join(' | '));
      ok(stamped.length > 5, '有时间轴行 > 5');
      ok(inc, '时间轴单调不减');
      ok(fs.existsSync(got.file), '缓存文件已落盘');
    }
  }

  console.log(`\n[TEST] 结果 ${pass} 通过 / ${fail} 失败`);
  app.exit(fail ? 1 : 0);
});
