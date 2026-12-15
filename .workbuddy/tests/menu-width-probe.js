const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const css = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
const label = '五百年桑田沧海(国庆版) - 抖抖 - flac - 五百年沧海桑田（国庆版）';
const clip = (s, max) => { const a = Array.from(String(s || '')); return a.length > max ? a.slice(0, max).join('') + '…' : a.join(''); };
const html = `<!doctype html><meta charset="utf-8"><style>${css}</style><body style="margin:0">
<div class="panel-menu" id="m">
  <div class="pm-head" title="${label}">${clip(label, 20)}</div>
  <div class="pm-item"><span>播放</span></div>
  <div class="pm-sep"></div>
  <div class="pm-item"><span>从收藏中移除</span></div>
  <div class="pm-head">添加到列表</div>
  <div class="pm-item"><span>这个列表名字特别特别长长长长长长长长长长长长</span></div>
  <div class="pm-item"><span>从当前列表删除</span><em>Del</em></div>
</div></body>`;
app.whenReady().then(async () => {
  const w = new BrowserWindow({ width: 360, height: 320, show: false });
  await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  const r = await w.webContents.executeJavaScript(`(() => {
    const m = document.getElementById('m');
    const h = m.querySelector('.pm-head');
    const it = [...m.querySelectorAll('.pm-item > span')].find(x => x.textContent.includes('特别'));
    return { menu: m.getBoundingClientRect().width, headScroll: h.scrollWidth, headClient: h.clientWidth,
      itemScroll: it.scrollWidth, itemClient: it.clientWidth, elided: getComputedStyle(h).textOverflow };
  })()`);
  console.log('menu width:', r.menu, '(上限 240)');
  console.log('head 单行不溢出:', r.headScroll <= r.headClient, '| text-overflow:', r.elided);
  console.log('长列表名被省略:', r.itemScroll > r.itemClient);
  app.exit(r.menu <= 240 && r.headScroll <= r.headClient ? 0 : 1);
});
