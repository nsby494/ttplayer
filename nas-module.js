/* ============================================================
   飞牛 OS (fnOS) NAS 只读接入模块
   - 只做读取：mount_smbfs -o ro 只读挂载 → 扫描音频 → 返回路径列表
   - 账号密码由用户在弹窗输入，仅内存使用，不写死、不落明文到项目
   - 密码可选存入系统钥匙串（security add-generic-password），存的是令牌条目
   - 退出应用时卸载所有由本模块创建的挂载点
   本模块不提供任何写入 NAS 的能力（无 mkdir/mv/rm/upload）。
   ============================================================ */
const { ipcMain, app } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const cp = require('child_process');

const AUDIO_RE = /\.(mp3|wav|flac|m4a|aac|ogg|oga|wma|aiff|aif|opus|mp4)$/i;
const MOUNT_ROOT = path.join(os.tmpdir(), 'ttplayer-nas');
const KEYCHAIN_SVC = 'ttplayer-nas';
let mountPoint = null;         // 当前挂载点（绝对路径）
let connection = null;         // { host, share, user, mountPoint }
let scanning = false;

function mounted() {
  if (!mountPoint) return false;
  try {
    const out = cp.execSync('/sbin/mount', { encoding: 'utf8' });
    return out.split('\n').some((l) => l.includes(mountPoint + ' '));
  } catch (_e) { return false; }
}

/** URL 编码：共享名/用户名/密码里的中文与特殊字符 */
function enc(s) { return encodeURIComponent(String(s)); }

/** 真正执行只读挂载 */
function doMount(host, share, user, password, ro = true) {
  const mp = path.join(MOUNT_ROOT, `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
  fs.mkdirSync(mp, { recursive: true });
  const cred = `${enc(user)}:${enc(password)}`;
  const url = `//${cred}@${host}/${enc(share)}`;
  const args = (ro ? ['-o', 'ro'] : []).concat([url, mp]);
  try {
    cp.execFileSync('/sbin/mount_smbfs', args, { encoding: 'utf8', timeout: 25000 });
  } catch (e) {
    try { fs.rmdirSync(mp); } catch (_e2) { /* ignore */ }
    const msg = String(e.stderr || e.message || '');
    if (/Authentication|auth|permission|denied/i.test(msg)) throw new Error('账号或密码错误，或该账号无权访问此共享');
    if (/Connection refused|refused|timed out|unreachable/i.test(msg)) throw new Error('无法连接 NAS，请检查地址与网络');
    throw new Error('挂载失败：' + msg.split('\n')[0].slice(0, 120));
  }
  return mp;
}

/** 递归扫描音频文件（只读） */
function scanAudio(dir, baseDepth = 0, maxDepth = 6) {
  const out = [];
  if (baseDepth > maxDepth) return out;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_e) { return out; }
  for (const e of entries) {
    if (e.name.startsWith('.') || e.name === 'lost+found') continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...scanAudio(full, baseDepth + 1, maxDepth));
    else if (e.isFile() && AUDIO_RE.test(e.name) && fs.existsSync(full)) {
      let size = 0;
      try { size = fs.statSync(full).size; } catch (_e) { /* ignore */ }
      out.push({ path: full, title: path.basename(e.name, path.extname(e.name)), size });
    }
    if (out.length > 8000) break;   // 防止超大库卡死
  }
  return out;
}

function doUnmount() {
  if (!mountPoint) return;
  try { cp.execFileSync('/sbin/umount', [mountPoint], { encoding: 'utf8', timeout: 10000 }); } catch (_e) { /* ignore */ }
  try { fs.rmdirSync(mountPoint); } catch (_e) { /* ignore */ }
  mountPoint = null; connection = null;
}

/** 清理本模块遗留的挂载点（上次异常退出可能残留），自愈避免 "File exists" */
function cleanupStale() {
  try {
    const out = cp.execSync('/sbin/mount', { encoding: 'utf8' });
    const lines = out.split('\n').filter((l) => l.includes(MOUNT_ROOT) && l.includes('smbfs'));
    for (const l of lines) {
      const mp = l.split(' on ')[1]?.split(' (')[0];
      if (mp) { try { cp.execFileSync('/sbin/umount', [mp], { encoding: 'utf8', timeout: 8000 }); } catch (_e) { /* ignore */ } }
    }
  } catch (_e) { /* ignore */ }
  // 清掉空的残留目录
  try {
    if (fs.existsSync(MOUNT_ROOT)) {
      for (const d of fs.readdirSync(MOUNT_ROOT)) {
        const p = path.join(MOUNT_ROOT, d);
        try { if (fs.statSync(p).isDirectory() && fs.readdirSync(p).length === 0) fs.rmdirSync(p); } catch (_e) { /* ignore */ }
      }
    }
  } catch (_e) { /* ignore */ }
}

/** 注册 IPC。main.js 引入本模块时调用 */
function register() {
  // 建立只读连接并返回音频文件列表
  ipcMain.handle('nas:connect', async (_e, opts) => {
    if (scanning) return { ok: false, error: '正在扫描中，请稍候' };
    scanning = true;
    const host = String(opts?.host || '10.0.0.200').trim();
    const share = String(opts?.share || '音乐').trim();
    const user = String(opts?.user || '').trim();
    const password = String(opts?.password || '');
    const remember = !!opts?.remember;
    if (!host || !user || !password) { scanning = false; return { ok: false, error: '请填写 NAS 地址、账号和密码' }; }
    try {
      cleanupStale();   // 自愈上次异常退出残留的挂载
      // 若已连到同一目标，直接复用
      if (connection && connection.host === host && connection.share === share && connection.user === user && mounted()) {
        return { ok: true, list: scanAudio(mountPoint), reused: true, host, share, user };
      }
      if (mounted()) doUnmount();   // 换目标先卸载旧的
      const mp = doMount(host, share, user, password, true);
      mountPoint = mp; connection = { host, share, user, mountPoint: mp };
      const list = scanAudio(mp);
      if (remember) {
        try {
          cp.execFileSync('/usr/bin/security', ['add-generic-password', '-a', `${user}@${host}/${share}`, '-s', KEYCHAIN_SVC,
            '-w', password, '-U'], { encoding: 'utf8' });
        } catch (_e) { /* 钥匙串不可用不影响连接 */ }
      }
      return { ok: true, list, host, share, user, count: list.length };
    } catch (e) {
      return { ok: false, error: e.message || String(e) };
    } finally { scanning = false; }
  });

  ipcMain.handle('nas:status', () => ({ connected: mounted(), connection: connection || null }));
  ipcMain.handle('nas:disconnect', () => { doUnmount(); return { ok: true }; });

  // 读取钥匙串里记住的账号（不返回密码，仅用于预填用户名）
  ipcMain.handle('nas:savedUser', () => {
    try {
      const out = cp.execSync('/usr/bin/security find-generic-password -s ' + KEYCHAIN_SVC, { encoding: 'utf8' });
      const m = out.match(/"acct"<blob>="([^"]+)"/);
      return m ? m[1] : null;
    } catch (_e) { return null; }
  });

  // 退出时卸载，避免留下残留挂载点
  app.on('before-quit', () => { if (mounted()) doUnmount(); });
  app.on('will-quit', () => { if (mounted()) doUnmount(); });
}

module.exports = { register, doUnmount, scanAudio, mounted };
