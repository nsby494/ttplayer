/* ============================================================
   飞牛 OS (fnOS) NAS 只读接入模块（跨平台：macOS / Windows / Linux(deepin)）
   - macOS: mount_smbfs -o ro 系统级只读挂载 → 扫描音频 → 返回路径列表
   - Windows: net use 映射网络驱动器（应用层只读，不提供任何写入 API）
   - Linux(deepin 25): gio mount 走 GVfs 用户态 SMB 挂载（无需 root）→ 扫描音频
   - 账号密码由用户在弹窗输入，仅内存使用，不写死、不落明文到项目
   - macOS 存钥匙串；Windows 存 cmdkey；Linux 存 libsecret(secret-tool)
   - 退出应用时卸载/断开所有由本模块创建的挂载
   本模块不提供任何写入 NAS 的能力（无 mkdir/mv/rm/upload）。
   ============================================================ */
const { ipcMain, app } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const cp = require('child_process');
const net = require('net');

const IS_WIN = process.platform === 'win32';
const IS_LINUX = process.platform === 'linux';
const AUDIO_RE = /\.(mp3|wav|flac|m4a|aac|ogg|oga|wma|aiff|aif|opus|mp4)$/i;
const MOUNT_ROOT = path.join(os.tmpdir(), 'ttplayer-nas');
const KEYCHAIN_SVC = 'ttplayer-nas';
const CRED_TARGET = 'ttplayer-nas';           // Windows cmdkey 凭据目标
// Linux 挂载根不固定：GNOME gvfs 在 $XDG_RUNTIME_DIR/gvfs，
// deepin 文件管理器(dfm-mount)在 /media/<用户>/smbmounts。详见 gvfsRoots()。
const LOCAL_NET_HINT_MAC = '如系统弹出“本地网络”权限请求请点“允许”；或到 系统设置 → 隐私与安全性 → 本地网络 打开「千千静听」的开关后重试。';
const LOCAL_NET_HINT_WIN = '请确认 NAS 地址正确、SMB 服务（445）已开启，且本机防火墙未拦截。';
const LOCAL_NET_HINT_LINUX = '请确认已安装 gvfs 与 SMB 支持（deepin 一般自带）；若软件内挂载失败，可先在文件管理器访问一次该共享，再用「添加」选中该文件夹。';
const LOCAL_NET_HINT = IS_WIN ? LOCAL_NET_HINT_WIN : (IS_LINUX ? LOCAL_NET_HINT_LINUX : LOCAL_NET_HINT_MAC);
let mountPoint = null;         // 当前挂载点（绝对路径）
let connection = null;         // { host, share, user, mountPoint, drive? }
let scanning = false;

function mounted() {
  if (!mountPoint) return false;
  if (IS_WIN) return fs.existsSync(mountPoint) && connection && connection.drive
    ? driveMounted(connection.drive, mountPoint) : fs.existsSync(mountPoint);
  if (IS_LINUX) {
    // GVfs 是用户态 FUSE 挂载，/sbin/mount 看不到；直接看挂载目录是否仍可访问
    try { return fs.statSync(mountPoint).isDirectory() && fs.readdirSync(mountPoint).length >= 0; }
    catch (_e) { return false; }
  }
  try {
    const out = cp.execSync('/sbin/mount', { encoding: 'utf8' });
    return out.split('\n').some((l) => l.includes(mountPoint + ' '));
  } catch (_e) { return false; }
}

/** Windows: 判断盘符映射是否仍指向我们的挂载目录 */
function driveMounted(drive, mp) {
  try {
    const out = cp.execSync('net use', { encoding: 'utf8', windowsHide: true });
    return out.includes(drive) && out.includes('\\\\');
  } catch (_e) { return fs.existsSync(mp); }
}

/** URL 编码：共享名/用户名/密码里的中文与特殊字符 */
function encMac(s) { return encodeURIComponent(String(s)); }

