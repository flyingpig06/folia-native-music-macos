# Folia Native Music for macOS

> [!IMPORTANT]
> **本仓库已归档，不再维护。** 请改用 [mac-music-follow](https://github.com/flyingpig06/mac-music-follow)，它是可以直接安装的 Folia 模组，不需要改装应用，已收录进 Awesome-Folia。这里保留早期原型的代码和复测记录，供 [Folia #1475](https://github.com/chthollyphile/folia-major/issues/1475) 的讨论参考。
>
> **Archived and no longer maintained.** Use [mac-music-follow](https://github.com/flyingpig06/mac-music-follow) instead, an installable Folia mod that does not require patching the app.

这个非官方原型让 macOS「音乐」负责播放和歌曲过渡，Folia 显示当前专辑图、歌词和进度。原型基于 Apple Silicon 版 Folia 0.8.2，供 [Folia #1475](https://github.com/chthollyphile/folia-major/issues/1475) 讨论与复测。

## 快速开始

需要 macOS、Xcode 命令行工具、带 `node_api.h` 的 Node.js（本机验证使用 v24）和已安装在 `/Applications/Folia.app` 的匹配版本。请在全新、可写的仓库副本中执行。先退出 Folia，并确认仓库根目录没有同名的 `Folia Native.app`。构建脚本会写入该位置，已有同名副本可能被覆盖。不要在包含不可信文件或符号链接的目录中运行。

```sh
node --test NativeKit/test.cjs
node NativeKit/build.cjs
open "Folia Native.app"
```

构建脚本依赖特定安装包的文件哈希，遇到版本不匹配请停止。生成的副本与原版共用登录和偏好设置，不能同时运行。副本没有独立签名或公证。仓库不分发 Folia 应用本体。

打开菜单栏「原生音乐 → 播放原生歌单…」，或在「音乐」中先播放，再回到 Folia 按 ⇧⌘M。过渡方式由系统控制。普通单曲点播不保证过渡。详见[使用说明](使用说明.md)。

## 原生模式与已知问题

在「设置 → 播放控制 → 声音与设备」中可切换「Apple Music · 原生模式」和「自动恢复上次跟随」，开关与菜单栏同步。启动时先核对「音乐」的当前曲目，再显示跟随内容。新版还优化了封面缓存、多歌手歌词匹配和后台状态查询。

跟随时，右下角「播放列表」和 ⌘P 显示「音乐」的实际待播清单，可切歌或插播。插播结果不明确时，Folia 只读取核对，不会自动重试。打开面板不会自动展开「音乐」的清单。详见[使用说明](使用说明.md)。

**已知问题** 在使用者的这台 Mac 上，原生跟随期间每次「音乐」App 卡死，Folia 都会跟着卡死。此问题仍未解决。待播清单的读写已加短超时，但未在真实卡死场景下验证。待播清单的插播、菜单收起和展开开关目前只有模拟测试，尚未在真实「音乐」上复测。下文的自动恢复适用于跟随断联，未验证能从应用卡死中恢复。

## 断联与恢复

重启后若「音乐」继续播放，Folia 却停在旧曲 00:00，请查看「原生音乐 → 自动恢复上次跟随」。勾选后，已建立过原生跟随的会话可以自动接回正在播放的队列。⇧⌘M 可立即手动同步。详见[原因、修复与复测步骤](RECONNECT.md)。

## 权限与数据

原生控制需要 macOS 自动化权限。待播清单同步还需要辅助功能权限（macOS 27 中文界面显示为「设备控制和数据访问」），只查询 com.apple.Music 的窗口与待播清单。原型会在本机读取曲库元数据、播放进度和专辑图，使用歌名与艺人向 Apple Music 查询目录信息，保留 Folia 原有歌词服务。本机无法匹配时，普通点播可能回退到网页播放器。不要在公开反馈中附上凭据、个人资料或未经检查的日志。

[GitHub 讨论](https://github.com/chthollyphile/folia-major/issues/1475) · [核对的主线版本](https://github.com/chthollyphile/folia-major/tree/24c9405b9cbbbcff4daca2f1452387387de5f1c0)

## 给维护者的复测方法

在上述主线版本的仓库根目录运行以下命令，把补丁路径换成实际位置。补丁只增加 macOS 手动验证脚本并补充说明，不改应用行为。

```sh
git apply --check /path/to/1475-native-queue-probe.patch
git apply /path/to/1475-native-queue-probe.patch
osascript -l JavaScript test/manual/appleMusic/macos/nativeQueueProbe.js 60
```

「音乐」中播放歌单时，观察两首歌交接前后的进度。脚本不会选择曲目或改播放状态。本机 98 个采样点里有一次曲目标识变化。

| 连续读数 | 播放进度 | 曲长 | 有插图条目 |
|---|---:|---:|---|
| 上一首 | 289.197 秒 | 292.387 秒 | 是 |
| 下一首 | 3.536 秒 | 270.067 秒 | 是 |

接管时从原生播放器返回的实际位置对齐歌词。以上读数无法识别混音算法。原型验证过封面实际显示和歌词跟随，独立脚本只验证时间与插图条目。

## 本地参考实现

按使用者提供的信息，原型使用 GPT-6.3 Astra 构建。NativeKit 保存本机 0.8.2 版本的原型源文件，使用说明见同目录下的《使用说明》。未包含用户资料、音乐文件、调试日志、应用安装包或登录信息。原型依赖本机已安装的特定版本，构建脚本会写入同级 Folia Native.app，仅在空目录复现。请勿直接把构建脚本作为主线改动提交。

- music.js 与 artwork.cjs 通过本机 Apple Events 获取播放状态和原生封面。router.cjs 处理原生跟随、本机点播以及网页回退。
- menu.cjs 和 follow.js 负责原型菜单、曲目匹配与交接。renderer.js 负责设置页、启动时的曲目显示和查询间隔。build.cjs 将原型接入已安装的特定版本副本。
- 可用 Node.js 执行 `node --test NativeKit/test.cjs`，复测版本匹配、自然换歌、播放控制、预排歌曲交接和网页路径。

## 待维护者确认

若采用音源方案，建议把系统调用限定在 sources/appleMusic 内，用现有 Folium RPC 交接，通过统一播放接口扩展可选的外部队列跟随能力。主线 src/services/onlineMusic/externalPlayback.ts 目前对未知曲目会执行暂停，不能直接移除这条保护。只有明确启用跟随时才接管新曲，须防止过期的封面、歌词或状态覆盖新歌。若采用舞台模式，可沿用 Now Playing 的元数据与时间同步协议，另议控制入口。两种方案都应保留网页路径及权限拒绝时的退出方式。

本仓库公开原型源码和独立验证补丁，尚未向上游提交 PR。主线完整集成、人工审查、跨平台回归与全仓检查尚未完成。稀疏检出的环境没有安装 tsc、Vitest 及完整 Dedicatus 工具链。
