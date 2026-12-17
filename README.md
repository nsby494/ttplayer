# 千千静听 · TTPlayer

一款以经典「千千静听」为灵感的桌面音乐播放器（macOS / Windows / Linux·deepin 三平台），基于 Electron 构建，支持真实 `.skn` 皮肤、多窗口界面、歌词秀、均衡器与音效、播放列表管理等功能。

## 界面预览

在线海报墙（支持分类筛选与点击放大）：**https://nsby494.github.io/ttplayer/**

内置 6 款精选皮肤（真实 `.skn` 解析，多窗口同步换肤）：

![内置皮肤精选](assets/skins-preview.png)

## 下载

| 版本 | 说明 | 安装包 |
| --- | --- | --- |
| **v1.0.7（最新，三平台）** | 修复多窗口 / 高 DPI 下的窗口问题：拖动主窗时其余窗口不再漂移或缩回默认尺寸；调整过大小的歌曲列表、歌词窗在 100%~200% 任意缩放比例下反复拖动都不再变大；窗口坐标超出屏幕时整组拉回可见区，修复安装后窗口看不见 | **macOS** — Intel（x86_64）：[TTPlayer-v1.0.7-Intel_x86_64.dmg](https://github.com/nsby494/ttplayer/releases/download/v1.0.7/TTPlayer-v1.0.7-Intel_x86_64.dmg)<br>Apple Silicon（arm64）：[TTPlayer-v1.0.7-arm64.dmg](https://github.com/nsby494/ttplayer/releases/download/v1.0.7/TTPlayer-v1.0.7-arm64.dmg)<br>**Windows 10/11 x64** — [安装包 Setup](https://github.com/nsby494/ttplayer/releases/download/v1.0.7/TTPlayer-v1.0.7-win-x64-Setup.exe) / [便携版](https://github.com/nsby494/ttplayer/releases/download/v1.0.7/TTPlayer-v1.0.7-win-x64-portable.exe)<br>**Linux·deepin** — x86_64：[AppImage](https://github.com/nsby494/ttplayer/releases/download/v1.0.7/TTPlayer-v1.0.7-linux-x64.AppImage) / [deb](https://github.com/nsby494/ttplayer/releases/download/v1.0.7/TTPlayer-v1.0.7-linux-x64.deb)；arm64：[AppImage](https://github.com/nsby494/ttplayer/releases/download/v1.0.7/TTPlayer-v1.0.7-linux-arm64.AppImage) / [deb](https://github.com/nsby494/ttplayer/releases/download/v1.0.7/TTPlayer-v1.0.7-linux-arm64.deb) |
| v1.0.6（旧版，三平台，保留下载） | 三平台统一版本：新增 Linux·deepin 适配、修复重启后 NAS「待同步」不再自动刷新的问题并新增手动「同步」入口；macOS/Windows 同步该修复 | **macOS** — Intel（x86_64）：[TTPlayer-v1.0.6-Intel_x86_64.dmg](https://github.com/nsby494/ttplayer/releases/download/v1.0.6/TTPlayer-v1.0.6-Intel_x86_64.dmg)<br>Apple Silicon（arm64）：[TTPlayer-v1.0.6-arm64.dmg](https://github.com/nsby494/ttplayer/releases/download/v1.0.6/TTPlayer-v1.0.6-arm64.dmg)<br>**Windows 10/11 x64** — [安装包 Setup](https://github.com/nsby494/ttplayer/releases/download/v1.0.6/TTPlayer-v1.0.6-win-x64-Setup.exe) / [便携版](https://github.com/nsby494/ttplayer/releases/download/v1.0.6/TTPlayer-v1.0.6-win-x64-portable.exe)<br>**Linux·deepin** — x86_64：[AppImage](https://github.com/nsby494/ttplayer/releases/download/v1.0.6/TTPlayer-v1.0.6-linux-x64.AppImage) / [deb](https://github.com/nsby494/ttplayer/releases/download/v1.0.6/TTPlayer-v1.0.6-linux-x64.deb)；arm64：[AppImage](https://github.com/nsby494/ttplayer/releases/download/v1.0.6/TTPlayer-v1.0.6-linux-arm64.AppImage) / [deb](https://github.com/nsby494/ttplayer/releases/download/v1.0.6/TTPlayer-v1.0.6-linux-arm64.deb) |
| v1.0.5（旧版，保留下载） | 图标统一为「怀旧精典」徽章；同步跨平台文件路径与 GBK 皮肤名解码修复；提供 Intel 与 Apple Silicon 原生双架构包 | Intel（x86_64）：[TTPlayer-v1.0.5-Intel_x86_64.dmg](https://github.com/nsby494/ttplayer/releases/download/v1.0.5/TTPlayer-v1.0.5-Intel_x86_64.dmg)<br>Apple Silicon（arm64）：[TTPlayer-v1.0.5-arm64.dmg](https://github.com/nsby494/ttplayer/releases/download/v1.0.5/TTPlayer-v1.0.5-arm64.dmg) |
| v1.0.5-win（旧版，保留下载） | 更换「怀旧精典」程序图标；修复 Windows 非整数 DPI 缩放下拖动窗口逐渐变宽的问题 | Windows 10/11 x64：[TTPlayer-v1.0.5-win-x64.zip](https://github.com/nsby494/ttplayer/releases/download/v1.0.5/TTPlayer-v1.0.5-win-x64.zip) |
| v1.0.4 | 降低空闲 CPU / GPU 占用、Helper 进程改名；提供 Intel 与 Apple Silicon 原生双架构包 | Intel（x86_64）：[TTPlayer-v1.0.4-Intel_x86_64.dmg](https://github.com/nsby494/ttplayer/releases/download/v1.0.4/TTPlayer-v1.0.4-Intel_x86_64.dmg)<br>Apple Silicon（arm64）：[TTPlayer-v1.0.4-arm64.dmg](https://github.com/nsby494/ttplayer/releases/download/v1.0.4/TTPlayer-v1.0.4-arm64.dmg) |
| v1.0.3（旧版，保留下载） | 自绘文件选择窗，添加曲目/文件夹不再卡顿（Intel x86_64） | [TTPlayer-v1.0.3.dmg](https://github.com/nsby494/ttplayer/releases/download/v1.0.3/TTPlayer-v1.0.3.dmg) |
| v1.0.2（旧版，保留下载） | NAS 音乐库只读接入、独立可命名 NAS 列表、启动与音效窗性能优化、关于信息统一（Intel x86_64） | [TTPlayer-v1.0.2.dmg](https://github.com/nsby494/ttplayer/releases/download/v1.0.2/TTPlayer-v1.0.2.dmg) |
| v1.0.0（旧版，保留下载） | 首个正式版本（Intel x86_64） | [TTPlayer-v1.0.0.dmg](https://github.com/nsby494/ttplayer/releases/download/v1.0.0/TTPlayer-v1.0.0.dmg) |

全部版本见 [Releases 页面](https://github.com/nsby494/ttplayer/releases)。**v1.0.6 起三平台版本统一**，Linux 版自 v1.0.6 起提供。v1.0.3 及更早版本仅有 Intel（x86_64）包，在 Apple Silicon 上需经 Rosetta 2 运行；**v1.0.4 起请按芯片选择对应安装包**：M 系列芯片选 `arm64`（原生运行，不依赖 Rosetta），Intel 芯片选 `Intel_x86_64`。

## 功能

- 真实 `.skn` 皮肤解析与多窗口换肤同步（主窗 / 播放列表 / 均衡器 / 歌词秀 / 迷你条）
- 歌词秀：盘心高亮、上下渐隐、经典与皮肤界面统一呈现
- 播放列表：多列表管理、收藏夹、搜索过滤、M3U8 导出
- 在线歌词与封面匹配（网易云音乐、酷我音乐、iTunes、lrclib）
- **NAS 音乐库只读接入**：通过 SMB 只读挂载飞牛 OS（fnOS）等 NAS 的共享目录，扫描并播放其中的音频；账号密码弹窗输入，不写死，可选存入系统钥匙串
- 均衡器、音效预设、十段波形
- 内置圆形立体应用图标与默认封面

## NAS 音乐库（只读）

在播放列表工具条「添加 → 从 NAS 添加（只读）…」或主窗菜单「从 NAS 添加音乐」打开连接窗口：

- 自行填写 NAS 地址（如 `10.0.0.200` 或 `nas.local`）、共享目录（如 `音乐`，只填共享名）以及账号密码；程序**不预置任何地址或目录**，密码仅在内存中用于建立只读连接，不写入程序文件；勾选「记住账号」会把密码存入**系统钥匙串**，不从代码读取。
- 连接前应用会以自身身份探测 SMB 端口（445）。首次使用 macOS 可能弹出「本地网络」权限请求，请点**允许**；若之前点了「不允许」，请到 **系统设置 → 隐私与安全性 → 本地网络** 打开「千千静听」的开关后重试。开发模式（直接 `npm start`）下弹窗可能显示「Electron」，同样需要放行。
- 可以填写「列表名称」；连接后歌曲会进入**独立的 NAS 列表**（列表树里以 ◉ 标识），不会混入本地「默认」。同一地址/共享重连会替换该列表里的旧挂载路径，并保留你改过的名字；列表可双击或右键重命名、删除。
- 连接后以 `mount_smbfs -o ro` **只读挂载**到系统临时目录，递归扫描音频文件并加入这条 NAS 列表；应用退出或点「断开连接」时自动卸载。
- 曲目清单保存在本地记录里，启动时直接恢复界面，不会重新扫描近千首文件；界面就绪后再在后台分批校验本地文件，并把已卸载的 NAS 列表标为「待同步」。重新连接同一共享即自动刷新该列表曲目。
- 全程**只读**：模块不提供任何写入、移动、删除、上传 NAS 文件的能力；挂载点本身也是系统级只读，尝试写入会被拒绝。
- 导入的歌曲按文件名解析歌名/歌手，自动复用现有的在线歌词与封面匹配（网易云 / 酷我 / iTunes / lrclib）。

> 关于飞牛 OS 的媒体库搜刮接口：飞牛影视/音乐的内部 API 需要 `authx` 请求签名，属于非公开接口且随版本变化。本项目当前**未直接调用**该私有接口，而是对 NAS 曲目复用上面成熟的公开歌词源完成搜刮，稳定且不依赖飞牛内部实现。

## 运行

```bash
npm install
npm start
```

Windows 首次安装依赖时如 Electron 二进制下载慢，可设镜像：
```bash
set ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ && npm install
```

## 打包

macOS（生成 .dmg / .zip，产物在 `dist/`）：
```bash
npm run dist
./build-app.sh    # 项目内手写打包脚本
```

Windows 10/11（生成 x64 免安装便携版，产物在 `dist-win/`）：
```bash
npm run pack:win            # 免安装目录版（双击 exe 即用）
npm run dist:win:portable   # 单文件便携版
npm run dist:win            # 便携版 + NSIS 安装包
```

> Windows 版说明：播放器主体（播放、`.skn` 皮肤、歌词秀、均衡器与音效、多列表管理、在线歌词/封面）与 macOS 版功能一致。NAS 音乐库在 Windows 上通过 `net use` 映射网络驱动器扫描音频，应用层保持只读（不提供任何写入/上传 NAS 的能力），但无法做到 macOS 那样的系统级只读挂载；凭据可选存入 Windows 凭据管理器（`cmdkey`）。

Linux / deepin 25（生成 AppImage + deb，x86_64 与 arm64，产物在 `dist-win/`）：
```bash
npm run dist:linux           # 一次打出 x64 + arm64
npm run dist:linux:x64       # 仅 x86_64
npm run dist:linux:arm64     # 仅 arm64
```
也可在 GitHub 上手动触发 `.github/workflows/build-linux.yml`（Actions → Build Linux → Run workflow），云端构建后从 Artifacts 或 Release 取包，无需本地 Linux 机器。

## Linux / deepin 安装说明

面向 **deepin 25.3.0**（glibc 2.38+，AMD64 / ARM64）。两种安装方式：

- **AppImage（推荐，免安装）**：下载后 `chmod +x TTPlayer-v1.0.7-linux-x64.AppImage` 再双击运行；如提示 FUSE 相关错误，可加参数 `--appimage-extract-and-run`。
- **deb（系统集成）**：`sudo dpkg -i TTPlayer-v1.0.7-linux-x64.deb`，如缺依赖再 `sudo apt -f install`。

**显示后端**：deepin 25 默认使用 Treeland（Wayland）。本应用的多窗口定位依赖 X11 的 `setPosition`，因此默认强制走 **XWayland**（无需你手动设置）。如需试验原生 Wayland，可用环境变量 `TT_OZONE=wayland` 启动。

**NAS 只读接入（Linux）**：通过 `gio mount` 走 GVfs 用户态 SMB 挂载，**无需 root、不写 /etc/fstab**；应用退出时自动卸载。首次连接前请确认系统已安装 `gvfs` 与 SMB 支持（deepin 一般自带）；若首次挂载失败，可先在文件管理器里访问一次该共享。"勾选记住账号"会把密码存入 `libsecret`（需 `secret-tool`）。全程只读，模块不提供任何写入/上传 NAS 的能力。

## 目录

- `main.js` / `renderer.js` / `panel.js` / `dialog.js`：主进程与各窗口逻辑
- `skin-engine.js`：`.skn` 皮肤解析与渲染
- `assets/`：图标、默认封面、繁转简映射表
- `skins/`：内置皮肤
- `build/`：应用图标资源

## 更新记录

### v1.0.7（三平台）
- **修复拖动主窗时其余窗口漂移、越拖越偏**：Windows / Linux 下窗口移动、磁吸、停靠重排统一改用 `setBounds()` 显式写入坐标与尺寸，避开非整数 DPI 缩放下 `setPosition()` 隐式改尺寸造成的累计误差；macOS 保持原有原生路径
- **修复拖主窗时歌词窗缩回默认尺寸**：拖动落位、磁吸与停靠重排改用窗口当前实际尺寸与逻辑尺寸记录，不再用可能过期的存档尺寸写回
- **修复高 DPI（125% / 150% 等任意非整数缩放）下拖主窗时歌曲列表、歌词窗越拖越大**：拖拽改为「起点坐标 + 起点尺寸」快照，全程按累计位移计算位置、尺寸固定不变，不再逐帧回读 `getBounds()` 形成正反馈累积
- **修复安装后窗口看不见**：启动时若主窗几乎完全落在所有显示器工作区之外（例如沿用了来自更高分辨率屏幕的旧布局），整组窗口按原相对布局平移回主屏可见区（左上保留 24px 边距）
- 上述机制对所有缩放比例一视同仁，代码中没有任何按 DPI 百分比写的特判分支；三平台统一发布 v1.0.7

### v1.0.6（三平台）
- **Linux·deepin 适配**：面向 deepin 25.3.0，提供 x86_64 与 arm64 的 AppImage 与 deb 两种安装包；默认走 XWayland（`ozone-platform=x11`），规避 Treeland/Wayland 下多窗口 `setPosition` 定位与透明无边框窗的合成问题，可用 `TT_OZONE=wayland` 覆盖；安装包自动注册桌面启动器（名称「千千静听 / TTPlayer」、音频分类、应用图标）
- **Linux NAS 只读接入**：`gio mount` 走 GVfs 用户态挂载（无需 root、不写 fstab），凭据存 libsecret，复用文件管理器已有挂载点，全程只读
- **新增 GitHub Actions 云端构建工作流**（`.github/workflows/build-linux.yml`），可交叉编译双架构，不依赖本地 Linux 机器
- **修复重启后 NAS「待同步」不刷新**：离线判定改用存档首曲的完整路径探测（原 macOS 专用 `/ttplayer-nas/` 抠根逻辑会误判 Windows 盘符与 Linux gvfs 挂载为永远离线）；空列表保持在线，避免误标
- **新增手动「同步」入口**：待同步 NAS 列表旁显示「同步」按钮，右键也有「重连 NAS 并同步曲目」；点击后带入该列表的 NAS 地址/共享名/列表名（不含密码），输入密码重连即自动刷新曲目
- 三平台从此版本号对齐统一，macOS / Windows 同步上述 NAS 待同步修复

### v1.0.5（macOS）
- 程序图标统一为项目「怀旧精典 / 致敬千千静听」圆形徽章：`.app`、Finder、关于窗一致（Mac 打包脚本改用更新后的 `build/icon.icns`）
- 同步 Windows 侧共享修复：本地文件路径统一走 `pathToFileURL`（中文/空格/`#`/`?` 路径均可播放），皮肤选择里 GBK 中文名改用内置 GB18030 解码（Mac/Windows 一致，零依赖）
- 保持 macOS 专属链路不变：NAS 仍为 `mount_smbfs -o ro` 系统级只读挂载 + 钥匙串；窗口拖动沿用原生 `setPosition`（Windows 的 DPI 变宽修复不影响 macOS）
- 继续提供 Intel（x86_64）与 Apple Silicon（arm64）双原生包，arm64 不依赖 Rosetta

### v1.0.5-win
- 程序图标更换为项目原有的「怀旧精典 / 致敬千千静听」圆形徽章 Logo，并同步更新 Windows exe 图标与多尺寸应用图标资源
- 修复 Windows 非整数 DPI 缩放下拖动窗口时宽度逐渐增大的问题：拖动改为显式固定窗口逻辑尺寸，避免 `setPosition()` 的 DPI 换算误差累积

### v1.0.4-win（Windows 适配）
- 新增 Windows 10/11 支持，electron-builder 产出 x64 免安装便携版 + NSIS 安装包
- NAS 音乐库跨平台：Windows 改用 `net use` 映射 UNC + 应用层只读扫描，凭据用 `cmdkey`；macOS 仍用 `mount_smbfs -o ro` + 钥匙串
- 打包关闭 asar 以保持皮肤目录可写、路径布局与 macOS 一致；图标由 PNG 自动转换
- 修复：Windows 下添加歌曲后点播放无反应。原因是本地路径转 `file://` URL 的旧逻辑不兼容 Windows 盘符/反斜杠，改用跨平台 `pathToFileURL`（含中文/空格路径），皮肤与封面加载一并修复
- 修复：Windows 皮肤选择里中文皮肤名（如「PixOS修改版」「金属特质BIG」）乱码。原因是老皮肤的 GBK 名称依赖未打包进产物的 iconv-lite 解码，改用 Node 内置 GB18030 解码，Mac/Windows 一致

### v1.0.4
- 频谱可视化不再常驻 60fps 空转：仅在「皮肤模式 + 实际播放 + 窗口可见」时以 30fps 绘制，暂停、隐藏/最小化立即停止；每帧只重绘频谱小区域
- 波形动画：暂停时降到 4fps「呼吸」，窗口隐藏时完全暂停，恢复可见后自动继续
- 窗口隐藏时暂停唱盘旋转等常驻 CSS 动画，减少不可见窗口的 GPU 合成开销
- 打包时将 Chromium 子进程改名为「千千静听 Helper (Renderer / GPU / Plugin / )」，活动监视器里可直接分辨进程用途

### v1.0.3
- 添加本地曲目 / 文件夹改为自绘文件选择窗：主进程异步读取目录、复用预热窗口，避开 macOS 原生 `NSOpenPanel` 展示时 1.5~2 秒的同步阻塞（原先会冻结整个应用）
- 支持目录浏览、常用位置快捷跳转、上层/家目录、音频过滤、多选（⌘/Ctrl、Shift）、文件夹模式与取消/关闭兜底
- 实测首次打开约 150ms、再次打开约 16ms，主进程事件循环无阻塞

### v1.0.2
- 新增 NAS 音乐库只读接入：SMB 只读挂载、账号密码弹窗输入（不预置地址/目录）、`smb://` 地址规整、445 端口预检与 macOS 本地网络权限声明
- NAS 歌曲进入**独立可命名**的列表（◉ 标识），不混入本地「默认」；同一目标重连复用并刷新曲目，标记写入存档
- 启动性能优化：存档曲目按本地记录直接恢复，界面就绪后后台分批校验，已卸载的 NAS 列表标为「待同步」
- 环境混响音效窗预热复用、按窗口角色裁剪脚本，消除右键打开卡顿
- 统一应用内与 macOS 原生「关于」内容，版本号以 `package.json` 为唯一来源
- 右键菜单歌曲名行收敛为单行省略，菜单宽度上限 240px

### v1.0.0
首个正式版本，功能见上方「功能」列表。

## 第三方接口免责声明

本项目的在线歌词与封面匹配功能会调用以下第三方公开接口：

- 网易云音乐（`music.163.com`）
- 酷我音乐（`search.kuwo.cn`、`m.kuwo.cn`、`img1.kuwo.cn`）
- iTunes Search API（`itunes.apple.com`）
- lrclib（`lrclib.net`）

这些接口由各自权利方提供，其可用性、稳定性、返回内容和数据政策均不受本项目控制，本项目不对接口返回内容的准确性、完整性或合法性负责，也不保证服务持续可用。接口可能随时变更或停止服务，届时相关功能可能失效。

本项目为个人非商业性质的怀旧致敬作品，与上述平台无隶属、授权或合作关系。歌词、封面及音频文件版权归各自权利人所有；请仅用于个人合法拥有内容的播放与学习交流，遵守当地法律法规。若你是相关权利人并认为本项目内容侵犯了你的合法权益，请联系项目维护者处理。

## 致谢与音效素材来源

本项目的「环境混响音效」实现与素材来自开源项目 **lxserver**，在此特别致谢：

- 项目：**lxserver**（LX Music 数据同步服务端，同时实现部分 lx-music-desktop 网页端功能）
- 作者：XCQ0607
- 仓库：https://github.com/XCQ0607/lxserver
- 许可：Apache License 2.0

具体来源：

- 音效处理思路参考 `public/music/js/player/sound-effects.js`：以真实录制的卷积脉冲响应（IR）配合 `ConvolverNode` 做干湿并行处理，切换环境即更换 buffer 与干湿增益。
- `assets/ir/` 下的 12 条脉冲响应音频取自 `public/music/assets/medias/filters/`，沿用 Apache-2.0 许可。
- 本项目仅移植其浏览器端音效思路与素材，不包含 lxserver 的服务端代码。

感谢 lxserver 及作者 XCQ0607 的分享。

## 许可证

本项目代码以 MIT 许可发布；`assets/ir/` 下的脉冲响应音频来自 lxserver，遵循 Apache License 2.0（详见 `assets/ir/SOURCE.md`）。
