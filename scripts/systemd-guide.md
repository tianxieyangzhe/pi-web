# 使用 systemd 运行

适用 Linux + systemd。每个部署目录只运行一个实例，使用 Node.js >=22.19.0。独立发布包优先运行 `node server.js`，源码部署使用生产 `next start`。脚本不构建、不迁移数据库，也不自动启动服务。

## 准备

- **源码部署**　在应用目录使用运行服务的账号执行下方命令。构建需要完整依赖。
- **已有发布包**　确认 `server.js`、`scripts/systemd.cjs`、`scripts/start-systemd.sh` 及生产依赖齐全。无依赖包先执行 `npm ci --omit=dev`，无需重新构建。
- **新发布包**　当前打包流程仍引用已删除的文件，见[发布状态](../docs/15-packaging.md#当前发布状态)。

发布目录中请将下文的 `npm run systemd --` 换成 `node scripts/systemd.cjs`。源码构建命令如下。

```bash
cd /srv/ai-workspace
npm ci
npm run build
```

- 保持 `WorkingDirectory` 和 `INIT_CWD` 一致，保留 `.data/`、`users/`、`images/` 以及项目目录的访问权限。
- `models.json` 和 `settings.json` 共用一个来源目录。本地有任意一份就只读本地，两份都没有时才查服务账号的 `~/.pi/agent/`。
- 启动前限制网络访问。默认关闭登录，能访问服务的人会直接进入管理员工作台。

生产模型配置不依赖 `.env` 文件。模型使用 `models.json`、`settings.json` 与 Pi 原生认证来源；配置中显式引用环境变量时，通过服务环境提供。unit 不复制任何密钥。不加载交互式 shell 的 `.bashrc`/nvm，生成时固定当前 Node 的绝对路径及 PATH，升级 Node 后需重新生成 unit。

默认监听 `0.0.0.0:3000`（全部IPv4网卡），可从本机使用 `http://localhost:3000`，或从其他设备使用 `http://服务器IP:3000` 访问。用 `--host`、`--port` 指定本机地址与端口，例如 `--host 192.168.1.10`，IPv6可用 `--host ::`。远程连通还取决于宿主机防火墙、云安全组与路由配置。

## 用户服务（默认，不需要 sudo）

在运行用户的登录会话中执行：

```bash
npm run systemd -- render
npm run systemd -- install
systemctl --user enable --now ai-workspace.service
systemctl --user status ai-workspace.service
journalctl --user -u ai-workspace.service -f
```

安装路径：`${XDG_CONFIG_HOME:-~/.config}/systemd/user/ai-workspace.service`。安装只写 unit 并执行 `daemon-reload`。已有不同内容时默认拒绝覆盖；先 `render` 审查，再显式 `install --force`。不要用 sudo 安装用户服务。

需要退出登录后继续运行并随机器启动，由管理员为该用户启用 linger：

```bash
sudo loginctl enable-linger <用户名>
```

出现“Failed to connect to bus”时，使用该用户正常登录会话；确认用户 systemd manager 已运行，再安装。无需创建第二个应用实例。

## 系统服务

使用已存在的非 root 账号，例如 `aiworkspace`，并确保账号可读写应用及项目目录。用目标账号构建。安装时显式指定服务账号和 Node 路径：

```bash
node scripts/systemd.cjs render --system --user aiworkspace --node /usr/bin/node
sudo /usr/bin/node scripts/systemd.cjs install --system --user aiworkspace --node /usr/bin/node
sudo systemctl enable --now ai-workspace.service
sudo systemctl status ai-workspace.service
sudo journalctl -u ai-workspace.service -f
```

`/usr/bin/node` 必须满足版本要求；使用其他位置的 Node 时替换为实际绝对路径。系统服务从 `getent passwd` 读取服务账号 HOME，unit 放在 `/etc/systemd/system/`。选择用户服务或系统服务其中一种，避免同时启动。

## 自定义与升级

```bash
npm run systemd -- render --name my-workspace --port 3100 --host 0.0.0.0
npm run systemd -- install --name my-workspace --port 3100 --host 0.0.0.0
```

可用 `--app-dir /absolute/path` 指定安装位置（该位置须有完整项目与脚本）。默认是脚本所在仓库。路径含空格、`%`、`$` 时由生成器做 systemd 转义。

服务退出失败后等待 5 秒重启；60 秒内最多 5 次启动。缺构建或配置错误时先看 journal，修复后执行 `systemctl --user reset-failed ai-workspace` 再启动。日志由 journald 管理。停止时 SIGTERM 发给 Node 及其工具进程，最多等待 120 秒；不承诺强制停机时正在执行的模型请求成功结束，重新连接后先核对会话历史和工具副作用，避免重复发送。

下方命令仅适用于源码部署。更新已有发布包时，在停止服务后替换程序文件，按包类型准备依赖，再启动。

源码升级时先停止服务，再更新依赖和构建，最后启动，避免在运行中覆盖 `.next`：

```bash
systemctl --user stop ai-workspace.service
npm ci
npm run build
systemctl --user start ai-workspace.service
```

系统服务使用相应的 `sudo systemctl` 命令。构建不等于数据库迁移授权；历史库不兼容时保留原库，按[兼容边界](../docs/20-platform.md#数据库兼容)单独处理。脚本不会自动修改历史数据。

移除用户服务只移除 unit，保留应用与全部数据：

```bash
systemctl --user disable --now ai-workspace.service
rm "${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/ai-workspace.service"
systemctl --user daemon-reload
```

当前交付只做脚本与受控测试；实际 Linux 上的 unit 校验、启动、停止、开机自启和模型请求需要在部署机验收。
