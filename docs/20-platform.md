# 20｜运行维护与数据升级

新库按当前结构初始化。旧库不兼容时停止写入，历史迁移授权不延续。

[开发与部署](#开发与部署) · [运行依赖与编译](#运行依赖与编译) · [数据库兼容](#数据库兼容) · [退役行为](#退役行为) · [共用界面规则](#共用界面规则)

**待验范围**　运行依赖、编译环境和浏览器交互。

## 功能与验收标准

未单独标注的项目均待复验。

### 开发与部署

`OPS-001/002/003/004/005`

- 分别核对 systemd 服务、监听地址、构建环境和开发资源加载。
- 平台相关结果注明验证环境。

### 运行依赖与编译

`SDK-001、NFR-001/013、PERF-002、UI-013` · **待环境验证**

- 对照依赖锁核验 SDK 版本。开发清单读写不出现残缺 JSON。
- 构建、浏览器和真实模型的结果分别记录。

### 数据库兼容

`NFR-011/012、DBUP-001/002、SREM-003`

- 新库按[当前模型](02-data-model.md#存储总览)初始化。已有库不自动迁移，结构不兼容时阻止相关写入。
- 遇到 `SCHEMA_INCOMPATIBLE` 时先核对运行目录、应用版本和受影响的表。保留原库，按环境单独审查。仓库不再提供旧版本的升级命令。
- 历史升级记录不授权再次执行迁移。

### 退役行为

`SREM-001/002、BOT-REMOVE-001、ROUTE-CLEAN-001、OPERATION-JOURNAL-REMOVE-001`

- 确认应用记忆总结、Bot 调度和操作日志门禁均已退役。
- 旧 `recover` 不再执行，`restore` 仍按原生身份恢复会话。

### 共用界面规则

`FORM-001、BUTTON-001、HOVER-001、NAV-002、UI-055` · **待浏览器验收**

- 设置表单与导航复用共享控件，提示和焦点符合页面规范。
- 窄屏不遮挡操作，错误信息可以完整查看。

## 实现与验证入口

<details>
<summary>代码与接口测试</summary>

- [package.json](../package.json)
- [src/infrastructure/database/database.server.ts](../src/infrastructure/database/database.server.ts)
- [src/infrastructure/database/schema.server.ts](../src/infrastructure/database/schema.server.ts)
- [scripts/systemd-guide.md](../scripts/systemd-guide.md)

可用于核对接口的现有文件（本轮未执行）

- [project-journal-retirement-api.test.cjs](../tests/project-journal-retirement-api.test.cjs)
- [model-request-failure-api.test.cjs](../tests/model-request-failure-api.test.cjs)

</details>

[功能目录](05-requirements.md) · [数据库模型](02-data-model.md) · [交互模型](03-interaction-logic.md) · [API](04-api.md) · [页面](21-ui-layout.md)

## 维护边界

| 任务 | 当前入口 |
| --- | --- |
| 本地开发与内存观察 | `npm run dev`、`npm run memory` |
| 源码日常运行（OPS-001） | `npm run serve` 先构建再启动，构建失败不启动。切换会话复用预编译路由，源码与依赖未变时可直接 `npm start`。开发热更新仍用 `npm run dev`。 |
| Linux 服务 | [systemd 指南](../scripts/systemd-guide.md) |
| 独立发布与桌面包 | [打包与阻塞说明](15-packaging.md#当前发布状态) |
| 判断文件用途 | [运行数据目录](02-data-model.md#运行数据目录) |

<details>
<summary>展开详细规则</summary>

- SDK-001 当前依赖声明为 `@earendil-works/pi-coding-agent` 的 `^1.10.0`，[锁文件](../package-lock.json)固定为 1.10.0，Pi AI 和 Agent Core 同版本。
- 旧版本号只用于迁移和适配记录。
- 空库与已有库分别核对 [模型总览](02-data-model.md)。
- 独立发布和平台验收由 [15](15-packaging.md) 维护。

以下历史阶段的表数、执行授权、路径和验证结果均不代表当前环境状态。

</details>

## 逐项条件与既有记录

<details>
<summary>验收细节与记录</summary>

以下保留需求细节及当时的验证范围。历史状态不代表当前版本已通过。

**PERF-002**

- 按用户最新要求恢复Next默认开发编译缓存/代数/并行度/页面保留策略，优先API增量编译速度。
- 当前规则唯一见01 PERF-002。
- 保留HMR、生产专属依赖追踪和开发服务端外置。
- 用户已授权改完后重启本地开发服务并查看效果。
- 不清缓存/数据库，不迁移或部署213。

**状态**

- 配置恢复已核对并按授权重启，Ready 178ms，首次login/auth-session编译约3.2s/596ms，暖请求HTTP200约67ms/5ms。
- 配置/语法/差异检查通过，无新增测试或生产构建。
- 真实修改后的API增量编译与内存待观察，不以暖请求证明HMR性能。

</details>

## HOVER-001｜悬停触发范围

<details>
<summary>展开详细规则</summary>

**验收**

- 带提示的共享按钮与项目文字容器整块触发，包含省略号及行内留白。
- 禁用按钮提示可触发且不能执行操作，独立子提示保持自身文案。
- 发送按钮旁的快捷键/状态文字整段触发完整提示，提示内容与文字同步。
- 输入正文区、发送和停止按钮不设置提示。
- 全局HoverHints接管现有文本title，移入即显示，无等待定时器。
- 覆盖动态节点及键盘聚焦，提示保留完整文本，popover顶层显示不挡操作，点击/滚动/移出/失焦关闭。
- iframe的可访问title不接管。
- 复用Button与既有元素，仅改投影，无模型/API变化。

**状态**

- 代码已调整，类型检查及差异检查通过。
- 未新增或运行非API测试，浏览器验收待做。

</details>

## BASELINE-001｜历史版本范围

<details>
<summary>展开详细规则</summary>

- 用户确认当前版本除 MCP 外可用，按此范围定版并提交源码。
- MCP 保留为未验收项，不宣称可用或验收完成。
- 各需求已有的自动验证与未验证记录继续保留，不以本次定版替代测试证据。
- 范围包含统一助手、项目规则生成、两类 Session、持续参考文件、运行中纠正、最后一轮 Token/耗时与 Session 累计及现有页面调整。
- 参考文件作为需求主体的优先级、冲突处理与版本更新优化仅完成讨论，未作为本次新增实现。
- 提交不包含本地运行数据、配置与 release-new 发布产物，不执行数据库迁移或服务启停。

- OPS-005（已实现，配置静态核验通过，真实HMR待现场验收）：开发资源及HMR默认允许任意IPv4地址、多段域名、本机主机名和本机IPv6地址，不要求逐个登记访问IP。
- AI_WORKSPACE_ALLOWED_DEV_ORIGINS 追加额外来源，支持多个IP/域名与Next子域名模式，去掉空白和空项。
- 空值仍保留默认来源。验收直接加载配置并用当前Next来源匹配器核对默认来源与追加来源，修改后重启生效。
- 不启动服务或操作数据库。

- OPS-004（已实现，函数与客户端定向验证通过；真实浏览器待验）：公网 HTTP 访问时，浏览器缺少 crypto.randomUUID 不得阻断创建表单、附件及 API 提交。
- 统一使用安全随机 UUID，原生方法缺失时以 getRandomValues 生成 UUID v4，不使用 Math.random。
- 既有 API 幂等键的作用域、重试复用、权限、模型及 Pi 归属不变，无数据库迁移。
- tests/browser-random-uuid.test.cjs（4项）验证原生与回退路径、UUID 格式与安全随机来源、项目/工作区/消息/历史Bot客户端实际提交、显式幂等键保留，以及无安全随机源时阻止提交。
- tests/session-subscription-client.test.cjs（3项）验证订阅/心跳/重连与发送，合计7项通过。
- git diff --check通过，web中无直接crypto.randomUUID调用。
- 未启动服务、操作用户库或调用真实模型，公网浏览器现场待验。

- OPS-003（已实现，定向测试通过）：修复Linux旧glibc/SWC回退下next.config.ts扩展解析失败。
- 配置与插件直接由Node加载，不启动服务，定向验证配置导入、webpack插件挂载及原子manifest行为。
- 无模型/API或数据库变更。
- 实际运行tests/atomic-manifest.test.cjs（5项，直接Node导入配置、开发插件挂载、manifest原子写/失败保留及真实临时Webpack编译）
  - tests/systemd-scripts.test.cjs（3项），共8项通过。
- npm run typecheck、git diff --check通过。
- 未启动用户服务，未在CentOS实机验证SWC WASM或系统原生库兼容性。

- OPS-002（已实现，启动配置静态核验通过，网络连通待现场验收）：开发、生产CLI与systemd默认绑定0.0.0.0:3000，PM2执行npm脚本时继承相同默认值，不设来源IP白名单。
- 保留显式本机IPv4/IPv6地址覆盖。
- 验收核对npm脚本、systemd生成结果与启动脚本默认值，不改防火墙、用户服务或数据库。
- 未启动服务或做真实网络连通验收。

- OPS-001（脚本已实现，受控测试通过；Linux实机待验）：提供可审查systemd unit生成/安装脚本及生产启动脚本。
- 支持user/system作用域，固定cwd/INIT_CWD、明确运行用户HOME/Node/PATH、端口/监听地址可配、异常重启及journald。
- 缺依赖/构建失败时明确退出，不自动构建/迁移/启停。
- 安装不自动enable/start，已有不同unit默认不覆盖。
- 验证参数与systemd转义、安装写入边界、启动参数/工作目录和预检，使用临时目录和假命令，不碰用户服务/数据库。
- 实际运行tests/systemd-scripts.test.cjs三项通过（unit参数/转义、启动前置检查/exec与配置根、临时unit安装及覆盖保护）。
- bash -n scripts/start-systemd.sh、node --check scripts/systemd.cjs、git diff --check通过。
- 未生产构建，未调用真实systemctl、安装unit或启停服务。
- Linux systemd实机验收留给部署步骤。

- **UI-013 · Next 单应用分层**　页面、Feature、Hook、API Client、领域协议与服务端分层。
- 页面不承载事件解析或业务编排

原记录状态　现有实现待复验

**NFR-001 · 类型检查与构建**　TypeScript strict 和单应用生产构建通过，服务端依赖不进入客户端

原记录状态　现有实现待复验

- **NFR-011 · 固定数据库文件**　数据库固定为 `.data/ai-workspace-v5.sqlite`。
- 保留项目、Agent、Session 和 Pi 原生历史，退役数据处理见 02。
- 不得重建数据库文件或自动迁移。
- 结构变更须遵守单独授权。

原记录状态　当前决定

- **NFR-012 · 控制表数量与模型理解成本**　每次新增、合并、拆分、重命名或退役表先按 `02`“表数量与模型可读性”说明必要性、方案取舍、数量变化、紧凑关系总览与历史映射。
- 仅实现当前已定义需求，不将流程或状态机械拆表，不用任意 JSON 掩盖核心关系。
- 结构调整保留历史并遵守显式迁移决定

原记录状态　持续约束

- **NFR-013 · 开发编译清单原子替换**　Webpack 开发输出已知 JSON 清单读者不见写入中空内容。
- 文件提交通过同目录临时文件及原子替换。
- 失败保留原清单并返回原错误，普通输出/生产编译保持原行为，不改数据库或 Pi 历史，不吞掉业务解析错误

原记录状态　已验证（当前版本）

- **SREM-001 · 整体删除应用记忆**　删除领域模型、Repository、端口、服务、模板、内容/总结 API、自动触发钩子、调度、轮询、DTO、界面与创建/删除绑定。
- 退役路径 404，旧入参拒绝。
- 新建和删除仅操作会话记录，回答结束无独立总结或模型摘要请求

原记录状态　代码已实现；退役路由/创建/删除定向通过

- **SREM-002 · 独立会话与稳定名称**　Project/Workspace 会话只绑定所属范围、可选角色与 Pi 原生身份。
- DTO 移除记忆 ID 与摘要字段，持久名称保留purpose，侧栏按SLIST-002显示最新用户输入，空历史显示新会话。
- 不创建替代表、影子摘要或占位记忆

原记录状态　代码已实现；无记忆模型与purpose投影定向通过

- **SREM-003 · 旧库退役边界**　目标表数量减少 1，关系与历史映射以 02/06 为准。
- 全新空库不含退役表/列/约束，旧库不自动 DDL 或删除数据。
- 不兼容写操作 SCHEMA_INCOMPATIBLE，只读原生历史不依赖旧记忆。
- 显式迁移及归档须另行授权

原记录状态　通用目标定向通过；历史迁移未执行，GAP-006保留

</details>

## ROUTE-CLEAN-001 退役入口与死代码清理

<details>
<summary>展开详细规则</summary>

**状态**

- 已完成。删除5个固定404的记忆/模板路由、旧记忆迁移脚本及指南、未接入的NDJSON链路/轮询器/旧会话投影/旧角色版本与选择器、死DTO/状态端口/样式及专用旧测试。
- 清理源码空目录。仅供受控SDK测试的Pi初始化辅助移到tests/support，生产初始化路径不变。
- 验收当前消息POST为202且SSE可用、退役路由无注册、未知Workspace路径404、类型边界完整。
- 不修改用户数据库、备份或发布产物。

- 实际验证14个定向测试文件共45项通过：tests/session-memory-retirement.test.cjs（无退役路由、只读Schema门禁/JSON解析）。
- tests/workspace-session-api.test.cjs（消息接受、租约、未知路径404和恢复）。
- tests/session-subscription.test.cjs与tests/session-subscription-client.test.cjs（SSE、连接关闭和独立JSON提交）。
- tests/message-references-composer.test.cjs（输入保留、附件与当前JSON提交）。
- tests/agent-ui-flow.test.cjs（保留的Agent目录入口）。
- tests/project-message-timing.test.cjs（现行打开/关闭生命周期与执行计时）。
- tests/project-session-model-contract.test.cjs（模型/创建API）。
- tests/pi-auto-compaction.test.cjs
  - tests/pi-native-snapshot.test.cjs
  - tests/project-native-tools.test.cjs
  - tests/server-web-search.test.cjs
  - tests/tool-search.test.cjs
  - tests/workspace-runtime.test.cjs（测试辅助移动后真实SDK受控流、原生工具、搜索、历史和恢复）。
- 初次执行的计时旧夹具缺少现行open/close，修正后该文件3项单独复验通过。
- 45项为各文件最终通过数，不重复计数。
- npm run typecheck与git diff --check通过。
- 未运行全量测试、生产构建或真实供应商模型。

</details>

## 历史升级与验收证据

以下结果仅用于追溯，不能据此判断当前版本兼容或恢复本地数据。

### DBUP-002 历史7表迁移

- 当时保留项目、工作区、会话、创建身份和 `nativeRef`，映射 4 个项目助手版本。
- 迁移后核对了完整性、外键、逐行值和重复执行。对应工具与旧版指南已退役。

## 15. 设计完整性整改与验收闸门

<details>
<summary>验收细节与记录</summary>

- 按用户范围实现 GAP-001～005 的通用/独立项目代码。
- GAP-006、06全文保持本轮代码修改开始时的内容，工作区专属缺项保留。
- 下表定向验证不代表历史库已迁移。
- Workspace专属落地仍受GAP-006限制。
- MCP/其他资源和06 §9后续计划保持原范围。

| 检查编号 | 关联需求 | 权威位置 | 当前结论与完成条件 |
| --- | --- | --- | --- |
| GAP-001 | PSES-001/007、SREM-003、AGFILE-004 | 02 §11～13 | 代码已实现并通过相关定向验证（见§16）：目标列/约束、ended_at生命周期、state投影、旧列归档和独立项目操作证据明确；<br>Schema落地与历史迁移分别验收，未授权不执行迁移 |
| GAP-002 | PSES-001/007/014、SREM-001/002、AGFILE-001～004、CAT-001 | 02 §12；03 §11～13 | 代码已实现并通过相关定向验证（见§16）：Project/Agent/Session DTO、逐项allowedActions、校验、条件写、生命周期和Agent编辑API有确定路径与事务；<br>型号失效有显式恢复路径 |
| GAP-003 | UI-011/042、PSES-006/013、CAT-002 | 04 文件与变更 | 代码已实现并通过相关定向验证（见§16）：文件列表/预览/Git DTO、截断/错误/路径边界明确；不宣称工作区文件列表已补齐 |
| GAP-004 | PSES-014/015、PSES-004、PSES-018 | 02 §13；03 会话生命周期 | 代码已实现并通过相关定向验证（见§16）：作用域/确定ID/载荷摘要/耐久阶段、重启核验、显式承认unknown或提交候选均已定义；<br>不能自动重发或仅凭当前型号认定旧键成功 |
| GAP-005 | PSES-015/016 | 01 §7；02 §10；03 派生与导出、§15 | 代码已实现并通过相关定向验证（见§16）：隔离manager、完整label与压缩引用、纯配置落盘、源文件不变、导出范围及惰性HTML有明确规则；<br>不提前宣称SDK原生直接满足全部要求 |
| GAP-006 | WSP-001/003/017/018 | 06 §5～6、WSP-017/018 | WorkspaceProjectDTO、writeETag 的生成和变更范围、recover 的请求/返回与解除门禁条件；<br>共享契约补齐后核对工作区组合外键、单行事务和 journal 身份隔离 |

- CAT-001（代码已实现；定向验证见§16）：既有Project/Agent管理能力以03 §11～12为唯一接口契约，验收目标为许可、输入、DTO、条件SQL、不可变版本/失败候选、外键引用与无额外模型/Pi调用，不扩展资源平台。
- CAT-002（代码已实现；定向验证见§16）：既有独立项目文件浏览/预览/可选Git能力按04 文件与变更验证，非Git/附加状态失败不能阻断目录。
- PSES-018（代码已实现；定向验证见§16）：独立项目操作证据与显式恢复按02 §13、03 会话生命周期验证。
- 证据不进入对话，损坏拒绝、unknown不重放，控制通道取消不死锁。

- 下表保留最小验收目标；实际创建和运行的文件、已证实行为及未验证边界见 §16。
- 测试只使用临时库、临时Pi/证据文件与受控Runtime。
- 不运行全量测试、真实模型或用户服务。

| 目标 | 定向测试文件（含计划新增） | 必须证明的条件 |
| --- | --- | --- |
| GAP-001 | tests/project-session-model-contract.test.cjs；<br>tests/project-session-optional-role.test.cjs | 新空库目标列/FK/唯一身份、Agent双空、结束不可逆、创建键冲突；旧库只读及SCHEMA_INCOMPATIBLE；不自动迁移/改Pi |
| GAP-002 | tests/project-session-lifecycle.test.cjs；tests/session-deletion.test.cjs | DTO无退役字段/路径、逐项许可及重新校验、条件写/生命周期、文件与SQL两阶段失败、型号恢复lease；取消不中断错误父任务 |
| GAP-003 | tests/project-files-api.test.cjs；tests/file-link-preview.test.cjs | 目录排序/截断、敏感/越界/符号链接、UTF-8/大小/变化、非Git与Git失败不阻断目录、只读且不调用Pi |
| GAP-004 | tests/project-journal-retirement-api.test.cjs | 旧操作日志退役；进程内去重、SQL创建摘要、租约互斥、404恢复入口 |
| GAP-005 | tests/pi-session-fork-export.test.cjs | 源manager身份/叶子/字节不变；<br>全部已知节点含label/compaction、旁支引用拒绝、纯配置恢复；<br>HTML/JSONL树与分支/空树、未知原文、惰性编码、下载中断及临时文件清理 |

本轮实际代码与定向检查记录见 §16；未执行生产构建、真实模型请求、用户数据库迁移或用户服务启停。

</details>

## 16. 本轮代码与实际定向验证

<details>
<summary>展开详细规则</summary>

- GAP-001～005 已落到通用/独立项目模型与 API：目标 Schema 移除应用记忆和持久运行状态，Session 生命周期由 ended_at 表达。
- Project 条件写在 SQL 事务内再次核验 ETag 与历史引用，Agent 正文以不可变 Markdown 版本保存。
- Pi 配置按文件独立选择整份来源，在空闲操作边界刷新容量与精确型号。
- 跨原生文件/SQL 的项目操作只保留稳定创建身份及进程内请求保护，不持久记录操作证据。
- 隔离派生与静态导出保留原始内容和源树身份。
- 页面提供互斥的文件/会话检查模态，只使用既有 API 与许可。

- 按目标分别运行，重复执行不重复计数：21 个定向测试文件、61 项通过。
- 类型检查 npm run typecheck 通过。没有运行全量测试。

| 实际文件 | 已验证目标 |
| --- | --- |
| tests/project-session-model-contract.test.cjs；<br>tests/project-session-optional-role.test.cjs | 目标表/FK/原生身份/创建键/结束事实、独立会话创建与安全DTO、重启unknown不重建、跨Workspace现有身份拒绝、无角色执行与路径边界 |
| tests/project-files-api.test.cjs；tests/file-link-preview.test.cjs | 文件realpath/敏感路径/UTF-8/容量、非Git目录、范围和源码行号解析 |
| tests/project-operation-recovery.test.cjs | journal重启/链损坏/载荷冲突、删除后410、SQL失败候选显式提交、消息重试不重发、取消等待真实终结与父锁 |
| tests/pi-session-fork-export.test.cjs | 实际Pi SDK受控模型流、整份配置优先、容量与输出上限更新、同型号不伪造切换、配置节点落盘后继续发送、原始路径/label保留、派生篡改拒绝、惰性HTML/JSONL与下载取消清理 |
| tests/session-memory-retirement.test.cjs | 退役HTTP路由不再注册、旧结构和缺少约束门禁、UTF-8/空请求；旧轮询实现及其测试由ROUTE-CLEAN-001删除 |
| tests/project-session-lifecycle.test.cjs；<br>tests/session-execution-optional-role.test.cjs；<br>tests/project-session-tree.test.cjs；<br>tests/session-deletion.test.cjs；<br>tests/pi-context.test.cjs | 并发打开与租约/句柄复用、历史角色不阻塞独立发送、全分支与敏感原文只读读取、单行删除/引用回滚、压缩取消与成功竞态 |
| tests/session-auxiliary-dialog.test.cjs；tests/agent-ui-flow.test.cjs | 实际Workspace/辅助弹窗最小DOM、互斥入口、Esc取消/焦点返回、丢弃未提交选择、树定位/展开/高亮、左侧动作/会话变化关闭、源码预览同窗及晚响应不能重开；<br>Agent/导航静态投影 |
| 旧离线迁移验收（已退役） | 当时目标的临时库验证及历史保留记录以git历史为准；相关Bot依赖、旧脚本、冻结Schema和测试已由BOT-REMOVE-001移除，旧授权不适用于当时的7表目标 |

**验证限制**

- 配置和消息使用受控SDK/Runtime，不调用真实模型或真实认证。
- jsdom替代原生dialog方法，只验证调用、状态和定位，真实浏览器Tab焦点约束、窄屏视觉与浏览器下载仍待现场验收。
- 未注入每一种文件系统故障、硬断电或多进程崩溃。
- 已列的定向结果不替代这些边界。

- 用户数据库、配置与原生历史未改写，没有启动/停止用户服务。
- 该次验收中的旧库处于只读状态，写入返回 `SCHEMA_INCOMPATIBLE`。
- 本轮没有提供或执行该升级脚本。
- GAP-006与06内容维持代码修改开始时的版本，Workspace专属完整契约仍未纳入本轮验收。

</details>

## 17. 数据库显式升级（DBUP-001）

当时保留 6 个项目、5 个助手、8 个项目会话和 1 个工作区会话。保留列值、完整性和外键检查通过。旧目标及工具已退役，范围不扩展至 GAP-006。

## 历史提交核对与验证记录

<details>
<summary>验收细节与记录</summary>

**本批未提交改动均有对应记录**

- SEARCH-001内置搜索、SEARCH-002本机Bing/网页工具和紧凑单选及焦点恢复、SEARCH-003单一input参数、PSES-020原生快照409修复、PSES-021默认自动压缩及UI-045滚动。
- 架构、模型、API、页面分别更新01～04 及 21。
- 工作区及历史Bot Runtime适用范围见06。
- README补齐联网/代理、input示例、会话滚动和自动压缩及重新发布说明。
- 新增运行依赖为Undici、linkedom、Mozilla Readability。
- 随package/lock发布，不要求搜索Key或服务，不迁移数据库。

**提交前最终验证**

- 15个定向文件共59项通过，npm run typecheck及git diff --check通过。
- 实际文件：tests/inline-composer-editor.test.cjs
  - tests/project-operation-recovery.test.cjs
  - tests/prompt-input-submit.test.cjs
  - tests/workspace-runtime.test.cjs
  - tests/pi-auto-compaction.test.cjs
  - tests/pi-native-snapshot.test.cjs
  - tests/server-web-search.test.cjs
  - tests/session-conversation-scroll.test.cjs
  - tests/tool-search.test.cjs
  - tests/workspace-web-search.test.cjs
  - tests/workspace-context.test.cjs
  - tests/pi-session-fork-export.test.cjs
  - tests/message-references-composer.test.cjs
  - tests/session-auxiliary-dialog.test.cjs
  - tests/pi-context.test.cjs。
- 覆盖本批模型/API/工具循环/幂等/压缩/快照/输入与滚动及关联边界。
- 全部用临时库/目录、受控网络/模型流或模拟DOM。
- 未做真实Bing/模型/代理/Ubuntu出网或浏览器视觉验收、生产构建、用户服务启停或历史迁移。
- 以下各需求中的测试计数为对应阶段记录，以本段作为本批最终验证依据。

OPS-009（macOS 便携 ZIP，已在 ARM64 既有构建 VaWC_gbbLSTZ8mUM0JPWc 上补齐技能目录、rg、fd，在独立解压副本验证首页、导航 SSE、技能 API 和带长连接的服务退出，真实窗口及跨机器验收待完成）。

OPS-008（Wails 桌面窗口已实现，macOS arm64 与 Windows amd64 启动器构建和 go vet 通过，macOS 临时签名校验通过，Linux 构建与各平台完整包交互待验）。

**OPS-007 历史验收**

- node --check scripts/release.cjs、node --check scripts/package-release.cjs、git diff --check 通过。
- 用户明确要求删除旧产物并重新生成后，确认无Next运行进程及发布目录无运行数据/配置，删除.next、.next-validation、release，执行npm run release -- --without-node-modules成功（含Next TypeScript检查）。
- 新包Build ID为vpKOE8Wh70YBZmQBqPusq。
- 生产目录、发布目录、release.json三者一致，59个入口/静态资源/锁文件/SQL文件逐一SHA-256一致，无node_modules或用户数据/配置，发布锁已释放。
- Next自动增加tsconfig.json的.next-release类型目录并更新next-env.d.ts引用。
- 无API契约变化，未新增或运行测试，未启动产物服务、未启停用户服务或改写数据库。
- 首次从空发布目录生成。
- 随后按用户要求加入自动清理并再次执行同一release命令：日志确认自动删除旧.next-release及替换后临时旧包，新Build ID为Mz3RUQ_UlKhpHbopZ0XWS，与前次不同。
- 三处Build ID一致，59文件SHA-256一致，无临时发布目录、旧包或锁残留。
- Next TypeScript、脚本语法及git diff --check通过。
- 未新增或运行测试，未启停用户服务或修改数据库。
- 失败恢复及清理失败分支未做运行验收。

OPS-006 发布说明：此次仅文档修改，人工对照package.json和打包脚本、git diff --check验证，不新增模型/API、不运行构建或服务，也不改已有release目录。

**OPS-006 无依赖模式历史验收**

- tests/standalone-release.test.cjs共5项通过，新增排除依赖目录、清单及锁文件原样保留、缺锁文件拒绝和包内安装提示。
- 脚本语法及git diff --check通过。
- 默认随包依赖的方式保留，未执行服务器npm安装或启停用户服务。

**OPS-006 独立发布历史验收**

- tests/standalone-release.test.cjs 四项验证包内容、静态资源/SQL、无应用源码及用户数据、覆盖保护、缺失构建拒绝、构建阶段内存库且不打开/创建用户库、systemd产物入口。
- 与tests/next-dev-origins.test.cjs及tests/systemd-scripts.test.cjs合计9项通过。
- 临时完整副本npm run release真实构建（含Next类型检查）通过，构建不创建.data。
- 移出产物并删除副本src/web/node_modules后启动独立server.js，首页/静态JS及projects/agents/mcps/workspaces四API均200，Pi SDK从产物导入成功。
- 全部使用临时库、隔离HOME和配置，仅启停临时测试进程，无真实模型调用或用户服务/数据库改写。
- 脚本语法及git diff --check通过。
- 原生依赖跨系统/架构不可直接复用，Linux产物须在兼容环境构建，未宣称Ubuntu真实模型验收。

**OPS-007发布补充**

- 用户授权打包更新213后，发现Next standalone追踪带入本地agents，发布复制排除项补齐agents（与.data/users/config同为运行数据，不进入安装包）。
- 本次生产构建通过，清洁包已核对无运行数据/配置，依赖manifest/lock与Linux现有安装完全一致。
- 上传SHA-256 a0930a42a64b6e6772cbda4eee7a6b11ac73e6f593aaacca8a1e445e8d258edb，替换/home/pi-web程序并重启PM2 pi-web成功，Build ID YPJrkIDx_c2d4xZhvtbl0、PID118132，登录HTTP200及静态JS哈希验证通过。
- 保留服务器.data/users/agents/node_modules及配置，无SQL迁移。
- 包含OPT-013～016、文件浮窗统一缩放及固定左栏、SETTINGS-004。
- 浏览器和真实模型识图待验收。

- 2026-11-30 213发布：按用户授权构建并部署至10.220.104.213:/home/pi-web，包含SDK-001及SEARCH-004/005搜索记录退役、临时事件展示、默认折叠/回答上方布局和调用级完成状态。
- Build ID P23hFs2L7NRUJXXQLQ0cM，包SHA-256 561d27d6475794b5e586c455c96f5d234a5affd2380a8f3823cc8bc9a7e5eea5。
- Linux暂存目录npm ci --omit=dev完成，SQLite内存库和Pi导入通过，三项Pi包实际均1.7.0。
- PM2 pi-web重启后PID322678、online。
- /login、/api/auth/session及静态JS返回200，静态JS与磁盘字节一致。
- 当时保留运行数据与配置，未迁移数据库。
- 实际运行tests/google-web-search-api.test.cjs三项通过及生产构建。
- 未调用真实模型或进行浏览器搜索验收，不宣称搜索延迟改善。

</details>
