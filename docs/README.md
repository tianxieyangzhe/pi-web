# Pi Web 文档

[安装与启动](../README.md#快速启动) · [运行数据目录](02-data-model.md#运行数据目录) · [部署](../README.md#如何部署) · [发布状态](15-packaging.md#当前发布状态)

## 从问题开始

| 想查什么 | 文档 |
| --- | --- |
| 代码放在哪里，谁负责调用 Pi | [01 架构](01-architecture.md) |
| 数据保存在哪里，谁拥有会话 | [02 数据库模型](02-data-model.md) |
| 操作成功、失败或中断后会怎样 | [03 交互模型](03-interaction-logic.md) |
| 调用哪个接口，需要哪些参数和权限 | [04 API](04-api.md) |
| 功能怎么验收，还有哪些缺口 | [05 功能与验收](05-requirements.md) |
| 页面和控件如何展示结果 | [21 页面投影](21-ui-layout.md) |

## 按功能查找

- **项目与工作区**　[项目与侧栏导航](16-project-navigation.md) · [工作区与跨项目会话](06-workspace.md)
- **对话与检查**　[对话输入与消息展示](13-session-experience-design.md) · [会话运行与实时同步](17-session-runtime.md) · [会话检查与上下文](18-session-inspection.md)
- **文件与工具**　[文件与变更检查](19-files.md) · [工具选择与 Office 文档](10-tools-design.md) · [路径决策](09-path-decision-design.md)
- **助手与模型**　[助手与系统提示词](14-system-prompt-tags.md) · [管理员模型设置](12-settings-design.md) · [联网搜索与模型协议](07-model-protocols.md)
- **图片与权限**　[图片工作台](08-image-workbench-design.md) · [访客与访问权限](11-users-design.md)
- **部署与维护**　[独立发布与桌面打包](15-packaging.md) · [运行维护与数据升级](20-platform.md)

## 验收状态

- [独立发布](15-packaging.md#当前发布状态)受旧脚本引用阻塞。现有构建记录不代表当前版本可打包。
- [工作区派生与导出](06-workspace.md#检查与恢复) 尚未接入。[MCP](16-project-navigation.md#mcp-配置与连接) 目前只能管理配置。
- [待复验](05-requirements.md#验收口径) 表示当前版本仍需核对。历史记录只覆盖当时的环境和场景。
- [设计想法](design-ideas.md) 和 [待优化项](待优化.md)用于讨论，不作为验收依据。
