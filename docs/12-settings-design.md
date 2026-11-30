# 12｜管理员设置

## 1. 需求

| ID | 验收条件 |
| --- | --- |
| SETTINGS-001 | 管理员通过退出上方的「设置」管理模型供应商、自定义模型、默认模型和启用范围。供应商可以按名称和 ID 搜索，删除供应商时一并删除其自定义模型。`has_guest=false` 时沿用可信单管理员身份，无需登录即可显示入口并读取、保存配置。启用访客模式时使用已登录身份，访客不能打开页面或调用 API。 |
| SETTINGS-002 | 模型与默认设置共用一个目录。运行目录存在任一配置文件时，两项均只读运行目录；两份都缺失才检查 `~/.pi/agent`。选定目录里缺少的文件采用 Pi 缺省值。 |
| SETTINGS-004 | 新增与编辑模型提供“图片识别”选项（Pi缺省/支持/不支持），分别省略input、写入[text,image]、写入[text]。编辑预填，未提交input保留旧值；API拒绝空数组/重复/未知类型，Pi重新读取后能力一致，其他配置不变。状态：新增/编辑表单及API已接入；tests/model-settings-api.test.cjs共5项通过，其中图片能力用例覆盖开启/关闭/Pi缺省、Pi重新解析、编辑保留与非法值拒绝；类型/差异检查通过，浏览器及真实模型识图待验，未构建/部署。 |
| SETTINGS-003 | 保存后由既有 Pi 装配读取生效。无 SQL、迁移、会话改写或模型调用；保留文件里未编辑的字段。 |

## 2. 模型与架构

持久事实为所选目录中的 `models.json`（Pi 的 providers、models 和模型参数）及 `settings.json`（defaultProvider、defaultModel、enabledModels）。配置目录选择见 01 §3，认证材料仍由 Pi 独立读取。两处均没有配置文件时在运行目录创建。已选目录为全局时，保存会更新全局文件，页面显示来源。每次保存只变更一个文件。保留其他供应商、图片模型、认证及嵌套参数，保留 settings 中包括 has_guest 在内的其他字段。可编辑常用参数，未投影的 Pi 参数保留在文件内，仍由 Pi 解析。

设置页与运行时共用文件来源和 Pi ModelRuntime。配置元数据读取与候选校验使用禁止模型网络刷新、禁止读取认证结果的模型目录，不执行对话。新写入的 API Key 允许字面值和环境变量引用；Pi 命令型 Key 由宿主配置维护，已有值保留。API 不下发 API Key、headers、原始配置、绝对路径或 auth.json。API Key 替换值仅在当前表单提交时发给服务器。

## 3. API

`GET /api/settings/models` 返回来源（local/global/native）、revision、供应商及显式模型的可编辑字段、默认模型和 enabledModels、Pi 解析后已启用的对话模型。no-store。配置无效返回 MODEL_CONFIGURATION_ERROR，报告文件问题而不回退。配置身份为二文件内容和位置的进程内签名，供 If-Match 使用。

`PATCH /api/settings/models` 仅管理员，同源，必须提交 If-Match。正文为一种操作：defaults（provider、modelId、enabledModels；两个身份均为 null 表示清除）、provider（id、现有或新增供应商的 name、api、baseUrl、可选替换 apiKey）、model（provider、id、name、contextWindow、maxTokens、reasoning、input），delete-model（provider、id），或 delete-provider（id）。空字符串选填项、null Token 参数表示沿用 Pi 缺省。input为可选的非空去重数组，只含text/image；null移除显式input并使用Pi缺省，省略保留已有值。GET显式模型投影可选input，未配置保持缺省。图片识别支持对应[text,image]，不支持对应[text]。未提供的 API Key 保留。模型与供应商标识不可改名。API 协议和接口地址在供应商表单维护。协议使用下拉框，提供当前 Pi 内置协议及应用的图片协议；已有配置的其他协议作为该供应商的当前选项保留。留空使用 Pi 缺省。新模型继承这两项，已有模型文件中的同名覆盖值保留。delete-model 移除所选显式模型定义。delete-provider 在一次 models.json 原子写入中移除对应 providers 项及其全部模型、覆盖值和供应商设置；缺少该项返回 NOT_FOUND。Pi 内置目录和 settings.json 仍由既有逻辑读取。默认必须是 Pi 目录中已启用的对话模型。保留已有效的默认身份时，模型修改不能使它变为无效。无查询参数。返回保存后的 GET 投影和 ETag。

先读取快照、验证输入及 Pi 候选配置，再同步核对来源、目录与版本，将候选文件以同目录临时文件原子替换。版本过期返回 VERSION_CONFLICT，缺 If-Match 返回 PRECONDITION_REQUIRED，已选写目标为链接或不可写返回 MODEL_CONFIGURATION_WRITE_FAILED。失败时显示具体错误且保留草稿。并发 API 保存通过提交前同步版本复核串行化，宿主手工写配置须与页面写入协调。部署继续采用当前单进程模式。无需数据库事务、幂等键或更新原生会话历史。

## 4. 页面

左导航底部显示「设置」，使用完整主画布；显示退出时，「设置」位于退出上方。页内展示配置来源、独立的「默认模型」表单和「供应商与自定义模型」列表。各供应商的自定义模型列表独立折叠，默认收起，展开后可编辑或删除模型。供应商名称和供应商级操作始终可见。新增和编辑供应商、模型共用原生模态 dialog、表单及控件。编辑时预填当前配置。模型表单在推理能力旁增加“图片识别”下拉框，选项为Pi缺省/支持/不支持，说明这是图片输入理解能力，保存以API返回为准。选择取消或按 Esc 关闭，保存成功关闭，失败在弹窗中显示错误并保留表单值。保存期间禁止关闭。供应商搜索在当前列表按名称或 ID 忽略大小写匹配；删除确认显示供应商与其自定义模型数量，成功后以 API 返回刷新列表。默认模型下拉只显示 Pi 目录中已经启用的对话模型，保存失败显示既有 ErrorToast。使用 SettingsPage、Button 和共用表单控件。已查阅 AI Elements 官方组件目录，Model Selector 是对话用户选模组件，Prompt Input 是对话输入组件，均无法承载持久配置编辑表单。继续复用现有设置组件，在统一管理表单组件出现时复核。无新增基础可见组件。

## 5. 验收

已运行 `tests/model-settings-api.test.cjs`、`tests/users-api.test.cjs` 和 `tests/session-open-default-model-api.test.cjs`，共 21 项 API 测试通过，类型检查与差异检查通过。使用临时运行目录和全局目录调用 HTTP Route，覆盖互斥来源、默认保存、模型增改删、全局及本地保存、保留认证和其他字段、版本冲突、访客拒绝、无效候选回滚与 Pi 重新读取。另以 `tests/model-settings-api.test.cjs` 验证 `has_guest=false` 时不初始化登录服务，无 Cookie 的同源 GET／PATCH 可读取和落盘，跨来源写入拒绝；该文件三项通过。浏览器与真实模型调用待验收。
