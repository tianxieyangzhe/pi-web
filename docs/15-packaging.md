# 15｜独立发布与桌面打包

发布目录、桌面启动器和便携包分别验收。交付物不包含用户数据库或会话历史。

[独立发布](#独立发布) · [桌面启动器](#桌面启动器) · [便携包](#便携包)

## 当前发布状态

**生成新发布目录受阻。** [复制清单](../scripts/package-release.cjs)仍包含 6 个已移除的文件，包括图片结构和版本的预检、升级脚本，以及用户和访客会话升级脚本。复制到缺失文件时会报 `ENOENT`。

| 入口 | 影响 |
| --- | --- |
| `npm run release` 及无依赖模式 | 都经过同一复制步骤 |
| macOS 完整 ZIP、Windows 手工组装 | 都依赖新发布目录 |
| 源码构建与启动、单独编译启动器、macOS `--runtime-only` | 不执行该复制步骤，仍需分别验证 |

修复后核对 `scripts/` 仅交付 `start-systemd.sh` 和 `systemd.cjs`。运行所需的 SQL 继续放在 `runtime/database/`。下文是交付流程与历史证据，本次仅静态核对。

## 功能与验收标准

### 独立发布

`OPS-006/007` · **当前受阻**

- 核对运行资源、构建隔离和交付目录。
- 发布失败保留旧包，交付物排除用户库和历史文件。

### 桌面启动器

`OPS-008` · **分平台验收**

- 启动后核对窗口、单实例和端口冲突处理。
- 正常退出后可以再次启动。

### 便携包

`OPS-009/010` · **完整包受阻**

- 在目标平台解压，验证启动、配置来源、工具和退出。
- 只完成交叉组装时，目标机运行仍待验证。

## 实现与验证入口

<details>
<summary>代码与接口测试</summary>

- [scripts/release.cjs](../scripts/release.cjs)
- [scripts/package-release.cjs](../scripts/package-release.cjs)
- [scripts/portable/](../scripts/portable/)
- [launcher/](../launcher/)


本文维护 Pi Web 独立发布目录、桌面启动器和便携 ZIP 的功能、流程与验收。服务器部署步骤见 [README](../README.md#如何部署)，应用配置来源见 [01 架构](01-architecture.md)。打包不新增业务模型、数据库表、HTTP API 或 Pi Session，不调用 Pi、不迁移历史数据、不启停用户服务。

</details>

[功能目录](05-requirements.md) · [数据库模型](02-data-model.md) · [交互模型](03-interaction-logic.md) · [API](04-api.md) · [页面](21-ui-layout.md)

## 1. 选择交付物

<details>
<summary>展开详细规则</summary>

- 在项目根目录执行命令。准备项目锁定的依赖和兼容的 Node.js，编译桌面启动器还需 Go 1.26 或更新版本。
- 下表中的环境变量写法适用于 macOS 和 Linux shell。

| 交付物 | 命令或流程 | 结果 |
| --- | --- | --- |
| 含生产依赖的服务端目录 | `npm run release` | `release/`，运行端提供兼容的 Node.js |
| 在服务器安装依赖的目录 | `npm run release -- --without-node-modules` | `release/`，运行前执行 `npm ci --omit=dev` |
| 指定新目录 | `npm run release -- release-new` | `release-new/`，目标须尚不存在 |
| 单独更新桌面入口 | `npm run package:launcher` | `dist/launcher/<GOOS>-<GOARCH>/desktop/`，需与业务发布目录配套 |
| macOS 完整 ZIP | `npm run package:mac` | `dist/mac-<arch>/PiWeb-mac-<arch>-<buildId>.zip` |
| 仅准备 macOS Node.js | `npm run package:mac -- --runtime-only` | `dist/mac-<arch>/` 下的官方运行时与许可 |
| Windows x64 完整 ZIP | 按第 5 节手工组装 | `dist/windows-x64/PiWeb-windows-x64-<buildId>.zip` |

- 常规构建保留 `dist/` 中的其他产物。
- 清空整个 `dist/` 仅按当次明确要求执行，先核对路径及已解压目录中的配置和运行数据。
- 交付 ZIP 时保留压缩状态，由使用者解压到可写的固定位置，保留整个 `PiWeb/` 目录。

</details>

## 2. 生成独立发布目录（OPS-006、OPS-007）

<details>
<summary>展开详细规则</summary>

1. [release.cjs](../scripts/release.cjs) 获取根目录 `.release.lock`，校验输出位置。
   - 已有默认 `release/` 须为可识别的纯发布目录。
   - 遇到并发发布、符号链接、运行数据、配置或已存在的自定义目标时停止，保留原目录。
   - 遇到残留锁先确认没有发布进程。
2. 校验并清空旧 `.next-release/` 及缓存，拒绝非目录、符号链接和含运行数据或配置的构建目录。
   - 固定使用 `.next-release/` 全量生产构建，忽略继承的 `AI_WORKSPACE_BUILD_DIR`，保留开发目录 `.next/`。
   - 生产构建阶段数据库仅使用进程内临时库。
3. [package-release.cjs](../scripts/package-release.cjs) 将 Next standalone、`server.js`、编译结果、静态资源、`public/`、数据库 SQL、Office 运行资源及部署脚本复制到暂存目录。
   - 默认附带追踪到的生产依赖。
   - 选择无依赖模式时携带原始 `package.json` 和 `package-lock.json`。
   - 直接调用底层复制脚本只使用现有构建，不校验源码新鲜度，也不覆盖目标。
4. 生成 `RUN.txt` 和 `release.json`。
   - 后者记录 `generatedAt`、`dependencies`、`platform`、`arch`、`node`、`nodeModulesABI` 和 `buildId`。
   - 核对 `buildId` 与 `.next-release/BUILD_ID` 一致后才切换目录。
   - 已有默认包临时改名为 `release-previous-<唯一标识>`，切换失败时恢复，成功后删除旧包。
   - 清理失败报告残留路径，不扫描其他备份。发布结束释放锁。
5. 以 `Release ready` 和 `Build ID` 核对实际输出。
   - 服务端从发布根运行 `node server.js`，保持 `cwd` 和 `INIT_CWD` 一致。
   - 使用自定义目录时，压缩、上传、部署和进程工作目录都应指向同一份产物。
   - Build ID 标识构建版本，部署后还需核对实际运行的脚本和进程目录。

- 原生依赖须匹配目标操作系统、架构和 Node 模块 ABI。
- 无依赖模式可在目标机安装生产依赖，仍需验证编译产物与目标系统兼容。
- 桌面便携包使用含依赖模式。

</details>

## 3. 桌面入口与运行行为（OPS-008）

<details>
<summary>展开详细规则</summary>

- [package-launcher.cjs](../scripts/portable/package-launcher.cjs) 编译 [Go / Wails v2 启动器](../launcher/)。
- 可以通过 `PI_WEB_NODE_BINARY` 指定要复制的目标平台 Node 可执行文件，未指定时仅编译入口，已有输出目录不会自动清空。
- 组装时从新暂存目录开始，避免沿用旧运行时。

| 平台 | `PiWeb/` 下的入口 | 运行条件 |
| --- | --- | --- |
| macOS | `PiWeb.app` | 系统 WKWebView，保留完整应用包 |
| Windows | `PiWeb.exe` | 已安装 WebView2 或在 `runtime/webview2/` 放置完整固定版运行时，启动器不会自动下载 |
| Linux | `PiWeb` | 本机编译需 GTK 3、WebKitGTK 4.1 及开发包，使用 4.0 时设 `PI_WEB_WEBKIT=4.0` |

- 入口与 `server.js`、`release.json` 同级。
- Node 放在 `runtime/node/node`，Windows 使用 `runtime/node/node.exe`。
- 工具放在 `runtime/bin/`，保留运行时和工具许可。
- Git、Python 和项目所需的开发工具按需使用宿主环境。

- **启动**。发布根作为 `cwd` 和 `INIT_CWD`，macOS 取 `.app` 的父目录。
  - 桌面进程检查平台、架构和模块 ABI，优先使用包内 Node 和工具。
  - 窗口和服务并行启动，加载页及服务就绪后进入本机页面，沿用同源 HTTP API 和 SSE，无 Go 业务绑定。
- **实例与端口**。同一目录只运行一个启动器，重复打开请求唤起原窗口。
  - 默认监听 `127.0.0.1:3000`，可通过 `PI_WEB_PORT` 换端口。
  - 端口被占用时报告错误。不要让 PM2、systemd 与桌面入口同时管理同一份数据。
- **退出与诊断**。命令行可向启动器传入 `status` 或 `stop`，macOS 使用 `./PiWeb.app/Contents/MacOS/PiWeb`。
  - 关闭窗口通过子进程标准输入通知 Node 结束 SSE 并请求 Next 清理，普通请求可收尾，超过 15 秒强制结束所属子进程。无托盘常驻。
  - `.piweb-server.log` 每次启动覆盖，记录服务就绪和退出耗时。
  - Windows WebView2 数据位于 `.data/webview2/`。
- **更新**。等待窗口和子进程退出，保留固定目录、配置、`.data` 和原生会话路径。
  - 只更新启动器时替换对应平台入口。
  - 数据库兼容与迁移按各自模型文档处理。

</details>

## 4. macOS 便携包（OPS-009）

<details>
<summary>展开详细规则</summary>

- 在装有 Xcode Command Line Tools 的 macOS arm64 或 x64 构建机执行 `npm run package:mac`。
- 产物架构跟随构建机 Node.js 架构。

1. [package-mac.cjs](../scripts/portable/package-mac.cjs) 下载同版本、同架构的官方 Node.js，校验 SHA-256、版本、架构、ABI 和动态库依赖，保留许可证。
   - `--runtime-only` 到此结束，已有同名运行时须内容一致。
2. 编译启动器，在独立暂存目录生成全新 `PiWeb/` 发布目录，放入 `PiWeb.app`，执行严格签名校验。
   - 当前为本地临时签名，公开分发还需正式签名、公证及跨机器 Gatekeeper 验证。
3. [mac-tools.cjs](../scripts/portable/mac-tools.cjs) 准备 `rg`、`fd`、许可和 `skills/README.md`。
   - 核对 Next、SQLite、Node、许可及服务入口，写入使用说明。
4. 使用 `ditto` 保留 `PiWeb/` 顶层目录，按 Build ID 命名 ZIP。
   - 同名文件已存在时停止，结束后清理本次暂存目录。
   - 使用者解压后双击 `PiWeb.app`，无需另装 Node、npm、Go、Homebrew 或 PM2。

</details>

## 5. Windows x64 便携包（OPS-010）

<details>
<summary>展开详细规则</summary>

- 当前仓库提供 Windows 启动器编译命令。
- 完整 ZIP 采用下列手工流程，尚无 `npm run package:windows`。
- Go 的 `windows/amd64` 对应 Node 的 `win32/x64`。

```sh
GOOS=windows GOARCH=amd64 npm run package:launcher
stage=$(mktemp -d "$PWD/dist/.win.XXXXXX")
npm run release -- "$stage/PiWeb"
```

以上命令在 macOS 上生成 Windows 启动器和含构建机依赖的暂存目录。每步成功后再继续组装。

1. 将 `dist/launcher/windows-amd64/desktop/PiWeb.exe` 放入暂存的 `PiWeb/`。
   - 从 Node 官方对应版本的 `win-x64/` 获取 `node.exe`，按 `SHASUMS256.txt` 校验，连同许可放入 `runtime/node/`。
2. 检查本次依赖树。
   - 按锁文件版本和 `integrity` 准备 `@img/sharp-win32-x64`（含 DLL）与 `@napi-rs/canvas-win32-x64-msvc`，保留 `better-sqlite3/prebuilds/win32-x64.node`。
   - 移除暂存副本内不适用的原生包和误追踪的旧 `dist/`。
   - 依赖变化时重新核对所有 `.node`、DLL 和可执行文件的目标架构。
3. 将校验过来源及摘要的 `rg.exe`、`fd.exe` 和许可放入 `runtime/bin/`。
   - 本次采用 `@vscode/ripgrep-win32-x64` 1.18.0 和 fd 10.5.2 的 `x86_64-pc-windows-msvc` 发行版。
4. 核对目标 Node 版本和 ABI，确认原生依赖已替换后，将暂存 `release.json` 的 `platform`、`arch` 分别设为 `win32`、`x64`，保留本次 Build ID。
   - 仅修改元数据无法转换二进制。
   - 更新 `RUN.txt`，写明可写目录、WebView2 和 `PiWeb.exe` 启动方式。
5. 按第 6 节检查暂存目录。
   - 以 `PiWeb/` 为唯一顶层目录生成 ZIP，核对后放入 `dist/windows-x64/`，清理本次暂存副本。
   - 交付时注明是否经过 Windows 实机启动验证。

</details>

## 6. 配置与交付范围

<details>
<summary>展开详细规则</summary>

- **默认包不携带个人配置。** 不复制构建机全局目录。
- 核对成品中没有用户数据库、`.data/`、`users/`、`agents/`、认证文件、环境文件、个人会话或意外嵌套的旧发布包。
- 根目录不含个人 `models.json`、`settings.json`。
- `examples/pi/` 下的示例可保留。
- 运行时从应用配置根读取文件，任一文件存在时仅使用该目录，两者都不存在时才按 [01 的配置来源规则](01-architecture.md) 查找运行用户的全局配置。

- **一次性例外仅适用于 Windows 构建 `7OZoXGuu6Mu2Ekv4b-J61`。** 该次在最终压缩前，将构建机 `~/.pi/agent/models.json` 和 `~/.pi/agent/settings.json` 原样复制到暂存的 `PiWeb.exe` 同级，核对副本和 ZIP 条目，未复制 `auth.json`。
- 该 ZIP 可能包含密钥，仅供本人使用。
- 配置文件留在该包内，后续构建不继承此次授权。
- 不得将这一步加入默认脚本、项目配置或模板，也不要在日志中输出配置正文。

</details>

## 7. 验收与现状

<details>
<summary>历史构建结果与待验范围</summary>

| 需求 | 验收要点 | 已有证据与待验项 |
| --- | --- | --- |
| OPS-006 | 独立目录含运行资源，依赖模式正确，无用户数据，可脱离源码启动 | 本机独立目录已验证，服务器安装依赖及 Ubuntu 实机待验 |
| OPS-007 | 重建与开发目录隔离，成功切换，拒绝危险覆盖，失败可恢复 | 已验证重复构建、清理和替换，切换失败恢复与旧包清理失败分支待验 |
| OPS-008 | 本机窗口、单实例、端口错误、SSE 退出和 `status`、`stop` 可用 | macOS arm64 和 Windows amd64 启动器构建通过，Linux 构建及完整桌面交互待验 |
| OPS-009 | ZIP 保留目录、运行时、工具和许可，解压后可启动和退出 | macOS arm64 `SKSmdrO8CGYqdWrGYobNT` 已生成并核对目录，未解压实测该包。<br>早期独立副本的服务验收见 [20](20-platform.md#历史提交核对与验证记录)，真实窗口和跨机器待验 |
| OPS-010 | Windows x64 ZIP 包含匹配的 Node、原生依赖和工具，配置符合本次交付范围，可在 WebView2 中运行 | `7OZoXGuu6Mu2Ekv4b-J61` 已在 macOS 交叉组装，核对 PE 架构、下载摘要、两份配置和 ZIP 目录。<br>未附带固定版 WebView2 或 macOS 包的 `skills/README.md`，Windows 启动、模型加载、工具及退出待验 |

- 交付前记录平台、架构、文件路径、大小和 Build ID。
- 仅核对 ZIP 目录时可使用 `unzip -Z1 <文件路径>`，不展开成品。
- 实机验收另行记录操作系统、启动结果、重复打开、退出后端口释放及配置来源，不记录密钥。
- 构建通过和目录核对不能代替目标机器运行验收。

</details>
