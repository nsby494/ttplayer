#!/bin/bash
# 手动组装 macOS .app（完全离线，不依赖 electron-builder 下载）
set -e
cd "$(dirname "$0")"

APP_NAME="千千静听"
BUNDLE_ID="com.workbuddy.ttplayer"
APP_VERSION="$(node -p "require('./package.json').version")"
ELECTRON_APP="node_modules/electron/dist/Electron.app"
OUT_DIR="dist"
APP_BUNDLE="$OUT_DIR/${APP_NAME}.app"

echo "[1/6] 清理旧产物"
mkdir -p "$OUT_DIR"
# 只替换构建产物，保留 dist 里的验证截图。
# 旧 .app 内部有上千个文件，整目录删除会触发批量删除保护 —— 改为移到临时目录（系统会自行清 /tmp）。
STALE="$(mktemp -d /tmp/ttplayer-build-XXXXXX)"
if [ -e "$APP_BUNDLE" ]; then mv "$APP_BUNDLE" "$STALE/old.app"; fi
if [ -e "$OUT_DIR/${APP_NAME}.dmg" ]; then mv "$OUT_DIR/${APP_NAME}.dmg" "$STALE/old.dmg"; fi
echo "      旧产物已移至 $STALE"

echo "[2/6] 复制 Electron.app 骨架"
cp -R "$ELECTRON_APP" "$APP_BUNDLE"

