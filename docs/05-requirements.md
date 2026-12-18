# 05｜功能目录与验收索引

**15 个专题，78 个功能项。** [当前差异](#当前实现与旧说明的差异)列出发布阻塞、会话能力和 MCP 限制。

[功能分组](#功能分组) · [按操作查看验收标准](#按操作查看验收标准) · [当前实现与旧说明的差异](#当前实现与旧说明的差异) · [验收口径](#验收口径)

## 功能分组

| 功能大类 | 包含的操作 | 需求示例 |
| --- | --- | --- |
| [项目与侧栏导航](16-project-navigation.md) | 最近会话、项目管理、分组展开、会话排序归档和 MCP | RECENT-001 |
| [工作区与跨项目会话](06-workspace.md) | 成员目录、主项目、批量选择、工作区会话及与独立项目的差异 | WSP-001 |
| [会话运行与实时同步](17-session-runtime.md) | 创建、连接、请求受理、运行中纠正、停止、推送、统计和删除 | PSES-001 |
| [对话输入与消息展示](13-session-experience-design.md) | 编辑、附件、持续参考、消息树展示、滚动和等待反馈 | INPUT-001 |
| [会话检查与上下文](18-session-inspection.md) | 会话树、上下文、压缩、切换模型、派生、导出及工具入口 | UI-042 |
| [文件与变更检查](19-files.md) | 浏览、打开、预览、下载、Git 差异和本轮编辑 | CAT-002 |
| [助手与系统提示词](14-system-prompt-tags.md) | 助手范围、身份选择、提示词装配、预览与文字整理 | PROMPT-001 |
| [管理员模型设置](12-settings-design.md) | 供应商、模型能力、配置来源、启用范围和默认值 | SETTINGS-001 |
| [联网搜索与模型协议](07-model-protocols.md) | 内置搜索、应用端工具搜索、无搜索和协议适配 | SEARCH-001 |
| [工具选择与 Office 文档](10-tools-design.md) | 工具目录、组合限制、Word、Excel、PDF 和文件提交 | TOOLS-001 |
| [路径决策](09-path-decision-design.md) | 路径规则、通配符、批量判断与各工具接入 | PATH-001 |
| [图片工作台](08-image-workbench-design.md) | 对话、任务、生成与修改、参考图、版本和下载 | IMG-001 |
| [访客与访问权限](11-users-design.md) | 登录、访客管理、资源分配、会话隔离和个人文件 | USER-001 |
| [运行维护与数据升级](20-platform.md) | 开发运行、配置边界、历史数据保护、退役功能与工程质量 | OPS-001 |
| [独立发布与桌面打包](15-packaging.md) | 发布目录、桌面启动器、macOS 和 Windows 便携包 | OPS-006 |

## 按操作查看验收标准

<details>
<summary>项目与侧栏导航</summary>

- [最近会话](16-project-navigation.md#最近会话)　`RECENT-001`
- [分区和条目独立展开](16-project-navigation.md#分区和条目独立展开)　`UI-060`
- [新建与选择](16-project-navigation.md#新建与选择)　`UI-001、UI-043、OPT-001、OPT-005`
- [项目资料](16-project-navigation.md#项目资料)　`CAT-001、项目 SETTINGS-001/002`
- [列表摘要和运行标识](16-project-navigation.md#列表摘要和运行标识)　`SLIST-001/002、UI-054`
- [排序和归档](16-project-navigation.md#排序和归档)　`OPT-009/010`
- [MCP 配置与连接](16-project-navigation.md#mcp-配置与连接)　`BASELINE-001`
- [资源归属](16-project-navigation.md#资源归属)　`RES-001、RES-002、RES-003、UI-018、SEC-001`

</details>

<details>
<summary>工作区与跨项目会话</summary>

- [成员与设置](06-workspace.md#成员与设置)　`WSP-001/003/014、WSET-002`
- [批量添加](06-workspace.md#批量添加)　`WSET-003、OPT-012`
- [主项目与跨项目执行](06-workspace.md#主项目与跨项目执行)　`WSP-002/006/007/008、OPT-002`
- [导航与同步](06-workspace.md#导航与同步)　`WSP-013、UI-060`
- [删除与文件](06-workspace.md#删除与文件)　`WSP-015/016、WFILE-001`
- [检查与恢复](06-workspace.md#检查与恢复)　`WSP-017、GAP-006`
- [无记忆会话与纠正](06-workspace.md#无记忆会话与纠正)　`WSP-018/020`

</details>

<details>
<summary>会话运行与实时同步</summary>

- [创建、打开和关闭](17-session-runtime.md#创建打开和关闭)　`PSES-001/007/009、SCONN-001`
- [订阅及心跳](17-session-runtime.md#订阅及心跳)　`PSES-008、PUSH-001/002、SCONN-002`
- [关联与断线](17-session-runtime.md#关联与断线)　`SSE-001、PSES-020、OPT-015`
- [受理与防重](17-session-runtime.md#受理与防重)　`INPUT-GUARD-001、PSES-005`
- [纠正与中断](17-session-runtime.md#纠正与中断)　`PSES-029、OPT-003`
- [单轮统计](17-session-runtime.md#单轮统计)　`RUN-001/002/003`
- [失败与恢复](17-session-runtime.md#失败与恢复)　`MODEL-FAIL-001、IMG-FAIL-001`
- [删除与并发](17-session-runtime.md#删除与并发)　`PSES-012、DEL-001`

</details>

<details>
<summary>对话输入与消息展示</summary>

- [输入、回显和历史](13-session-experience-design.md#输入回显和历史)　`INPUT-001、UI-038/039/046/056`
- [上传、粘贴与拖放](13-session-experience-design.md#上传粘贴与拖放)　`PSES-006/010/011/027`
- [材料限制与跨轮使用](13-session-experience-design.md#材料限制与跨轮使用)　`PSES-022/023/025/026`
- [持续项目引用](13-session-experience-design.md#持续项目引用)　`CTX-001、PSES-024、OPT-007`
- [全树消息与公式](13-session-experience-design.md#全树消息与公式)　`PSES-002、UI-007/041/047/052、MATH-001`
- [工具结果折叠](13-session-experience-design.md#工具结果折叠)　`UI-048/049、OPT-014`
- [运行反馈与长对话](13-session-experience-design.md#运行反馈与长对话)　`UI-040/050/051/058、UI-045、PERF-001`

</details>

<details>
<summary>会话检查与上下文</summary>

- [检查入口](18-session-inspection.md#检查入口)　`UI-042/043/057/059`
- [树筛选与定位](18-session-inspection.md#树筛选与定位)　`UI-044/053、OPT-013`
- [只读上下文](18-session-inspection.md#只读上下文)　`CONTEXT-VIEW-001、PCTX-001、UI-019/020`
- [压缩与清空](18-session-inspection.md#压缩与清空)　`PSES-004/021、OPT-016`
- [模型与思考等级](18-session-inspection.md#模型与思考等级)　`PSES-014/019、MODEL-SWITCH-001`
- [独立项目派生](18-session-inspection.md#独立项目派生)　`PSES-015`
- [会话导出](18-session-inspection.md#会话导出)　`PSES-016`

</details>

<details>
<summary>文件与变更检查</summary>

- [定位与范围](19-files.md#定位与范围)　`CAT-002、PSES-013、FILE-003`
- [预览与原件下载](19-files.md#预览与原件下载)　`FILE-001/002/005`
- [管理员本地文件](19-files.md#管理员本地文件)　`FILE-006、OPT-004`
- [文件浮窗与返回](19-files.md#文件浮窗与返回)　`OPT-006/011/017`
- [Git 差异](19-files.md#git-差异)　`FILE-004`
- [本轮变更](19-files.md#本轮变更)　`CHANGE-001`

</details>

<details>
<summary>助手与系统提示词</summary>

- [内置身份](14-system-prompt-tags.md#内置身份)　`PROMPT-001/002`
- [助手归属与选择](14-system-prompt-tags.md#助手归属与选择)　`PROMPT-003/004/010、REF-ASSIST-001、OPT-008`
- [创建、整理与预览](14-system-prompt-tags.md#创建整理与预览)　`PROMPT-005/006/009`
- [运行目录及旧功能退役](14-system-prompt-tags.md#运行目录及旧功能退役)　`PROMPT-007/008`

</details>

<details>
<summary>管理员模型设置</summary>

- [供应商管理](12-settings-design.md#供应商管理)　`SETTINGS-001/003`
- [配置来源](12-settings-design.md#配置来源)　`SETTINGS-002、PCFG-001`
- [模型能力](12-settings-design.md#模型能力)　`SETTINGS-004、PCFG-002`
- [默认值与已有会话](12-settings-design.md#默认值与已有会话)　`PCFG-003、MCFG-002/003`

</details>

<details>
<summary>联网搜索与模型协议</summary>

- [搜索方式](07-model-protocols.md#搜索方式)　`SEARCH-001/002、UI-059`
- [网页工具输入](07-model-protocols.md#网页工具输入)　`SEARCH-003`
- [供应商协议与展示](07-model-protocols.md#供应商协议与展示)　`SEARCH-004/005/006`

</details>

<details>
<summary>工具选择与 Office 文档</summary>

- [读取、创建和局部更新](10-tools-design.md#读取创建和局部更新)　`TOOLS-001/002/003`
- [执行与提交](10-tools-design.md#执行与提交)　`TOOLS-004/005/006`
- [工具选择与运行](10-tools-design.md#工具选择与运行)　`TOOLS-007/011、PSES-028、UI-026`
- [路径与描述](10-tools-design.md#路径与描述)　`TOOLS-008/009/010/012`

</details>

<details>
<summary>路径决策</summary>

- [路径集合与装配](09-path-decision-design.md#路径集合与装配)　`PATH-001/002`
- [执行前复核](09-path-decision-design.md#执行前复核)　`PATH-003/004/005`

</details>

<details>
<summary>图片工作台</summary>

- [进入与任务导航](08-image-workbench-design.md#进入与任务导航)　`IMG-001/002/031/032/037/038`
- [讨论、生成和处理](08-image-workbench-design.md#讨论生成和处理)　`IMG-003/004/007/015/017/021/028/029/030/034/047/048`
- [执行与失败恢复](08-image-workbench-design.md#执行与失败恢复)　`IMG-005/006/010/011/013/014/018/019/020/022/023/024/025/036/057`
- [参考图、资产和版本](08-image-workbench-design.md#参考图资产和版本)　`IMG-008/009/016/026/027/049/050/051/052/053/056`
- [画布与交互](08-image-workbench-design.md#画布与交互)　`IMG-012/033/035/039/040/041/042/043/044/045/046/054/055`

</details>

<details>
<summary>访客与访问权限</summary>

- [访客管理](11-users-design.md#访客管理)　`USER-001/010/011/012/016/022/026`
- [登录与下线](11-users-design.md#登录与下线)　`USER-013/014/015/017/023/024/028/029/030`
- [会话与订阅隔离](11-users-design.md#会话与订阅隔离)　`USER-002/003/009/019/025/031`
- [固定工具与文件范围](11-users-design.md#固定工具与文件范围)　`USER-004/005/006/007/008/020/021/032/033`
- [个人文件](11-users-design.md#个人文件)　`USER-018/027`

</details>

<details>
<summary>运行维护与数据升级</summary>

- [开发与部署](20-platform.md#开发与部署)　`OPS-001/002/003/004/005`
- [运行依赖与编译](20-platform.md#运行依赖与编译)　`SDK-001、NFR-001/013、PERF-002、UI-013`
- [数据库兼容](20-platform.md#数据库兼容)　`NFR-011/012、DBUP-001/002、SREM-003`
- [退役行为](20-platform.md#退役行为)　`SREM-001/002、BOT-REMOVE-001、ROUTE-CLEAN-001、OPERATION-JOURNAL-REMOVE-001`
- [共用界面规则](20-platform.md#共用界面规则)　`FORM-001、BUTTON-001、HOVER-001、NAV-002、UI-055`

</details>

<details>
<summary>独立发布与桌面打包</summary>

- [独立发布](15-packaging.md#独立发布)　`OPS-006/007`
- [桌面启动器](15-packaging.md#桌面启动器)　`OPS-008`
- [便携包](15-packaging.md#便携包)　`OPS-009/010`

</details>

## 常用验收路径

- 改左侧导航时，按 [项目与侧栏](16-project-navigation.md) 的 UI-060 验证多项展开，再按 [工作区](06-workspace.md) 核对活动会话订阅。
- 改输入框时，按 [对话输入](13-session-experience-design.md) 区分上传与持续引用。
  - 工具和搜索的入口见 [会话检查](18-session-inspection.md)，权限和可用选项分别见 10、07、11。
- 改数据写入时，核对 [02 数据库模型](02-data-model.md)、[03 交互模型](03-interaction-logic.md)、[04 API](04-api.md) 及对应功能验收。
  - 跨用户操作同时验证资源授权和会话归属。

## 当前实现与旧说明的差异

| 核对项 | 当前边界 | 代码依据 |
| --- | --- | --- |
| 独立发布 | 复制清单仍引用已删除的升级脚本，新发布包生成受阻 | [发布状态](15-packaging.md#当前发布状态) |
| 工作区派生与导出 | 独立项目提供两项 API，设置页仅有导出。工作区两项均缺少分派，WSP-017 仍有缺口 | [项目](../src/shared/protocol/project-session-api.server.ts) · [工作区](../src/shared/protocol/workspace-api.server.ts) |
| 旧操作恢复 | `recover` 已退役，`restore` 保留。助手通过 `assistant` 选择 | [项目动作](../src/shared/protocol/project-session-api.server.ts) |
| 文件与技能入口 | 输入框移除项目引用和技能按钮，项目引用保留文件预览入口。工具和联网搜索成为检查页签 | [输入框](../web/workspace/conversation/prompt-input.tsx) · [检查](../web/workspace/inspector/session-inspection.tsx) |
| MCP | 存在管理接口，连接测试返回 `MCP_RUNTIME_UNAVAILABLE`，未验收可用 | [连接测试](../src/app/api/mcps/[mcpId]/test/route.ts) |
| 表数与版本 | 7 表、10 表是历史阶段。当前完整空库 13 表，助手选择直接保存在三类会话行 | [组合定义](../src/infrastructure/database/schema.server.ts) · [启动逻辑](../src/infrastructure/database/database.server.ts) |
| 设置编号 | 旧项目 SETTINGS-001/002 只在 16 解释，管理员配置 SETTINGS-001～004 在 12。引用时同时写明专题 | [项目](16-project-navigation.md) · [管理员设置](12-settings-design.md) |

## 验收口径

- `待复验` 表示有实现或既有记录，本轮仅静态核对，尚未对当前工作区执行该项验收。
  - 部分接入、仅 API、未接入按专题单列。
  - 历史通过记录只覆盖当时的版本、环境与场景。
- 每项验收记录所属专题、需求 ID、前置身份与数据、操作、预期结果及副作用。
  - 成功、拒绝、冲突和恢复按适用场景分别记录。
  - 附实际执行的 API 测试文件及未覆盖环境，缺证据不标完成。
- 新功能只在所属专题维护验收标准。
  - 跨专题使用同一需求 ID 引用，不重复定义字段、接口和执行步骤。
  - 表结构调整须另行决定迁移，历史授权不延续。

## 旧编号查找

| 范围 | 当前专题 |
| --- | --- |
| OPT-001、005、009、010 | 16 项目与侧栏 |
| OPT-002、012 | 06 工作区 |
| OPT-003、015 | 17 会话运行 |
| OPT-004、006、007、011、017 | 19 文件与变更检查 |
| OPT-008 | 14 助手与系统提示词 |
| OPT-013、016 | 18 会话检查 |
| OPT-014 | 13 对话输入与消息展示 |
| GAP、DBUP、SREM、历史版本与发布证据 | 20 运行维护。工作区缺口见 06，平台交付见 15 |

[返回文档首页](README.md)

[数据库模型](02-data-model.md) · [交互模型](03-interaction-logic.md) · [API](04-api.md)