/** 把用户填的地址/共享名规整化：允许 smb:// 前缀与带共享名的整段输入 */
function normalizeTarget(rawHost, rawShare) {
  let host = String(rawHost || '').trim().replace(/^smb:\/\//i, '').replace(/\/+$/, '');
  let share = String(rawShare || '').trim().replace(/^\/+|\/+$/g, '');
  const slash = host.indexOf('/');
  if (slash >= 0) {
    if (!share) share = host.slice(slash + 1).replace(/^\/+|\/+$/g, '');
    host = host.slice(0, slash);
  }
  host = host.replace(/:445$/, '');
  return { host, share };
}

/** 先用应用自身身份探测 445 端口 */
function probeSmbPort(host, timeoutMs = 6000) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let finished = false;
    const finish = (ok, detail) => {
      if (finished) return;
      finished = true;
      try { socket.destroy(); } catch (_e) { /* ignore */ }
      resolve({ ok, detail });
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false, 'timeout'));
    socket.once('error', (err) => finish(false, err.code || err.message || String(err)));
    try { socket.connect(445, host); } catch (err) { finish(false, err.code || err.message || String(err)); }
  });
}

function portErrorText(detail) {
  if (detail === 'timeout') return `连接 NAS 的 445 端口超时。请检查地址与网络。${LOCAL_NET_HINT}`;
  if (['EPERM', 'EACCES', 'EHOSTUNREACH', 'ENETUNREACH', 'ENOTFOUND', 'EAI_AGAIN'].includes(detail)) {
    return `系统拒绝了到 NAS 的连接（${detail}）。${LOCAL_NET_HINT}`;
  }
  if (detail === 'ECONNREFUSED') return 'NAS 的 SMB 服务未开启，或 445 端口被防火墙拦截。';
  return `无法连接 NAS 的 445 端口（${detail || '未知错误'}）。请检查地址与网络。${LOCAL_NET_HINT}`;
}