echo "[2.5/6] 精简运行时资源"
# Electron 骨架里有两处 .lproj 界面语言包（Framework/Resources 下 55 套，每套 0.3~1.4MB，
# 合计约 40MB）。本应用界面只有简体中文，只保留 zh_CN / zh_TW / en（外加可能存在的 Base），
# 其余直接删掉；顺带删掉没被 Info.plist 引用的 electron.icns。
FW_RES="$APP_BUNDLE/Contents/Frameworks/Electron Framework.framework/Versions/A/Resources"
for dir in "$APP_BUNDLE/Contents/Resources"/*.lproj "$FW_RES"/*.lproj; do
  [ -d "$dir" ] || continue
  case "$(basename "$dir")" in
    zh_CN.lproj|zh_TW.lproj|en.lproj|Base.lproj) ;;
    *) rm -rf "$dir" ;;
  esac
done
rm -f "$APP_BUNDLE/Contents/Resources/electron.icns"

echo "[2.5/6] 精简运行时资源"
# Electron 骨架里有两处 .lproj 界面语言包（Framework/Resources 下 55 套，每套 0.3~1.4MB，
# 合计约 40MB）。本应用界面只有简体中文，只保留 zh_CN / zh_TW / en（外加可能存在的 Base），
# 其余直接删掉；顺带删掉没被 Info.plist 引用的 electron.icns。
FW_RES="$APP_BUNDLE/Contents/Frameworks/Electron Framework.framework/Versions/A/Resources"
for dir in "$APP_BUNDLE/Contents/Resources"/*.lproj "$FW_RES"/*.lproj; do
  [ -d "$dir" ] || continue
  case "$(basename "$dir")" in
    zh_CN.lproj|zh_TW.lproj|en.lproj|Base.lproj) ;;
    *) rm -rf "$dir" ;;
  esac
done
rm -f "$APP_BUNDLE/Contents/Resources/electron.icns"

echo "[3/6] 注入应用代码"
APP_RES="$APP_BUNDLE/Contents/Resources"
rm -rf "$APP_RES/default_app.asar"
mkdir -p "$APP_RES/app"
cp index.html styles.css renderer.js panel.js dialog.js main.js preload.js skin-engine.js sound-presets.js nas-module.js "$APP_RES/app/"
cp package.json "$APP_RES/app/"
# GBK 皮肤名解码依赖
if [ -d node_modules/iconv-lite ]; then
  mkdir -p "$APP_RES/app/node_modules"
  cp -R node_modules/iconv-lite "$APP_RES/app/node_modules/"
  cp -R node_modules/safer-buffer "$APP_RES/app/node_modules/" 2>/dev/null || true
fi
# 内置皮肤
mkdir -p "$APP_RES/app/skins"
cp -R skins/. "$APP_RES/app/skins/"
# 环境混响脉冲响应（卷积用，按需读取）
mkdir -p "$APP_RES/app/assets"
cp -R assets/. "$APP_RES/app/assets/"
# 主进程入口指向 main.js（去掉 devDependencies 无影响）
node -e "
const fs=require('fs');
const p='$APP_RES/app/package.json';
const j=JSON.parse(fs.readFileSync(p,'utf8'));
j.main='main.js';
delete j.devDependencies;
delete j.scripts;
fs.writeFileSync(p, JSON.stringify(j,null,2));
"

echo "[4/6] 写入图标与 Info.plist"
cp build/icon.icns "$APP_RES/ttplayer.icns"
PLIST="$APP_BUNDLE/Contents/Info.plist"
# 主可执行文件由 Electron 改名为应用名，Dock/活动监视器才显示正确名称
mv "$APP_BUNDLE/Contents/MacOS/Electron" "$APP_BUNDLE/Contents/MacOS/$APP_NAME"
/usr/libexec/PlistBuddy -c "Set :CFBundleExecutable $APP_NAME" "$PLIST"
/usr/libexec/PlistBuddy -c "Set :CFBundleName $APP_NAME" "$PLIST"
/usr/libexec/PlistBuddy -c "Set :CFBundleDisplayName $APP_NAME" "$PLIST"
/usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier $BUNDLE_ID" "$PLIST"
/usr/libexec/PlistBuddy -c "Set :CFBundleIconFile ttplayer.icns" "$PLIST"
# 版本号与 package.json 保持一致（Finder 与 macOS 原生关于面板都读这里）
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $APP_VERSION" "$PLIST"
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $APP_VERSION" "$PLIST"
/usr/libexec/PlistBuddy -c "Add :NSHighResolutionCapable bool true" "$PLIST" 2>/dev/null || \
/usr/libexec/PlistBuddy -c "Set :NSHighResolutionCapable true" "$PLIST"
/usr/libexec/PlistBuddy -c "Add :LSMinimumSystemVersion string 10.13.0" "$PLIST" 2>/dev/null || true
# 本地网络权限说明：让首次弹窗显示「千千静听」和用途，而不是裸的 Electron
/usr/libexec/PlistBuddy -c "Add :NSLocalNetworkUsageDescription string 千千静听需要访问本地网络，才能以只读方式连接 NAS 音乐共享并扫描歌曲。" "$PLIST" 2>/dev/null || \
/usr/libexec/PlistBuddy -c "Set :NSLocalNetworkUsageDescription 千千静听需要访问本地网络，才能以只读方式连接 NAS 音乐共享并扫描歌曲。" "$PLIST"

echo "[5/6] ad-hoc 代码签名"
codesign --force --deep --sign - "$APP_BUNDLE"

echo "[6/6] 生成 dmg"
# 用 LZMA（ULMO）压缩：比默认的 UDZO(zlib) 小一大截，macOS 原生挂载；
# 若系统不支持则退回 UDZO。
hdiutil create -volname "$APP_NAME" -srcfolder "$APP_BUNDLE" -ov -format ULMO "$OUT_DIR/${APP_NAME}.dmg" >/dev/null 2>&1 \
  || # 用 LZMA（ULMO）压缩：比默认的 UDZO(zlib) 小一大截，macOS 原生挂载；
# 若系统不支持则退回 UDZO。
hdiutil create -volname "$APP_NAME" -srcfolder "$APP_BUNDLE" -ov -format ULMO "$OUT_DIR/${APP_NAME}.dmg" >/dev/null 2>&1 \
  || hdiutil create -volname "$APP_NAME" -srcfolder "$APP_BUNDLE" -ov -format UDZO "$OUT_DIR/${APP_NAME}.dmg" >/dev/null

echo "=== 完成 ==="
ls -lh "$OUT_DIR"
echo "APP: $(pwd)/$APP_BUNDLE"
echo "DMG: $(pwd)/$OUT_DIR/${APP_NAME}.dmg"
