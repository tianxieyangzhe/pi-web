# 19｜文件与变更检查

项目变更来自 Git，本轮变更来自 Pi 的编辑记录。文件预览和下载都按所属目录校验。

[定位与范围](#定位与范围) · [预览与原件下载](#预览与原件下载) · [管理员本地文件](#管理员本地文件) · [文件浮窗与返回](#文件浮窗与返回) · [Git 差异](#git-差异) · [本轮变更](#本轮变更)

## 功能与验收标准

未单独标注的项目均待复验。

### 定位与范围

`CAT-002、PSES-013、FILE-003`

- 项目链接、工作区成员链接和会话附件各自定位到所属根目录。
- 源码定位到指定行，切换文件后忽略旧响应。

### 预览与原件下载

`FILE-001/002/005`

- 分别预览文本、图片、Office 和 PDF，失败时仍能定位原文件。
- FILE-001 从文件检查打开 `.md` 或 `.markdown` 文本时，默认渲染 Markdown。带行号的链接仍定位源码行，预览和下载复用现有文件 API。
- 下载得到原始字节，不生成替代文件。

### 管理员本地文件

`FILE-006、OPT-004`

- 管理员可按宿主路径读取，访客不能访问。
- 仅在 `localhost` 或 `127.0.0.1` 的管理员页面显示宿主打开入口。

### 文件浮窗与返回

`OPT-006/011/017`

- 缩放、最大化和还原后仍能操作。
- 预览失败时定位父目录，返回不越过根目录。
- 不支持持续引用的文件不显示设置参考入口。

### Git 差异

`FILE-004`

- 工作区按当前成员显示变更，工作树和暂存区分开。
- 非 Git 目录或 Git 不可用时仍能浏览文件。

### 本轮变更

`CHANGE-001`

- 只显示原生 `edit` 成功产生的差异，按根路径分组。
- 同名文件不合并，未产生原生差异的命令不补算。

## 实现与验证入口

<details>
<summary>代码与接口测试</summary>

- [src/application/project-file-service.ts](../src/application/project-file-service.ts)
- [src/application/session-file-service.ts](../src/application/session-file-service.ts)
- [src/application/session-file-changes.ts](../src/application/session-file-changes.ts)
- [web/workspace/files/](../web/workspace/files/)

可用于核对接口的现有文件（本轮未执行）

- [project-files-api.test.cjs](../tests/project-files-api.test.cjs)
- [session-file-api.test.cjs](../tests/session-file-api.test.cjs)
- [admin-file-api.test.cjs](../tests/admin-file-api.test.cjs)
- [file-download-api.test.cjs](../tests/file-download-api.test.cjs)
- [session-file-changes-api.test.cjs](../tests/session-file-changes-api.test.cjs)
- [workspace-project-git-api.test.cjs](../tests/workspace-project-git-api.test.cjs)

</details>

[功能目录](05-requirements.md) · [数据库模型](02-data-model.md) · [交互模型](03-interaction-logic.md) · [API](04-api.md) · [页面](21-ui-layout.md)

## 文件范围与验证入口

<details>
<summary>展开详细规则</summary>

| 文件来源 | 路由前缀 | 验收重点 |
| --- | --- | --- |
| 独立项目 | `/api/projects/:id/files` | 项目边界、目录、原件、Git 状态 |
| 工作区成员 | `/api/workspaces/:id/projects/:memberId/files` | 成员归属、同名路径隔离 |
| 当前会话 | 所属会话下的 `files` | 文件预览、下载与打开，不能冒充项目引用 |
| 个人文件 | `/api/me/files` | 本人目录、解析二次核对，见 [11](11-users-design.md) |
| 管理员本地文件 | `/api/files` | 只按管理员许可处理，不向访客开放 |

项目 `changes` 读取 Git 状态，会话 `changes` 读取原生编辑记录。两者的数据来源和空结果分别验收。

</details>

## 逐项条件与既有记录

<details>
<summary>验收细节与记录</summary>

以下保留需求细节及当时的验证范围。历史状态不代表当前版本已通过。

**FILE-006**

- admin本地文件预览不受会话附件目录限制。

**验收**

- 匿名401/访客403。
- 可信管理员及admin预览/下载项目外文件、显式打开。
- 无效路径/目录/缺失/敏感及链接绕过拒绝，普通链接/图片/Office/大文件复用。
- 原Session边界保留，无写入/Pi。

**状态**

- 实现及定向接口验证完成。
- tests/admin-file-api.test.cjs四项通过（admin/可信模式读下载打开、匿名401/访客403、路径与敏感链接、会话存储/Office/图片/大文件）。
- tests/session-file-api.test.cjs六项回归通过（两类会话归属/附件范围及原件下载），补齐该API测试的可信模式设置隔离，共10项通过。
- 均使用临时文件、认证和宿主打开受控替身，不读写用户数据或调用Pi。
- npm run typecheck和git diff --check通过。
- 页面保留用户点击的绝对定位用于后续下载/open，API响应不新增绝对路径。
- 未进行浏览器验收、生产构建或部署。

**OPT-017**

- 文件预览返回所属目录、目录可逐级向上且不越根，复用既有范围API。
- 文件检查预览返回保留原目录，不关闭外层浮窗。
- 无目录API的会话附件不提供目录导航。
- 验收见19，投影见21，状态：代码已接入，类型与差异检查通过。
- 无API变化未新增或运行测试，浏览器待验，未构建/部署。

</details>

## FILE-004｜项目 Git diff 与代码预览

<details>
<summary>展开详细规则</summary>

**工作区链路修复**

- 此前列表固定isGitRepository=false且没有changes适配，导致diff常禁用。
- 现在成员项目目录和Git读取统一复用根路径读取器，专属API与验收记录见06 FILE-004。
- tests/workspace-project-git-api.test.cjs、类型检查及差异检查通过。
- 已有长驻服务需重载新装配，浏览器待验。

**验收**

- 项目文件标题栏显示diff按钮。
- 使用04 文件与变更返回的仓库事实与gitState禁用无Git/非仓库/读取不可用情况。
- 点击读取既有changes API并显示工作区及暂存区原文差异、红绿增删、空状态、未跟踪文件说明、截断和可重试错误，项目切换不串响应。
- 共享代码预览默认显示行号与语法颜色，保留正文、缩进、复制与链接行号定位，未知语言/高亮失败保留原文。
- 模型/API契约不变，无SQL/Pi或历史迁移。状态：代码已接入。
- npm run typecheck与git diff --check通过。
- 复用既有API，未新增或运行API/非API测试，未执行生产构建或浏览器验收。
- 浏览器视觉及交互待验收。

</details>

## CHANGE-001｜Session最新一轮原生编辑差异

<details>
<summary>展开详细规则</summary>

- “文件检查”旁的“本轮变更”仅投影Pi Session已记录的成功edit差异，项目和Workspace一致。
- 只显示最新根请求，steer归原轮。
- 同文件多次编辑依次展示，改后还原也保留原生证据，不承诺整轮文件净变化，不补算write/bash，不调用模型、Git或项目文件采集。
- 面板只显示差异，不显示全文和字节大小对比。

**验收**

- 原生diff逐字保持、正确关联工具路径及分支祖先、同文件多次编辑和还原顺序、排除失败edit及没有原生diff的工具、steer与根边界、运行中/停止/失败后读取、冷打开恢复、下一轮替换与旧轮409、归属拒绝、边界缺失明确不可确认、读取无副作用。
- 删除文件快照端口/存储/执行包装及直接diff依赖。
- 停止读写旧快照/正文目录。
- 本次按用户明确清理要求删除本地退役.data/session-file-changes目录。
- 新增验收：列表按完整项目根路径分组、标题显示目录名且title保留完整项目路径，不同项目同名相对文件分开且可独立选择，组内仅相对路径、单行省略及完整title，文件检查路径横向滚动不占额外高度，长短路径切换对齐。

**状态**

- 代码已实现。
- `tests/session-file-changes-api.test.cjs` 两项Project/Workspace接口场景通过，覆盖原生diff原文、工具祖先匹配、steer/多次编辑及还原、失败/停止记录保留、边界与旧轮拒绝、归属、冷打开及项目目录不可访问仍能读取。
- `tests/session-run-metrics-api.test.cjs` 六项既有统计接口回归通过。
- `npm run typecheck`及`git diff --check`通过。
- 浏览器及真实模型验收待做。
- 本次按用户授权删除本地退役快照目录，共1个文件35,545,453字节。
- 未操作用户服务、数据库或Pi原生历史。
- 相对路径、绝对/相对路径归并、项目根路径返回及跨项目同名文件独立选择已由`tests/session-file-changes-api.test.cjs`两项场景验证，类型检查及差异检查通过。
- 项目路径分组、列表省略与路径栏滚动条占位的浏览器视觉验收待做。

</details>

## FILE-003 会话目录文件链接修复

<details>
<summary>展开详细规则</summary>

**状态**

- 已实现，API定向验收通过。
- 实际Word链接指向应用.data/session-files内所属Pi会话目录，被项目路径解析误拒绝。
- 新增两类会话文件预览/下载API，通过数据库nativeRef限定目录。
- 点击文件链接先打开预览，下载按钮固定预览左上角。
- 当前会话文件可读，其他会话/目录越界拒绝。

**实际验证**

- tests/session-file-api.test.cjs新增4项，直接验证两类Session API的绝对回复路径预览→返回相对路径下载、原件字节/中文名、跨会话/任意宿主路径/符号链接/敏感路径拒绝、归属/缺失/无nativeRef错误。
- 结合tests/file-download-api.test.cjs的9项共13项通过。
- npm run typecheck、git diff --check通过。
- 另只读核验用户所述实际0024oceanbase数据库适配.docx存在、17274字节，路径位于其原生Session ID派生目录；不改文件或历史。
- 未编写或运行非API测试、全量测试、生产构建或浏览器验收，未启停用户服务或改数据库。

</details>

## FILE-002 Excel、PPT与PDF预览

<details>
<summary>展开详细规则</summary>

**状态**

- 已实现，API定向验收通过。
- 独立项目与Workspace复用FILE-001 API与文件浮窗，Excel(.xlsx)按工作表展示单元格、PPT(.pptx)按幻灯片展示文字与表格，PDF浏览器原生页预览。
- 原件下载保留。旧.xls/.ppt明确提示转换或下载。
- Excel不重算公式、日期保留存储值，PPT不保证图片/动画/主题版式。
- PDF浏览器支持情况需现场确认。

**实际验证**

- 仅修改tests/file-download-api.test.cjs，9项API接口测试通过（既有5项、新增4项）。
- 两类API覆盖工作表/幻灯片关系顺序、共享/内联字符串及转义名称、单元格位置和缓存/无缓存公式、PPT文本/表格、PDF元数据/签名/下载MIME和字节、损坏/实体定义/旧格式/投影上限回退，兼验Word与原路径/容量限制。
- npm run typecheck及git diff --check通过。
- 未新增或运行组件/函数/页面测试，未运行全量测试、生产构建或浏览器验收。
- 使用临时文件与受控服务，无用户文档/数据库修改、Pi调用、第三方上传或服务启停。

</details>

## FILE-001 生成文件下载与预览

<details>
<summary>展开详细规则</summary>

**状态**

- 已实现，API定向验收通过。
- 两类会话中的真实项目文件链接打开现有文件浮窗。
- DOCX可预览标题、表格、段落及代码内容并下载原件。
- 其他不支持预览的文件仍可下载且明确提示。
- 下载中文名/字节完整；不存在、跨归属、敏感路径、越界符号链接拒绝；失败不伪造成功。

**实际验证**

- tests/file-download-api.test.cjs共5项通过，直接调用Project Route Handler及Workspace API，临时文件验证中文名/MIME/长度/no-store,no-transform/nosniff、下载字节不变、Word标题与7个表格和代码块、HTML仅作为数据、纯文本/损坏Word/二进制回退、路径/归属/目录拒绝及512KiB预览和50MB下载边界。
- npm run typecheck、git diff --check通过。
- 仅新增API接口测试；未写页面/组件/函数测试，未运行全量测试、生产构建或浏览器验收。
- 测试文档为临时夹具，不代表已检查用户所述实际文件。
- 不修改用户文档、不迁移数据库、不调用模型或启停服务。

- **UI-011 · 项目优先布局与文件**　侧栏浅灰蓝、文字中性、选中浅绿；导航可收缩。
- 文件树非 Git 也可用，文件浏览与预览按 UI-042 合并在独立文件弹窗中，路径显示项目绝对根目录，代码预览不用深色背景

原记录状态　代码已实现；文件弹窗最小DOM通过，视觉待验

</details>

## PSES-013｜回复文件链接

<details>
<summary>展开详细规则</summary>

**目标**

- 点击本地源码链接在文件非模态浮窗预览而不跳转。
- 所属项目路径经现有文件读取 API 校验，行号定位，切换会话丢弃旧响应，外链正常，失败保留对话并报错。无模型或存储变化。
- 状态：既有文件读取和链接映射由 tests/file-link-preview.test.cjs
  - tests/markdown-response.test.cjs 共 5 项验证。
- 本次弹窗容器、关闭与失效响应已由最小 DOM 测试验证，见 §16。
- 真实浏览器视觉和原生交互仍待验收。

- **OPT-004**　文件预览的“打开”仅在浏览器location.hostname精确为localhost或127.0.0.1且当前身份为管理员时显示。
- IP、其他域名及IPv6不显示，个人文件不显示。
- 该规则只决定入口，不证明浏览器和宿主必然同机。
- API继续执行原身份与路径校验。

- **OPT-006**　文件检查及会话链接打开的文件预览统一复用启用resizable的AuxiliaryDialog，初始尺寸/位置、标题栏拖动及方向键移动、视口边界、关闭按钮/Esc/左侧点击关闭和重开复位行为一致。
- 两者均支持四边及四角拖动缩放，悬停显示对应方向光标，不限于右下角。
- 拖动左/上边时对侧保持不动，四角同时调整宽高，使用pointer capture，抬起/取消/失去capture立即结束。
- 最小宽360px、高240px（窄屏以可用视口为上限），保留8px视口边距。
- 最大化时禁用边框缩放，还原后恢复。
- 标题栏在关闭旁增加同款最大化/还原按钮。
- 最大化使用视口减8px边距，退出恢复原位置与尺寸。
- 视口变化重新约束，内容随尺寸填满并独立滚动，标题与操作始终可达。
- 关闭重开不保存尺寸。左右分栏时左侧文件树固定280px、不随弹窗缩放或最大化变宽，右侧预览填满剩余区域。
- 无预览及窄屏沿用既有布局，覆盖项目/Workspace/我的文件。

- **OPT-007**　从对话文件链接打开的项目文件预览同样显示“设置参考文件”，使用当前会话持续参考API及真实项目ID/相对路径。
- 工作区使用其成员项目。会话目录/访客个人文件没有项目归属时不伪造参考。
- 重复引用、未就绪、运行/压缩/停止及无lease禁用。
- 失败保留清单，切换/关闭丢弃晚反馈。

- **OPT-011**　所有不可预览文件（binary或预览加载失败）统一打开父目录定位，隐藏“设置参考文件”。
- 可正常预览文件保留该动作。
- 点击安装包等binary链接，在预览窗口打开其父目录并选中目标文件，提供下载与按OPT-004许可显示的资源管理器入口。
- 安装包只返回元数据和正常说明，不因无法展示正文报错。
- dist/build产物目录可浏览和下载，敏感文件和真实越界仍拒绝。
- 实际读取失败时仍尝试展示父目录，并保留API原因/大小未知。
- 下载和打开独立核验。项目、工作区成员与个人目录使用各自列表API。
- 没有目录列表端口的会话附件保留文件定位。

- 定向运行 `tests/file-download-api.test.cjs` 的“file APIs retain text…”及“both APIs reject missing…”两项通过，增加所报DMG文件名的二进制预览提示/原始字节下载覆盖，并复验敏感、越界、缺失、目录及跨归属拒绝。
- 以临时INIT_CWD关闭测试环境访客模式，不改运行配置。
- 类型与差异检查通过。没有启动用户服务、写入用户库、执行迁移、生产构建、真实模型或浏览器验收。
- 目录定位和不可预览文件动作只做代码接线审查，不能用API测试声称视觉验收通过。

**OPT-011补充修正**

- 适用于所有不可预览文件，包含未知二进制、旧Office、损坏文档、超限及图片/PDF加载失败。
- 父目录列表与目标文件信息同时显示。
- 普通格式说明使用就地文本，下载/打开操作失败仍保留真实错误。
- 仅不可预览时隐藏“设置参考文件”，正常预览保留。
- dist/build按普通产物目录读取，自动材料发现仍忽略两目录。
- 新增并实际运行 `tests/file-download-api.test.cjs` 的“unsupported files in output directories…”用例，与“file APIs retain text…”及“both APIs reject missing…”共3项通过：覆盖两范围父目录列表及原字节下载、DMG/任意二进制/旧Office/损坏文档、受控文件管理器定位和敏感文件拒绝。
- 类型和差异检查通过，浏览器交互未验收。

**OPT-017**

- FilePreviewPane在有真实返回动作时显示“返回上一级”，文件检查中关闭内层预览并保留原列表目录。
- 对话文件链接在有同范围list API时切回文件所在目录且不关闭浮窗，继续复用FileBrowser。
- FileBrowser增加逐级返回按钮，根目录禁用，保留原返回根目录。
- 项目、Workspace及我的文件统一，附件缺少list API时不伪造目录或扩大范围。
- 无模型/HTTP契约变化，不调用Pi、不改持久配置。
- 页面规则见21，Workspace见06。

**状态**

- 代码已接入，类型/差异检查通过。
- 未新增或运行测试、未构建/部署，浏览器待验收。

</details>
