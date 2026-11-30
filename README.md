# Pi Web

正式版本：**v1.0.0**。版本内容与验证范围见 [发布说明](CHANGELOG.md)。

Pi Web 是基于 Pi Coding Agent 的网页 AI 工作台，用于在浏览器中管理项目、跨项目工作区和 AI 会话，完成代码开发、文件处理及图片创作。服务运行在本机或服务器上，模型调用和工具执行使用服务端的配置、网络与文件系统。

## 功能

- **项目与工作区**：管理独立项目，将多个项目组合为工作区，在项目或工作区内创建会话。
- **AI 会话**：流式对话、模型与思考等级切换、停止生成、附件与持续参考文件；支持会话排序和归档。
- **会话历史与上下文**：查看完整会话树和分支、定位历史节点、派生与导出会话；查看上下文用量，手动压缩或清空后续对话上下文。
- **文件工具**：浏览项目和个人文件，上传、下载及预览文件；通过 AI 读写代码，处理 Word、Excel 和 PDF 文档。
- **助手与项目规则**：自定义助手系统提示词、通过对话修订提示词，以及分析项目并生成项目规则。
- **联网能力**：供应商内置搜索，或应用端网页搜索与正文抓取。
- **图片工作台**：使用图片模型生成、编辑和管理图片。
- **访客访问**：可选启用登录，由管理员分配访客可用项目和工作区；访客会话独立，项目文件只读，当前会话附件可编辑，同一时间仅允许一位访客在线。

## 如何启动

### 环境与安装

需要 Node.js **22.19.0 或以上**、npm、Git、Bash，以及可用的模型配置和认证。应用按单服务进程运行，运行用户需要具备应用目录和目标项目的访问权限。

```bash
git clone git@github.com:tianxieyangzhe/pi-web.git
cd pi-web
npm ci
```

`better-sqlite3` 等依赖包含原生模块；没有匹配的预编译包时，Linux 需要安装 `python3`、`make` 和 `g++`。

### 配置模型

从项目根目录启动，将 `models.json` 和 `settings.json` 放在该目录。全新安装可复制示例后修改，已有配置不要覆盖：

```bash
cp examples/pi/models.json models.json
cp examples/pi/settings.json settings.json
```

- `models.json`：供应商、API 地址、协议、模型 ID 和模型参数。
- `settings.json`：默认供应商、默认模型、可选模型范围及访客模式开关。
- 两个文件共用同一个来源目录：**启动目录中存在任意一个文件，就只使用启动目录**；两者均不存在时才使用 `~/.pi/agent/`。选定目录中缺少的文件使用缺省值，不单独回退。
- 认证使用运行用户的 `~/.pi/agent/auth.json`，或在模型配置中引用环境变量。模型配置不依赖 `.env` 文件。

示例中的 API Key 环境变量可在启动前设置：

```bash
export PI_EXAMPLE_API_KEY='替换为实际 API Key'
```

图片工作台同样读取 `models.json`。需要图片功能时，将 [图片模型示例](models.images.example.json) 中的供应商条目合并到 `providers`，填写实际可用的模型和认证。

`settings.json` 中 `has_guest` 缺省为 `false`，直接进入管理员工作台；设为 `true` 后启用登录和访客权限，修改后需要重启。管理员账号和密码均为 `admin`。对外提供服务时，应在反向代理或网络入口配置访问控制。

### 开发运行

```bash
npm run dev
```

访问 <http://localhost:3000>，其他设备可访问 `http://服务器IP:3000`。默认监听 `0.0.0.0:3000`，开发模式开启热更新，首次访问路由需要编译。

需要查看开发服务进程的内存占用时执行：

```bash
npm run memory
```

### 本地生产运行

```bash
npm run build
npm start
```

日常使用和性能体验建议使用生产模式。开发模式的编译缓存、热更新和源码映射会增加内存占用。

新安装首次访问相关 API 时会初始化 `.data/ai-workspace-v5.sqlite`。已有数据库不兼容时会报告错误，不自动清库或迁移；历史数据升级参见 [数据库迁移指南](scripts/current-schema-migration-guide.md)。

## 如何部署

以下以 Linux、固定目录 `/home/pi-web` 和 PM2 单进程部署为例。构建机和服务器应使用兼容的操作系统、架构与 Node.js 版本。

### 构建发布包

在源码目录安装完整依赖后执行：

```bash
npm ci
npm run release -- --without-node-modules
```

命令会重新构建到 `.next-release/`，并生成 `release/`，包含 `server.js`、生产编译产物、静态资源、运行资源和依赖清单。出现 `Release ready` 与 `Build ID` 后才表示打包完成。

发布包不包含 `node_modules`、用户数据、助手目录、模型配置、认证及环境文件。上传前记录 Build ID：

```bash
node -p "require('./release/release.json').buildId"
tar -czf pi-web-release.tar.gz -C release .
scp pi-web-release.tar.gz 用户名@服务器IP:/tmp/
```

### 首次部署

在服务器上执行：

```bash
mkdir -p /home/pi-web
cd /home/pi-web
tar -xzf /tmp/pi-web-release.tar.gz
npm ci --omit=dev
npm install -g pm2
```

在 `/home/pi-web` 放置自己的 `models.json`、`settings.json`，并准备模型认证或环境变量。使用服务器上的运行用户启动：

```bash
cd /home/pi-web
NODE_ENV=production INIT_CWD=/home/pi-web HOSTNAME=0.0.0.0 PORT=3000 \
  pm2 start server.js --name pi-web --cwd /home/pi-web --time
pm2 save
```

访问 `http://服务器IP:3000`。防火墙、反向代理及访问控制按部署环境配置。`pm2 save` 仅保存进程列表，开机启动需另行配置 `pm2 startup` 并按提示操作。

应用必须使用 **单个 fork 实例**，不要使用 PM2 cluster 或多个进程同时操作同一份数据。发布目录及 `INIT_CWD` 保持固定，确保配置、数据库和原生会话路径一致。

### 更新部署

先按上述步骤重新构建并上传发布包，再在服务器执行：

```bash
pm2 stop pi-web
cd /home/pi-web
tar -xzf /tmp/pi-web-release.tar.gz
node -p "require('./release.json').buildId"
```

确认 Build ID 与本次构建一致。依赖清单或锁文件变化、依赖不完整或 Node ABI 变化时，先执行 `npm ci --omit=dev`，然后重启：

```bash
pm2 restart pi-web
curl -f http://127.0.0.1:3000/login
```

更新只替换程序文件，保留 `.data/`、`users/`、`agents/`、模型及认证配置和 `.env*` 文件，不删除数据库或 Pi 原生会话历史。历史数据库升级须单独审查和执行，不能用删除数据的方式适配新程序。

### 日常管理

```bash
pm2 status
pm2 logs pi-web --lines 100
pm2 restart pi-web
pm2 stop pi-web
```

修改环境变量后，使用 `pm2 restart pi-web --update-env`。部署及 PM2 管理应始终使用同一个运行用户。
