# Pi Web

Pi Web 是基于 Pi Coding Agent 的浏览器工作台，支持独立项目、跨项目会话、文件处理和图片创作。模型和工具在运行服务的机器上执行。

[快速启动](#快速启动) · [使用工作台](#使用工作台) · [数据目录](#数据目录) · [如何部署](#如何部署) · [文档首页](docs/README.md) · [v1.0.0 发布记录](CHANGELOG.md)

> **首次启动前请限制网络访问。** 开发和生产命令默认监听 `0.0.0.0`。默认关闭登录，能访问页面的人可直接以管理员身份操作服务端文件。请先通过防火墙或受控入口限制访问。

## 快速启动

### 1. 安装依赖

准备 Node.js **22.19.0 或更新版本**、npm、Git 和 Bash。运行用户需要有应用目录和目标项目的访问权限。

```bash
git clone git@github.com:tianxieyangzhe/pi-web.git
cd pi-web
npm ci
```

`better-sqlite3` 等原生模块缺少匹配的预编译包时，Linux 还需要 `python3`、`make` 和 `g++`。

### 2. 配置模型

已有可用的 `~/.pi/agent/` 配置时，可直接进入下一步。首次配置时，在项目根目录复制示例。以下命令跳过已有文件。

```bash
test -e models.json || cp examples/pi/models.json models.json
test -e settings.json || cp examples/pi/settings.json settings.json
```

| 文件 | 需要核对的内容 |
| --- | --- |
| [models.json](examples/pi/models.json) | 替换示例地址、协议、模型 ID 和容量。`apiKey` 可以引用环境变量名 |
| [settings.json](examples/pi/settings.json) | `defaultProvider` 和 `defaultModel` 对应上述供应商与模型。`enabledModels` 要包含它 |

示例使用 `PI_EXAMPLE_API_KEY`。在启动服务的环境里设置实际值，或使用运行用户的 `~/.pi/agent/auth.json` 提供匹配的认证。

**两个配置文件只从同一目录读取。** 启动目录有任意一个文件时，另一个缺失就使用默认值。两个都没有时才查找 `~/.pi/agent/`。详见 [配置来源](docs/01-architecture.md#3-应用级-pi-配置来源)。

### 3. 启动并检查

在项目根目录选择一种运行方式。同一份数据只运行一个服务进程。

| 用途 | 命令 |
| --- | --- |
| 开发与热更新 | `npm run dev` |
| 本地生产运行 | `npm run build && npm start` |
| 查看开发服务内存 | 另开终端执行 `npm run memory` |

打开 <http://localhost:3000>，选择项目并新建会话。若默认模型不可用，先检查服务进程读取的配置目录、模型 ID 和认证。

### 可选配置

- **访客登录**　在 `settings.json` 中设置 `"hasGuest": true` 后重启。管理员账号和密码均为 `admin`，仍需限制网络访问。管理员可分配项目和工作区，同一时刻只允许一位访客在线。
- **图片模型**　把[图片模型示例](models.images.example.json)里的供应商条目合并到 `models.json` 的 `providers`，配置可用模型和认证。

## 使用工作台

| 想做什么 | 操作入口 |
| --- | --- |
| 在多个目录中工作 | 在[工作区](docs/06-workspace.md)添加成员目录，新建会话时选择主项目 |
| 上传或持续引用文件 | 本轮附件从输入框上传。持续引用从[文件预览](docs/19-files.md)添加 |
| 查看分支、压缩上下文、切换模型 | 打开[会话检查](docs/18-session-inspection.md)。工具和联网搜索也在这里按权限配置 |
| 调整助手 | 在项目或工作区设置中[整理、预览并保存](docs/14-system-prompt-tags.md)自定义内容。下轮生效 |
| 导出或派生会话 | 独立项目可在 Session 设置导出，派生仅提供 [API](docs/04-api.md#会话检查)。工作区暂不支持这两项 |
| 处理文档与图片 | 查看 [Office 工具](docs/10-tools-design.md)和[图片工作台](docs/08-image-workbench-design.md) |

## 数据目录

从固定目录运行服务，让进程工作目录与 `INIT_CWD` 一致。更换运行目录可能导致读取另一份数据库或找不到原有会话。

- `.data/` 保存 SQLite 数据库、Pi 会话、附件、引用、归档标记和打开时间。详见[目录清单](docs/02-data-model.md#运行数据目录)。
- `users/` 保存个人文件，`images/` 保存图片资源。更新程序时一起保留。
- 新库自动初始化。出现 `SCHEMA_INCOMPATIBLE` 时先核对版本和[兼容边界](docs/20-platform.md#数据库兼容)，不要删除旧库重新初始化。

## 桌面运行

已有便携包时，将整个 `PiWeb/` 解压到可写目录，保留启动器旁的 `server.js`、`release.json` 和运行资源。macOS 打开 `PiWeb.app`，Windows 打开 `PiWeb.exe`。首次使用时按上文配置模型。

桌面默认监听 `127.0.0.1:3000`，可用 `PI_WEB_PORT` 换端口。关闭窗口后等待服务退出再更新。平台依赖、签名要求和打包流程见 [15 桌面与发布](docs/15-packaging.md)。

## 如何部署

**当前发布受阻。** 打包脚本仍引用已删除的升级工具，影响新发布包和完整桌面包。可先用上面的源码生产方式运行。下方发布步骤适用于修复后，已有完整发布包可从上传步骤开始。详见[发布状态](docs/15-packaging.md#当前发布状态)。

使用 Linux 服务管理器可参考 [systemd 指南](scripts/systemd-guide.md)。以下以 Linux、固定目录 `/home/pi-web` 和 PM2 单进程部署为例。构建机和服务器应使用兼容的操作系统、架构与 Node.js 版本。

### 构建发布包

在源码目录安装完整依赖后执行：

```bash
npm ci
npm run release -- --without-node-modules
```

命令会重新构建到 `.next-release/`，并生成 `release/`，包含 `server.js`、生产编译产物、静态资源、运行资源和依赖清单。出现 `Release ready` 与 `Build ID` 后才表示打包完成。

使用 `--without-node-modules` 生成的包不含依赖，服务器需安装生产依赖。两种打包方式都排除用户数据、模型配置、认证及环境文件。

### 上传发布包

确认 `release/` 是准备部署的版本，记录 Build ID。将下例中的用户名和服务器地址替换为实际值。

```bash
node -p "require('./release/release.json').buildId"
tar -czf pi-web-release.tar.gz -C release .
scp pi-web-release.tar.gz 用户名@服务器IP:/tmp/
```

### 首次部署

在服务器上执行以下命令。仅无依赖包需要 `npm ci --omit=dev`。

```bash
mkdir -p /home/pi-web
cd /home/pi-web
tar -xzf /tmp/pi-web-release.tar.gz
# 仅无依赖包执行下一行
npm ci --omit=dev
npm install -g pm2
```

在 `/home/pi-web` 放置自己的 `models.json`、`settings.json`，并准备模型认证或环境变量。使用服务器上的运行用户启动：

```bash
cd /home/pi-web
NODE_ENV=production INIT_CWD=/home/pi-web HOSTNAME=127.0.0.1 PORT=3000 \
  pm2 start server.js --name pi-web --cwd /home/pi-web --time
pm2 save
```

在服务器上访问 `http://127.0.0.1:3000`。该示例只监听本机，远程访问请通过具备访问控制的反向代理。`pm2 save` 仅保存进程列表，开机启动需另行配置 `pm2 startup` 并按提示操作。

应用必须使用 **单个 fork 实例**，不要使用 PM2 cluster 或多个进程同时操作同一份数据。发布目录及 `INIT_CWD` 保持固定，确保配置、数据库和原生会话路径一致。

### 更新部署

先按上述步骤重新构建并上传发布包，再在服务器执行：

```bash
pm2 stop pi-web
cd /home/pi-web
tar -xzf /tmp/pi-web-release.tar.gz
node -p "require('./release.json').buildId"
```

确认 Build ID 与本次构建一致。原生模块 ABI 变化时先核对目标环境并重新准备兼容包。无依赖包的清单或锁文件变化、依赖不完整时，先执行 `npm ci --omit=dev`，然后重启：

```bash
pm2 restart pi-web
curl -f http://127.0.0.1:3000/login
```

更新只替换程序文件，保留 `.data/`、`users/`、`images/`、模型及认证配置和 `.env*` 文件，不删除数据库或 Pi 原生会话历史。历史数据库升级须单独审查和执行，不能用删除数据的方式适配新程序。

### 日常管理

```bash
pm2 status
pm2 logs pi-web --lines 100
pm2 restart pi-web
pm2 stop pi-web
```

修改环境变量后，使用 `pm2 restart pi-web --update-env`。部署及 PM2 管理应始终使用同一个运行用户。
