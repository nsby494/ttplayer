const { app, BrowserWindow } = require('electron');
const path = require('path');
const OUT = '/tmp/gallery-preview.png';
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('no-sandbox');
app.whenReady().then(() => {
  const w = new BrowserWindow({ width: 1280, height: 900, show: false, webPreferences: { nodeIntegration:false } });
  w.loadFile(path.join(__dirname,'..','..','docs','index.html'));
  w.webContents.on('did-finish-load', async () => {
    await new Promise(r => setTimeout(r, 1200));
    const info = await w.webContents.executeJavaScript(`({
      cards: document.querySelectorAll('.card').length,
      filters: document.querySelectorAll('.filter button').length,
      title: document.title,
      imgs: [...document.querySelectorAll('.card img')].map(i=>({ok:i.complete&&i.naturalWidth>0, src:i.getAttribute('src')})),
      scrollH: document.body.scrollHeight
    })`);
    console.log('PAGE_INFO', JSON.stringify(info));
    const png = await w.webContents.capturePage();
    require('fs').writeFileSync(OUT, png.toPNG());
    // 整页截图
    const full = await w.webContents.executeJavaScript(`document.body.scrollHeight`);
    console.log('FULL_H', full, 'SHOT', OUT);
    app.exit(0);
  });
});