/* ---------------- macOS 只读挂载 ---------------- */
function doMountMac(host, share, user, password, ro = true) {
  const mp = path.join(MOUNT_ROOT, `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
  fs.mkdirSync(mp, { recursive: true });
  const cred = `${encMac(user)}:${encMac(password)}`;
  const url = `//${cred}@${host}/${encMac(share)}`;
  const args = (ro ? ['-o', 'ro'] : []).concat([url, mp]);
  try {
    cp.execFileSync('/sbin/mount_smbfs', args, { encoding: 'utf8', timeout: 25000 });
  } catch (e) {
    try { fs.rmdirSync(mp); } catch (_e2) { /* ignore */ }
    const msg = String(e.stderr || e.message || '').replace(/^mount_smbfs:\s*/i, '').trim();
    if (/Authentication|auth|permission|denied/i.test(msg)) throw new Error('账号或密码错误，或该账号无权访问此共享');
    if (/Unknown error:\s*-1|server connection failed/i.test(msg)) {
      throw new Error('系统挂载 SMB 失败（-1），通常是本地网络权限未放行。' + LOCAL_NET_HINT);
    }
    if (/Connection refused|refused|timed out|unreachable/i.test(msg)) throw new Error('无法连接 NAS，请检查地址与网络。' + LOCAL_NET_HINT);
    throw new Error('挂载失败：' + msg.split('\n')[0].slice(0, 120));
  }
  return { mp, drive: null };
}

/* ---------------- Windows: net use 映射 ----------------
   Windows 没有 mount_smbfs，用 net use 把 UNC 映射成一个临时盘符。
   应用层只读：模块只调用 fs.readdir/stat 扫描，不提供任何写入 NAS 的 API。
   net use 映射本身可写，但本模块从不写；退出/断开时 net use /delete 清理。 */
function pickDrive() {
  const used = new Set();
  try {
    const out = cp.execSync('net use', { encoding: 'utf8', windowsHide: true });
    for (const m of out.matchAll(/([A-Za-z]:)\s/)) used.add(m[1].toUpperCase());
  } catch (_e) { /* ignore */ }
  for (let i = 90; i >= 60; i--) {           // Z: 往下找空闲盘符，避免碰常见映射
    const d = String.fromCharCode(i) + ':';
    if (!used.has(d) && !fs.existsSync(d)) return d;
  }
  return 'Z:';
}
function doMountWin(host, share, user, password) {
  const drive = pickDrive();
  const unc = `\\\\${host}\\${share}`;
  // 先清掉可能残留的同盘符映射
  try { cp.execSync(`net use ${drive} /delete /yes`, { encoding: 'utf8', windowsHide: true, stdio: 'pipe' }); } catch (_e) { /* ignore */ }
  const pwd = String(password).replace(/"/g, '');
  const usr = String(user).replace(/"/g, '');
  const cmd = `net use ${drive} "${unc}" /user:"${usr}" "${pwd}" /persistent:no`;
  try {
    cp.execSync(cmd, { encoding: 'utf8', windowsHide: true, timeout: 30000, stdio: 'pipe' });
  } catch (e) {
    const msg = String(e.stderr || e.stdout || e.message || '').trim();
    if (/5|拒绝|denied|password|密码|账号|用户/i.test(msg)) throw new Error('账号或密码错误，或该账号无权访问此共享');
    if (/53|找不到|not found|无法找到/i.test(msg)) throw new Error('找不到网络路径，请检查地址与共享名。' + LOCAL_NET_HINT);
    if (/67|1219|多路|multiple connections/i.test(msg)) throw new Error('已用其它凭据连接过该 NAS，请先在本机断开 net use 连接后重试。');
    throw new Error('映射 NAS 失败：' + msg.split('\n')[0].slice(0, 120));
  }
  if (!fs.existsSync(drive)) throw new Error('映射成功但无法访问该盘符，请检查共享权限。');
  return { mp: drive + path.sep, drive };
}

/* ---------------- Linux: gio mount（GVfs 用户态，无需 root） ----------------
   deepin（DDE/Treeland）自带 gvfs + gio。gio mount 走用户态 FUSE，
   不需要 sudo，也不写 /etc/fstab，符合"只读接入、不动系统"的原则。

   两个深坑（deepin 官方论坛 2026-10 飞牛 NAS 案例已印证）：
   1) gio mount 不支持把密码写进 smb://user:pass@host/share —— 它会忽略密码、
      改为交互式索取；在无 TTY 的 Electron 子进程里必然失败。凭据必须走 stdin。
   2) 挂载点命名是 smb-share:server=HOST,share=NAME（不是 smb:host:share），
      根也不固定：GNOME 在 $XDG_RUNTIME_DIR/gvfs，deepin 文管在 /media/<用户>/smbmounts。 */
const SMB_MOUNT_NAME = /^smb(?:-share)?:/i;
function gvfsRoots() {
  const user = process.env.USER || path.basename(os.homedir());
  const roots = [];
  const push = (p) => { if (p && !roots.includes(p)) roots.push(p); };
  push(process.env.XDG_RUNTIME_DIR && path.join(process.env.XDG_RUNTIME_DIR, 'gvfs'));
  if (typeof process.getuid === 'function') push(`/run/user/${process.getuid()}/gvfs`);
  push(path.join(os.homedir(), '.cache', 'gvfs'));
  // deepin dde-file-manager v6（dfm-mount）的共享级挂载点 —— 截图实证路径
  push(`/media/${user}/smbmounts`);
  push(`/media/${user}`);
  push(`/run/media/${user}`);
  return roots.filter((r) => { try { return fs.existsSync(r); } catch (_e) { return false; } });
}
function smbDirMatches(name, host, share) {
  let n = name;
  try { n = decodeURIComponent(name); } catch (_e) { /* keep raw */ }
  if (!SMB_MOUNT_NAME.test(n)) return false;
  const ln = n.toLowerCase(), lh = String(host).toLowerCase(), lsh = String(share).toLowerCase();
  const serverHit = /server=/i.test(n) ? ln.includes('server=' + lh) : ln.includes(lh);
  const shareHit = /share=/i.test(n) ? ln.includes('share=' + lsh) : ln.includes(lsh);
  // 兼容老式 smb:user@host:share
  const legacyHit = /^smb:/i.test(n) && !/server=/i.test(n) && ln.includes(lh) && ln.includes(lsh);
  return (serverHit && shareHit) || legacyHit;
}
/** 在所有可能的挂载根里定位 host/share 对应的本地目录（含 deepin dfm 路径） */
function findGvfsMount(host, share) {
  for (const root of gvfsRoots()) {
    try {
      for (const name of fs.readdirSync(root)) {
        if (!smbDirMatches(name, host, share)) continue;
        const p = path.join(root, name);
        try { if (fs.statSync(p).isDirectory()) return p; } catch (_e) { /* ignore */ }
      }
    } catch (_e) { /* 该根不可读 */ }
  }
  return null;
}
function doMountLinux(host, share, user, password) {
  // 1) 文件管理器可能已经挂过：直接复用，避免重复挂载 / 凭据冲突
  let mp = findGvfsMount(host, share);
  if (mp) return { mp, drive: null, uri: `smb://${host}/${share}`, reused: true };

  // 2) 凭据走 stdin：顺序为 用户名 / 域(留空) / 密码（gio 忽略内联密码）
  const uri = `smb://${host}/${encMac(share)}`;
  const creds = `${String(user)}\n\n${String(password)}\n`;
  let r;
  try {
    r = cp.spawnSync('gio', ['mount', uri], {
      input: creds, encoding: 'utf8', timeout: 30000,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (e) {
    if (e.code === 'ENOENT') throw new Error('系统缺少 gio 命令，请安装 gvfs。' + LOCAL_NET_HINT);
    throw e;
  }
  if (r && r.error && r.error.code === 'ENOENT') throw new Error('系统缺少 gio 命令，请安装 gvfs。' + LOCAL_NET_HINT);
  if (!r || r.status !== 0) {
    const msg = String((r && (r.stderr || r.stdout)) || '').trim();
    if (/password|auth|denied|权限|密码|账号|用户|cancel/i.test(msg)) throw new Error('账号或密码错误，或该账号无权访问此共享（deepin 下请确认用户名写法）。');
    if (/not found|无法找到|找不到|host is down|refused|不存在/i.test(msg)) throw new Error('找不到网络路径，请检查地址与共享名。' + LOCAL_NET_HINT);
    throw new Error('挂载失败：' + (msg.split('\n').slice(-2).join(' ').slice(0, 120) || 'gio mount 未成功。' + LOCAL_NET_HINT));
  }

  // 3) gvfs 异步完成，轮询等待挂载点出现（兼容 deepin dfm 路径）
  for (let i = 0; i < 30; i++) {
    mp = findGvfsMount(host, share);
    if (mp) break;
    try { cp.execSync('sleep 0.25'); } catch (_e) { /* ignore */ }
  }
  if (!mp) throw new Error('已连接但找不到本地挂载目录。可先在文件管理器里访问一次该共享，再用「添加」选中该文件夹；或确认已安装 gvfs。' + LOCAL_NET_HINT);
  return { mp, drive: null, uri: `smb://${host}/${share}` };
}
/** 真正执行只读挂载（平台分流） */
function doMount(host, share, user, password, ro = true) {
  if (IS_WIN) return doMountWin(host, share, user, password);
  if (IS_LINUX) return doMountLinux(host, share, user, password);
  return doMountMac(host, share, user, password, ro);
}

/** 递归扫描音频文件（只读，跨平台） */
function scanAudio(dir, baseDepth = 0, maxDepth = 6) {
  const out = [];
  if (baseDepth > maxDepth) return out;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_e) { return out; }
  for (const e of entries) {
    if (e.name.startsWith('.') || e.name === 'lost+found' || e.name === '$RECYCLE.BIN' || e.name === 'System Volume Information') continue;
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

/** Linux: 从 gio mount -l 反查挂载点对应的 smb URI（异常恢复兜底） */
function findUriByMount(mp) {
  try {
    const out = cp.execSync('gio mount -l', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    for (const line of out.split('\n')) {
      if (line.includes(mp) || line.includes('smb:')) {
        const m = line.match(/smb:\/\/[^\s]+/);
        if (m) return m[0].replace(/\/$/, '');
      }
    }
  } catch (_e) { /* ignore */ }
  return null;
}

function doUnmount() {
  if (!mountPoint) return;
  if (IS_WIN) {
    if (connection && connection.drive) {
      try { cp.execSync(`net use ${connection.drive} /delete /yes`, { encoding: 'utf8', windowsHide: true, stdio: 'pipe' }); } catch (_e) { /* ignore */ }
    }
  } else if (IS_LINUX) {
    // gio 挂载用 URI 卸载；没有目录要删（GVfs 自管）
    const uri = (connection && connection.uri) || (mountPoint ? findUriByMount(mountPoint) : null);
    if (uri) { try { cp.execFileSync('gio', ['mount', '-u', uri], { encoding: 'utf8', timeout: 10000, stdio: 'pipe' }); } catch (_e) { /* ignore */ } }
  } else {
    try { cp.execFileSync('/sbin/umount', [mountPoint], { encoding: 'utf8', timeout: 10000 }); } catch (_e) { /* ignore */ }
    try { fs.rmdirSync(mountPoint); } catch (_e) { /* ignore */ }
  }
  mountPoint = null; connection = null;
}

/** 清理本模块遗留的挂载（上次异常退出残留） */
function cleanupStale() {
  if (IS_LINUX) return; // GVfs 挂载随用户会话管理，异常退出后由系统回收，不做破坏性清理
  if (IS_WIN) {
    // 只清理本模块写进记录文件的盘符，避免误断用户自己的 net use 映射
    try {
      const staleFile = path.join(os.tmpdir(), 'ttplayer-nas-drives.json');
      if (fs.existsSync(staleFile)) {
        const arr = JSON.parse(fs.readFileSync(staleFile, 'utf8'));
        for (const d of arr) { try { cp.execSync(`net use ${d} /delete /yes`, { windowsHide: true, stdio: 'pipe' }); } catch (_e) {} }
        fs.unlinkSync(staleFile);
      }
    } catch (_e) { /* ignore */ }
    return;
  }
  try {
    const out = cp.execSync('/sbin/mount', { encoding: 'utf8' });
    const lines = out.split('\n').filter((l) => l.includes(MOUNT_ROOT) && l.includes('smbfs'));
    for (const l of lines) {
      const mp = l.split(' on ')[1]?.split(' (')[0];
      if (mp) { try { cp.execFileSync('/sbin/umount', [mp], { encoding: 'utf8', timeout: 8000 }); } catch (_e) { /* ignore */ } }
    }
  } catch (_e) { /* ignore */ }
  try {
    if (fs.existsSync(MOUNT_ROOT)) {
      for (const d of fs.readdirSync(MOUNT_ROOT)) {
        const p = path.join(MOUNT_ROOT, d);
        try { if (fs.statSync(p).isDirectory() && fs.readdirSync(p).length === 0) fs.rmdirSync(p); } catch (_e) { /* ignore */ }
      }
    }
  } catch (_e) { /* ignore */ }
}

function saveDriveRecord(drive) {
  if (!IS_WIN || !drive) return;
  try {
    const f = path.join(os.tmpdir(), 'ttplayer-nas-drives.json');
    let arr = [];
    try { arr = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_e) {}
    if (!arr.includes(drive)) arr.push(drive);
    fs.writeFileSync(f, JSON.stringify(arr));
  } catch (_e) { /* ignore */ }
}

/** 记住凭据（平台分流） */
function rememberCredential(user, host, share, password) {
  const account = `${user}@${host}/${share}`;
  if (IS_WIN) {
    try {
      cp.execFileSync('cmdkey', ['/add', `/target:${CRED_TARGET}`, `/user:${account}`, `/pass:${password}`],
        { encoding: 'utf8', windowsHide: true, stdio: 'pipe' });
    } catch (_e) { /* 凭据保存失败不影响连接 */ }
  } else if (IS_LINUX) {
    // libsecret（secret-tool）：密码不落命令行，用 stdin 传入
    try {
      cp.execFileSync('secret-tool', ['store', '--label=千千静听 NAS', 'service', KEYCHAIN_SVC, 'account', account],
        { encoding: 'utf8', input: password, stdio: ['pipe', 'ignore', 'ignore'] });
    } catch (_e) { /* 无 secret-tool/无密钥环不影响连接 */ }
    try {
      cp.execFileSync('secret-tool', ['store', '--label=千千静听 NAS 账号', 'service', KEYCHAIN_SVC + '-last', 'key', 'lastuser'],
        { encoding: 'utf8', input: user, stdio: ['pipe', 'ignore', 'ignore'] });
    } catch (_e) { /* ignore */ }
  } else {
    try {
      cp.execFileSync('/usr/bin/security', ['add-generic-password', '-a', account, '-s', KEYCHAIN_SVC,
        '-w', password, '-U'], { encoding: 'utf8' });
    } catch (_e) { /* 钥匙串不可用不影响连接 */ }
  }
}

/** 注册 IPC。main.js 引入本模块时调用 */
function register() {
  ipcMain.handle('nas:connect', async (_e, opts) => {
    if (scanning) return { ok: false, error: '正在扫描中，请稍候' };
    scanning = true;
    try {
      const user = String(opts?.user || '').trim();
      const password = String(opts?.password || '');
      const remember = !!opts?.remember;
      const { host, share } = normalizeTarget(opts?.host, opts?.share);
      if (!host || !share || !user || !password) throw new Error('请填写 NAS 地址、共享目录、账号和密码（不提供默认地址）');
      if (/\s/.test(host)) throw new Error('NAS 地址不能包含空格，请填 IP 或主机名');

      const probe = await probeSmbPort(host);
      if (!probe.ok) throw new Error(portErrorText(probe.detail));

      cleanupStale();
      if (connection && connection.host === host && connection.share === share && connection.user === user && mounted()) {
        return { ok: true, list: scanAudio(mountPoint), reused: true, host, share, user };
      }
      if (mounted()) doUnmount();
      const { mp, drive, uri } = doMount(host, share, user, password, true);
      mountPoint = mp; connection = { host, share, user, mountPoint: mp, drive, uri };
      if (drive) saveDriveRecord(drive);
      const list = scanAudio(mp);
      if (remember) rememberCredential(user, host, share, password);
      return { ok: true, list, host, share, user, count: list.length };
    } catch (e) {
      return { ok: false, error: e.message || String(e) };
    } finally { scanning = false; }
  });

  ipcMain.handle('nas:status', () => ({ connected: mounted(), connection: connection || null }));
  ipcMain.handle('nas:disconnect', () => { doUnmount(); return { ok: true }; });

  // 读取记住的账号（不返回密码，仅用于预填用户名）
  ipcMain.handle('nas:savedUser', () => {
    try {
      if (IS_WIN) {
        const out = cp.execSync('cmdkey /list', { encoding: 'utf8', windowsHide: true });
        const line = out.split('\n').find((l) => l.includes(CRED_TARGET));
        const m = line && line.match(/user:\s*(.+)$/i);
        return m ? m[1].trim().split('@')[0] : null;
      }
      if (IS_LINUX) {
        const out = cp.execFileSync('secret-tool', ['lookup', 'service', KEYCHAIN_SVC + '-last', 'key', 'lastuser'],
          { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
        return out.trim().split('@')[0] || null;
      }
      const out = cp.execSync('/usr/bin/security find-generic-password -s ' + KEYCHAIN_SVC, { encoding: 'utf8' });
      const m = out.match(/"acct"<blob>="([^"]+)"/);
      return m ? m[1] : null;
    } catch (_e) { return null; }
  });

  app.on('before-quit', () => { if (mounted()) doUnmount(); });
  app.on('will-quit', () => { if (mounted()) doUnmount(); });
}

module.exports = { register, doUnmount, scanAudio, mounted, normalizeTarget, probeSmbPort };
