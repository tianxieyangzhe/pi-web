# 10｜工具选择与 Office 文档

工具选择只作用于当前轮。Office 文件通过校验后才写入，取消或失败时保留原件。

[读取、创建和局部更新](#读取创建和局部更新) · [执行与提交](#执行与提交) · [工具选择与运行](#工具选择与运行) · [路径与描述](#路径与描述)

## 功能与验收标准

未单独标注的项目均待复验。

### 读取、创建和局部更新

`TOOLS-001/002/003`

- 用含表格、公式和图片的样例验证读取和更新。
- 更新后仍可解析，未编辑内容保持原样。遇到不支持的格式时报错。

### 执行与提交

`TOOLS-004/005/006`

- 文档操作由 Node 执行。
- 取消或校验失败时保留源文件和已提交产物，清理临时文件。

### 工具选择与运行

`TOOLS-007/011、PSES-028、UI-026`

- 管理员可以多选或清空工具。组合不兼容时禁止发送。
- 管理员默认启用 `read`、`edit`、`write`、`bash`、`generate_image`、`edit_image`，本轮结束后恢复原配置。
- 访客使用管理员指定的工具集合。

### 路径与描述

`TOOLS-008/009/010/012`

- 分别核验源路径、目标路径和派生路径。
- 拒绝后停止对应阶段，工具描述与实际运行模式一致。

## 实现与验证入口

<details>
<summary>代码与接口测试</summary>

- [src/application/tool-catalog-service.ts](../src/application/tool-catalog-service.ts)
- [src/application/document-tool-service.ts](../src/application/document-tool-service.ts)
- [src/infrastructure/pi/document-tools.server.ts](../src/infrastructure/pi/document-tools.server.ts)
- [web/workspace/conversation/tool-picker.tsx](../web/workspace/conversation/tool-picker.tsx)

可用于核对接口的现有文件（本轮未执行）

- [pi-tool-options-api.test.cjs](../tests/pi-tool-options-api.test.cjs)
- [document-tools-api.test.cjs](../tests/document-tools-api.test.cjs)
- [tools-catalog-errors-api.test.cjs](../tests/tools-catalog-errors-api.test.cjs)


状态：文档工具、路径决策接入、两类会话消息配置和共享会话检查工具面板已实现。定向接口与本机独立发布产物验证通过，浏览器和目标服务器待验。

</details>

[功能目录](05-requirements.md) · [数据库模型](02-data-model.md) · [交互模型](03-interaction-logic.md) · [API](04-api.md) · [页面](21-ui-layout.md)

## 1. 目标与模块边界

<details>
<summary>展开详细规则</summary>

- 提供Office文档读取、编辑和生成能力。
- 仿照Goose的每格式一个工具、operation枚举和snake_case参数，用Node.js／TypeScript实现，不引入Rust、Python／uv、通用代码执行、MCP或独立服务。
- 参考[Goose工具定义](https://github.com/aaif-goose/goose/blob/main/crates/goose-mcp/src/computercontroller/mod.rs)。
- 保留Goose操作组织，不复制其可能损坏复杂文档的重建实现。

- 文档范围为DOCX、XLSX、PDF，PPTX不在本期。
- TXT／MD继续使用原生read/edit/write。
- 本期六个接入路径检查的工具是docx_tool、xlsx_tool、pdf_tool、read、edit、write，但配置目录展示全部实际工具，包括bash和web_fetch等已注册项。

- Tools、路径决策、未来用户模块独立。
- Tools仅依赖应用装配层注入的同一个共享checkPath(path:string[])，各工具自己提取路径、处理结果和完成操作。
- 规则、开关、用户信息转换在应用装配层完成，决策契约见[09｜路径决策](09-path-decision-design.md)。
- 此次不实现用户、角色、登录或授权分配。

- 本文件维护Tools专属模型、API、架构及验收。
- 01～05 和 21 保留入口，Workspace专属映射在06。
- 预览和下载复用现有文件入口。

</details>

## 2. 需求与验收

<details>
<summary>验收细节与记录</summary>

代码已实现，验证范围与待验项见 §8。

| ID | 需求及验收条件 |
| --- | --- |
| TOOLS-001 | 按下文DTO读取DOCX正文／标题／表格、XLSX工作表／区域及PDF文本／图片；不支持或超限明确报错。 |
| TOOLS-002 | update_doc创建DOCX，create_workbook创建XLSX，create_pdf生成基础PDF；格式可重新解析，模型不编写脚本。 |
| TOOLS-003 | update_doc、update_cell、update_range更新同一源文件，既有未涉及内容保留，不创建历史版本。 |
| TOOLS-004 | 核心操作由Node库实现，不启动Python或bash处理Office。 |
| TOOLS-005 | 与用户模块无直接业务依赖，可使用配置和受控checkPath独立验收。 |
| TOOLS-006 | Office临时写入、验证、提交及取消遵守§5；提交前失败不覆盖源文件。 |
| TOOLS-007 | Pi记录原生调用／结果，激活与恢复符合§6，只读轮次仅read。 |
| TOOLS-008 | 六工具调用同一个共享checkPath数组接口；<br>首次检查拒绝不执行工具，后续阶段拒绝停止并清理临时文件、不发布产物，返回一个失败路径及description；<br>允许结果静默放行，关闭决策不调用实际决策器。 |
| TOOLS-009 | 未启用路径决策时read/edit/write完整继承SDK原始description、Schema和execute；<br>启用时才切换为受控description并注入路径检查，保留原生返回、差异和错误语义。 |
| TOOLS-010 | 源文件、目标、图片、临时与派生输出由各工具识别检查；不以主path检查替代全部位置检查。 |
| TOOLS-011 | 会话检查中提供全部工具与路径决策复选项，管理员默认 read/edit/write/bash/generate_image/edit_image；目录、请求配置及搜索组合规则符合§6。 |
| TOOLS-012 | 未启用路径决策使用普通描述，启用时整体替换为受控描述；<br>每个运行中的工具始终只有一个description，description切换、checkPath注入和工具快照保持同一模式，不追加或混用描述；<br>路径检查成功静默放行，失败才返回原因。 |

</details>

## 3. 文件与执行上下文

<details>
<summary>展开详细规则</summary>

[查看模型与约束](03-interaction-logic.md#tools)

</details>

## 4. Office工具API

<details>
<summary>展开详细规则</summary>

### 4.1 通用约束

- 类型为Pi注册工具，无Office专属HTTP端点。
- 每工具使用严格operation判别Schema，未知字段与不属于该分支的字段返回INVALID_INPUT。
- 布尔和数值不做字符串强制转换。
- Office工具的所有路径参数（包括`path`、`source_path`、`params.image_path`和`output_dir`）在所属操作要求或提供时均必须是非空字符串，UTF-8≤4096字节。
- 允许相对路径或绝对路径，相对路径按workingDirectory解析，规范化为绝对路径后再交给checkPath，不接受URI、`~`、环境变量或shell展开。
- `output_dir`不存在时按09§4.1检查最近存在父目录的真实位置及身份，待创建位置仍须符合规则。
- 未启用决策时不调用该决策检查。所有格式限额如下：

| 项目 | 限制 |
| --- | --- |
| 工具完整输入 | UTF-8 JSON≤2MiB |
| 单个输入／最终输出文件 | ≤50,000,000字节 |
| DOCX／XLSX ZIP | 展开总量≤50MB、≤10000条目；拒绝重复条目、逃逸位置及超限包 |
| 内容文本 | 单次≤1MiB UTF-8 |
| 工具结果data | 序列化≤512KiB；超限返回LIMIT_EXCEEDED，不返回伪完整数据 |
| XLSX读取／更新区域 | ≤100000格；行1～1048576，列1～16384 |
| PDF读取／提取 | ≤200页；图片≤100张、单图≤20百万像素、总输出≤50MB |
| 单次执行 | 120秒，模型不可修改；取消／超时规则见§5 |

- 资源预检在库加载前执行，压缩包在展开过程中执行累计限制。
- 各工具把已知的输入、输出和附属图片路径合并为一个数组，在内容读取或写入前调用同一个checkPath。
- allowed:true时静默继续，收到拒绝即直接返回拒绝操作及一个失败路径和description，不加载库、不调用原生execute、不产生文件副作用。
- 运行中生成的临时路径按§5.3再次检查。
- 元数据校验可在决策准备时进行。
- 外部链接、远程图片、脚本、嵌入对象和Office外部资源均不自动加载。

### 4.1.1 路径集合与拒绝结果

- 各工具按下表收集本阶段已知路径，在访问这些位置前调用同一个共享checkPath。
- 表中的临时路径在生成后按§5.3再次检查。
- 路径检查通过不返回成功消息，只有拒绝才返回原因。

| 工具／操作 | 首次检查路径 | 运行中追加检查 |
| --- | --- | --- |
| `read` | `path` | 无 |
| `edit` | `path` | 访问前复查目标身份 |
| `write` | `path`及目标父目录 | 无；委托Pi原生execute直接写入，不新增临时保存流程 |
| `docx_tool.extract_text` | `path` | 无 |
| `docx_tool.update_doc` | `path`、可选`source_path`、可选`image_path` | 临时文件路径；提交前复查目标父目录 |
| `xlsx_tool`读取操作 | `path` | 无 |
| `xlsx_tool`写入操作 | `path`、可选`source_path` | 临时文件路径；提交前复查目标父目录 |
| `pdf_tool.extract_text` | `path` | 无 |
| `pdf_tool.extract_images` | `path`、`output_dir`及其父目录 | 随机临时目录和最终目录 |
| `pdf_tool.create_pdf` | `path` | 随机临时文件路径；提交前复查目标父目录 |

```ts
type ToolDecisionDeniedDetails = {
  code: "TOOL_DECISION_DENIED" | "TOOL_DECISION_UNAVAILABLE";
  path: string | null;
  description: string;
};
```

- `source_path`与`path`相同时在路径检查前返回INVALID_INPUT。
- 目标文件、临时文件或输出目录无法纳入允许范围时直接返回TOOL_DECISION_DENIED。
- 共享checkPath返回`allowed:true`时不生成决策工具结果。
- 返回路径拒绝时，六个工具统一返回Pi失败结果，`details`使用ToolDecisionDeniedDetails，文本只提供同一原因的模型可读说明。
- 对于整体输入错误或规则初始化错误，path为null。
- 对于具体路径拒绝，path为被拒绝的路径。
- PATH_DENIED、PATH_INVALID、PATH_UNPROVABLE映射为TOOL_DECISION_DENIED，PATH_CHECK_UNAVAILABLE映射为TOOL_DECISION_UNAVAILABLE。
- 首次拒绝不调用格式引擎或原生execute。
- 后续阶段拒绝停止并清理临时文件、不发布产物。

- 规则初始化错误没有具体访问路径，在受理消息前由application捕获并返回HTTP 409 PATH_RULES_UNAVAILABLE及description，不准备journal、不调用Pi，也不构造工具失败结果。
- PathDecisionSetupError不会进入工具执行阶段。
- 工具提交非数组、空数组或整体限额超限时，checkPath返回PATH_INPUT_INVALID，工具将其映射为Pi失败结果：`content`提供模型可读原因，`details`为`{code:"INVALID_INPUT",path:null,description}`，`isError:true`。
- 工具调用checkPath时必须捕获非预期异常，并映射为Pi失败结果`TOOL_DECISION_UNAVAILABLE`。
- 不得让异常冒泡为成功工具结果，也不得在异常后调用原生execute或格式引擎。
- 关闭决策不触发规则初始化错误。

### 4.2 docx_tool

```ts
type DocxStyle = {
  bold?: boolean; italic?: boolean; underline?: boolean;
  size?: number; color?: string;
  alignment?: "left" | "center" | "right" | "justified";
};
type DocxInput =
  | { path: string; operation: "extract_text" }
  | { path: string; operation: "update_doc"; source_path?: string;
      content: string; params?: { mode?: "append"; style?: DocxStyle } }
  | { path: string; operation: "update_doc"; source_path?: string;
      content: string; params: { mode: "replace"; old_text: string; style?: DocxStyle } }
  | { path: string; operation: "update_doc"; source_path?: string;
      content: string; params: { mode: "structured"; level: string; style?: DocxStyle } }
  | { path: string; operation: "update_doc"; source_path?: string;
      content?: string; params: { mode: "add_image"; image_path: string;
        width?: number; height?: number } };
```

- extract_text按document.xml正文顺序提取段落、标题和表格。
- 表格不丢弃，见返回DTO。
- 不解析页眉页脚、批注、文本框正文，notice明确列出未投影结构，不能宣称完整Word视觉内容。

- update_doc缺省params或mode时append。
- append／structured按换行新增段落，空行保留。
- content必须含非空白字符。
- structured的level限Heading1～Heading6。
- replace的old_text非空，content允许空串表示删除文本。
- 在正文普通段落及表格单元格段落中进行单段内连续精确匹配，跨run可匹配，跨段不可匹配。
- 全文恰一次匹配才允许，0次为EDIT_TARGET_NOT_FOUND，多次为EDIT_TARGET_AMBIGUOUS。
- 未给style时保留首个匹配run的格式，保留未修改run。
- 给style时仅覆盖新文字对应属性。
- 涉及域、修订、超链接或其他不能安全定位的节点拒绝本次替换。

- append／structured／add_image无source_path且目标不存在时创建，存在时更新原文件。
- replace要求有源文件。
- source_path指定时源必须存在，目标不存在。
- 先复制源包再应用本次修改，一次提交目标，不先落盘未修改副本。

- style.size为1～96整数磅，color为六位十六进制字符串。
- 图片仅PNG/JPEG，width／height为1～4096整数像素。
- 均省略使用图片原始像素，给一个则等比计算另一项。
- content作为可选图片说明，空串／省略不添加说明。
- 图片读取位置和目标均纳入检查，不发起图片生成。

### 4.3 xlsx_tool

```ts
type CellData = string | number | boolean | null | { formula: string };
type XlsxInput =
  | { path: string; operation: "list_worksheets" }
  | { path: string; operation: "get_columns"; worksheet?: string }
  | { path: string; operation: "get_range"; worksheet?: string; range: string }
  | { path: string; operation: "find_text"; worksheet?: string;
      search_text: string; case_sensitive?: boolean }
  | { path: string; operation: "get_cell"; worksheet?: string; row: number; col: number }
  | { path: string; operation: "update_cell"; source_path?: string;
      worksheet?: string; row: number; col: number; value: CellData }
  | { path: string; operation: "save"; source_path?: string }
  | { path: string; operation: "create_workbook";
      sheets: Array<{ name: string; rows: CellData[][] }> }
  | { path: string; operation: "update_range"; source_path?: string;
      worksheet?: string; range: string; values: CellData[][] };
```

- 前七个操作沿用Goose组织，create_workbook／update_range是本应用补充生成及批量能力，不声称Goose原有。
- worksheet省略统一首张工作表。
- 工作表不存在返回WORKSHEET_NOT_FOUND，不静默创建。
- 行列均1起始整数，范围仅接受单个正向A1矩形，不接受整列、整行、跨表或多区域。
- update_range必须是非空矩形且尺寸与range完全相同，null清空，不允许稀疏数组。

- 数值必须有限；普通字符串不推导成公式，{formula}使用非空且不以=开头的Excel公式内容，不提供计算结果、不重算公式。
- get_cell／get_range返回已存缓存和公式，日期显示ISO字符串并标记类型，不把缓存当作本轮计算。
- find_text搜索单元格已存显示值，不搜索公式源码。
- search_text非空，case_sensitive默认false，按行列顺序返回最多10000个坐标，更多则LIMIT_EXCEEDED，不悄悄截断。
- get_columns读取首行至实际最高列。
- list_worksheets不输出整表数据。

- create_workbook要求1～50张工作表，每表name为1～31字符、无Excel禁止字符、大小写不敏感唯一。
- rows可空，非空时为矩形，所有输入总计≤100000格。
- 目标存在返回FILE_EXISTS。
- update_cell／update_range本次调用即保存。
- save为读取校验后重新保存当前文件，不维护跨调用未提交缓存。
- 所有修改不保留历史版本。

### 4.4 pdf_tool

```ts
type PdfInput =
  | { path: string; operation: "extract_text" }
  | { path: string; operation: "extract_images"; output_dir: string }
  | { path: string; operation: "create_pdf"; content: string;
      params?: { title?: string; page_size?: "A4" | "Letter";
        font_size?: number; margin?: number } };
```

- extract_text按页返回原有文本顺序，不保证多栏阅读顺序，不做OCR。
- 无文本层的页返回空文本并在notice说明，不伪报解析失败。
- extract_images提取嵌入栅格图片，不渲染整页。
- `output_dir`由模型通过工具参数决定，必须是非空路径，工具不会把输出位置改为源PDF目录或其他默认目录。
- 目录及其父目录按阶段检查。
- 同一源对象去重并记录出现页码，未知编码明确返回UNSUPPORTED_FEATURE，不能悄悄丢图。
- 无嵌入图片成功返回空数组，不创建输出目录。

- create_pdf是本应用补充，content非空白。
- title≤200字符，page_size默认A4，font_size为8～36整数、默认12磅，margin为18～72整数、默认36磅。
- 按换行排版、自动换页，不接受HTML或任意布局JSON。
- 服务端打包一份固定授权可再分发的中文字体及许可。
- 该字体是引擎固定资源，由服务端以固定资源标识加载并把字节交给worker，不接受模型指定字体路径，不加入Session允许目录数组，也不交给用户文件路径决策。
- 不得据此放行任意应用目录文件。
- 模型通过工具的`path`参数决定生成文档、编辑源文件和提取产物的文件位置。
- 字体内部资源位置不属于模型可决定的文档路径。
- 字体选型和嵌入通过§8门槛后才能激活create_pdf。
- 缺字体返回ENGINE_UNAVAILABLE，不回退丢字输出。
- 创建目标已存在拒绝，不提供通用PDF正文修改和Office转PDF。

</details>

## 5. 返回、错误与文件提交

<details>
<summary>展开详细规则</summary>

### 5.1 返回DTO

- Office成功结果统一外壳{operation,file:{path,name,format,size},data,notice:string[]}。
- file描述读取或已提交目标。
- format为docx／xlsx／pdf，size为当前字节数。
- notice不用于掩盖本应失败的写入。
- 以下data结构固定：

| 操作 | data |
| --- | --- |
| DOCX extract_text | {blocks:DocxBlock[]}；<br>DocxBlock为{type:"paragraph",text}／{type:"heading",level:1..6,text}／{type:"table",rows:string[][]} |
| DOCX update_doc | {mode,created:boolean} |
| list_worksheets | {worksheets:[{name,index,row_count,column_count}]}；index从0开始 |
| get_columns | {worksheet,columns:string[]}；空单元格为"" |
| get_cell | {worksheet,row,col,cell:CellResult} |
| get_range | {worksheet,range,values:CellResult[][]} |
| find_text | {worksheet,matches:[{row,col}]} |
| update_cell／update_range／save | {worksheet:string\|null,updated_cells:number}；save为null及0 |
| create_workbook | {worksheets:string[]} |
| PDF extract_text | {pages:[{page:number,text:string}]}；page从1开始 |
| PDF extract_images | {images:[{path,name,size,width,height,pages:number[]}]} |
| PDF create_pdf | {page_count:number} |

- CellResult为{type:"empty"|"string"|"number"|"boolean"|"date"|"error",value:string|number|boolean|null,formula:string|null}。
- 公式结果无缓存时value=null、type=empty且formula保留。
- 未知对象值读操作用type=string和显示文本加notice。
- 写操作不得把未知对象静默转换后保存。

- Pi适配将成功外壳序列化为文本，并将结构化成功数据放入details。
- 不生成另一套业务返回。
- 所有工具失败统一遵循Pi SDK的AgentToolResult结构：`content`包含模型可读的错误文本，`details`包含结构化错误对象，`isError:true`标记工具失败。
- 不返回自定义的`{error:{code,message}}`顶层结构。
- 路径拒绝使用ToolDecisionDeniedDetails，其他错误使用对应的`{code,description}`或具体错误details。
- 调用和结果完整进入原生Pi树，无额外应用对话或工具日志。

### 5.2 错误及副作用

| code | 条件 |
| --- | --- |
| INVALID_INPUT | 参数／分支／范围／数据形状非法 |
| FILE_NOT_FOUND／FILE_EXISTS | 必需源不存在／创建或source_path目标已存在 |
| FILE_ACCESS_DENIED／IMMUTABLE_SOURCE | 文件系统访问拒绝／试图原地修改不可变上传附件 |
| TOOL_DECISION_DENIED／TOOL_DECISION_UNAVAILABLE | checkPath拒绝／检查异常；首次检查失败不执行工具，后续阶段失败停止后续访问、清理临时文件且不发布产物 |
| DOCUMENT_INVALID／DOCUMENT_ENCRYPTED | 格式损坏／加密文件不支持 |
| UNSUPPORTED_FEATURE／ENGINE_UNAVAILABLE | 格式特征不支持／库、字体或能力验证门槛未满足 |
| WORKSHEET_NOT_FOUND | 工作表名不存在 |
| EDIT_TARGET_NOT_FOUND／EDIT_TARGET_AMBIGUOUS | Word替换0次／多次匹配 |
| TOOL_BUSY／FILE_CHANGED | 目标占用／外部身份或内容发生变化 |
| LIMIT_EXCEEDED | 文件、包、输入、结果、图片或单元格限额超出 |
| EXECUTION_CANCELLED／EXECUTION_TIMEOUT | 提交前取消／超过120秒 |
| DOCUMENT_WRITE_FAILED／COMMIT_UNKNOWN | 明确未提交的IO失败／无法确认提交结果 |

- 除COMMIT_UNKNOWN外，Office写失败必须确认尚未发布新目标或替换源文件。
- 错误返回保留主错误，临时清理失败追加message说明受管理残留，不把清理失败伪装为已回滚。
- 不自动重放追加或替换。原生read/edit/write继续使用SDK返回与副作用语义，不套用Office原子保存承诺。

### 5.3 执行与提交

- Office解析和生成在Node worker_threads中进行，每次调用独立worker，worker只接收工具任务、输入字节及必要图片字节，不接收任意代码。
- 主线程负责路径检查、读取快照、限额、锁和最终发布。
- worker不发布源文件或直接扫描目录。
- 取消或超时终止worker并等待退出，丢弃临时结果，主线程不以Promise超时冒充计算结束。

- worker使用固定编译入口及resourceLimits配置，不执行模型脚本。
- 初始限制为256MiB V8老生代，不能把该值声称为包括原生Buffer的硬内存上限。
- 文件／包／图片限额和分批解码共同控制原生分配。
- worker崩溃或退出未交付结果视为未提交的ENGINE_UNAVAILABLE。
- 发布前先构造并校验完整成功DTO，尤其是512KiB结果上限，禁止提交后才发现返回超限而把已写入报告成普通失败。

- 主线程在读取前按真实规范路径获取输入／目标占用，发现占用立即TOOL_BUSY。
- 多个位置排序取得，失败释放已取得占用。
- 读取时保存stat身份及SHA256，提交前重新核对输入和目标父目录身份，源变化返回FILE_CHANGED。
- 该占用仅覆盖本应用文档服务，不覆盖bash或外部编辑器。
- 身份复查降低丢失更新风险，不承诺能阻止恶意外部程序在最终复查后竞争写入。

**已有目标修改**

- 写同目录独占临时文件→校验可解析及限额→fsync临时文件→复查源摘要与父目录→检查取消→短提交阶段rename替换→同步父目录→确认结果。
- 明确创建或source_path副本：同样准备临时文件，使用不覆盖目标的原子发布方式（同文件系统hard-link再解除临时链接，EEXIST返回FILE_EXISTS）。
- 不使用会覆盖已有目标的rename模拟排他创建。
- 目标文件系统不支持该原子发布时拒绝写入，不退回先检查后覆盖。

**进入提交后不再按取消伪报未提交**

- 发布确认成功返回成功；明确未发生返回DOCUMENT_WRITE_FAILED。
- 发布或同步结果不确定返回COMMIT_UNKNOWN。
- 源文件不保留备份，多个源文件不承诺跨文件事务。
- 无SQL事务及耐久任务，不承诺重启exactly-once。

- 所有临时位置使用工具自建随机名且在允许目标目录内，实际创建前提交checkPath检查。
- 如果规则只允许精确目标、不允许临时位置，则拒绝操作，不越权借用其他目录。
- 父目录不存在时只创建已检查且需要的目录，不修改已有权限。

### 5.4 PDF多图输出

- 在模型指定的`output_dir`下构造本次提取的独占临时目录和最终目录，采用全新独占目录，不复用或覆盖旧提取结果。
- 先从输入快照解码所有图片并检查限额，再确定image-0001.png等文件名，统一检查完整输出路径数组。
- 先检查`output_dir`、最终目录和临时目录路径并取得本应用占用。
- 最终随机名若已存在则重新生成并重新检查，不覆盖已有目录。
- 先在`output_dir`下的受管理临时目录写入校验，全部成功后rename发布最终目录并同步父目录。
- 发布前复查最终位置仍不存在，外部竞争的保证边界与§5.3一致。
- 返回只包含已发布的图片路径。
- 无图片不创建输出目录。

- 失败／取消清理本次独占目录，不删除既有提取结果或源PDF。
- 发布状态不确定返回COMMIT_UNKNOWN。
- 不返回“成功的部分图片”。
- 生成目录是本次独立提取产物，不是源PDF历史版本。
- 重复提取会产生新产物目录，不自动清理旧产物。

</details>

## 6. 工具配置与Pi接入

<details>
<summary>展开详细规则</summary>

### 6.1 目录API及页面

- GET /api/tools，无参数／请求体／幂等键，可信本地应用读取许可。
- 返回200、Cache-Control:no-store。
- 只读显式工具注册表及能力状态，不初始化Pi句柄、不调用模型、不写SQL。成功为：

```ts
type ToolCatalogItem = {
  id: string; kind: "tool" | "path_decision";
  name: string; description: string; defaultSelected: boolean;
  available: boolean; unavailableReason: string | null;
  incompatibleWith: string[];
};
type ToolCatalog = { items: ToolCatalogItem[] };
```

- 普通项id和name均为原生工具名称。
- 决策项id为path_decision、kind为path_decision、name为“路径决策”，来自集成层配置元数据而非Pi工具注册。
- 它不进入模型工具列表，不作为第七个调用工具。
- 目录的description是当前目录项唯一的页面说明，不承载两套运行时description。
- 运行时根据decisionEnabled在Pi工具实例中选择普通或受控description。
- 目录列出全部已注册可配置项和决策项，未实现的Office能力不伪装为可用。
- 目录组装错误返回503 TOOL_CATALOG_UNAVAILABLE，不用旧目录伪装成功。
- 认证、权限和参数领域错误按现有错误码返回，跨Next模块边界使用共享isDomainError识别，不误包装503。
- 页面首次读取延迟到本轮Effect清理之后调度，StrictMode重放不发出立即取消的首个请求。
- 卸载仍取消已发请求，真实失败保留报错。

- 目录description只用于页面说明。
- 本轮真正发送给模型的每个工具实例只有一个description。
- `available` 表示工具可调用。
- `docx_tool` 可生成基础版式初稿，使用 `bash` 和 Python 生成的 DOCX 也需排版和审阅后才能交付。
- 工具目录在这两项说明中标注该限制。
- 服务端不得因为GET /api/tools没有decisionEnabled而把两套description返回给客户端。

- 管理员默认选中 read、edit、write、bash、generate_image、edit_image，其余及决策未选。
- incompatibleWith包含目录项id，双方对称。
- 当前path_decision与bash不兼容，未知新工具不能自动声称兼容，注册时必须明确接入能力。
- 该字段属于集成元数据，决策模块不维护工具白名单。

- 会话检查的“工具”页签直接展示复选面板，普通项与决策项相同样式。
- 显示说明、不可用／不兼容原因，不展示路径或范围明细。
- 可多选、全部取消，选项变化不自动取消其他项。
- 不兼容组合在面板就地标记并禁用发送，用户明确取消冲突项后继续。
- 已选择但服务端状态变为不可用的项目保留勾选并报错，不静默替换。

- Esc 关闭会话检查。原生checkbox带标签，页签复用共享Button。
- 运行、压缩、停止、提交或不可发送时禁用配置，不影响文字steer与停止。
- 首次进入显示默认工具；当前页面会话保留已提交／待提交选择，刷新或重新进入恢复默认。不是持久用户设置。
- 评估了 [AI Elements PromptInput](https://elements.ai-sdk.dev/components/prompt-input) 的工具栏和动作菜单。
- 当前会话检查使用项目既有 Button 和原生多选输入，面板内容通过 portal 展示，选择由当前会话输入区维护。

### 6.2 消息配置与确定的组合规则

- 两类既有POST messages增加可选toolOptions:{enabledTools:string[],decisionEnabled:boolean}。
- 配置路径和现有租约、归属、请求许可见04与06。
- 省略时启用read/edit/write/bash、关闭决策。
- 提供时两字段必填、拒绝额外字段，enabledTools为0～128项、不含空名称。
- 以目录的kind=tool且available=true项校验，去重排序后形成规范载荷。
- 决策复选行只映射decisionEnabled，不把path_decision放入enabledTools。

- 显式空数组表示无普通可配置工具，允许decisionEnabled=true但无工具执行。
- 决策打开不自动激活六工具、不自动取消bash。
- 选中集合存在incompatibleWith关系返回TOOL_CONFIGURATION_CONFLICT/409，保留草稿，尚未准备根请求或调用Pi。
- 未知名称为INVALID_INPUT/400，不可用项为TOOL_UNAVAILABLE/409。
- 前端状态不能替代服务端再校验。

- 若没有toolOptions，搜索沿用现有webSearch／toolSearch行为以兼容旧调用。
- 若显式提交toolOptions：web_fetch是否激活只由enabledTools决定。
- 选中web_fetch时toolSearch必须true，未选中时必须false，不一致返回TOOL_CONFIGURATION_CONFLICT，不偷偷补回。
- 页面将两者同步为同一选择，不维护两份互相冲突的草稿。
- webSearch是供应商搜索能力，不属于Pi可配置工具项，仍使用其既有协议／能力校验，可与web_fetch组合。
- 默认工具不包括web_fetch。

- 服务端先校验工具目录、兼容组合和搜索一致性。
- 只有decisionEnabled=true时，才按Session归属读取允许目录数组并校验路径规则可用性，规则初始化失败返回HTTP 409 PATH_RULES_UNAVAILABLE及description，不准备journal、不调用Pi。
- 验证通过后再准备现有根请求journal。
- 配置进入现有请求载荷摘要，普通工具名称顺序不影响幂等。
- 同键异配置按既有IDEMPOTENCY_CONFLICT处理。
- 无配置与显式默认工具按有效配置规范化为相同语义。
- 现有幂等命中时返回原回执，不因为当前目录变化重新执行。
- 原运行结果和unknown门禁保持。

### 6.3 工具描述与路径决策模式

- 六个受路径决策控制的工具为`read`、`edit`、`write`、`docx_tool`、`xlsx_tool`和`pdf_tool`。
- `bash`、`web_fetch`及未来其他工具不因路径决策复选项自动受控。
- 若工具没有实现checkPath接入能力，和“路径决策”同时选中时按§6.2返回配置冲突。
- 路径决策项本身不是Pi模型工具，不需要单独调用。

- 未启用路径决策和启用路径决策是两套完整的工具描述，但每个运行中的工具始终只携带一条description。
- 应用装配层根据本轮是否选中“路径决策”选择其中一套，不能把受控描述拼接到普通描述后面，也不能只修改描述而不注入checkPath。

- `read`、`edit`、`write`的普通模式description直接取所安装Pi SDK工具工厂的原始值，不经过应用改写或翻译。
- 文档中的三条中文用途简介仅供设计阅读，不是SDK原文，也不得用作运行时替代description。
- 它们的受控模式description由本文件定义。

- `docx_tool`、`xlsx_tool`、`pdf_tool`的普通模式description和受控模式description均由本文件分别定义。
- 描述中的“当前范围”由服务端根据当前Project或Workspace确定，但不在描述、工具结果或页面中显示绝对路径。

#### 未启用路径决策：普通描述

**read**

> 读取工作目录文件，支持文本、源码、Markdown、JSON和图片。

**edit**

> 使用唯一的 oldText/newText 修改文本。

**write**

> 创建或覆盖 UTF-8 文本文件。

**docx_tool**

> 读取、创建和更新DOCX文档。使用extract_text读取正文结构，使用update_doc按append、replace、structured或add_image模式修改文档。对于复杂Word结构，先读取并确认支持范围；不确定能否保留原有内容时停止并报告，不要通过重建文档静默丢失格式或内容。

**xlsx_tool**

> 读取、创建和更新XLSX工作簿。使用list_worksheets、get_columns、get_range、find_text和get_cell读取，使用update_cell、update_range、create_workbook和save写入。使用工作表名称和A1区域定位数据；公式不会自动重算，复杂Excel特征不确定时不要覆盖原文件。

**pdf_tool**

> 读取PDF文本和嵌入图片，或使用create_pdf生成基础PDF。使用extract_text读取文本，使用extract_images提取图片并通过output_dir指定输出位置。PDF文本提取不执行OCR，复杂版面和通用正文编辑不在支持范围内；需要修改时生成新的目标文件，不覆盖原PDF。

#### 启用路径决策：受控描述

- 应用装配层根据本轮是否启用路径决策，给每个运行中的工具选择以下其中一套description。
- 任一运行中的工具始终只有一个description，不把两套description同时发送给模型，也不是在普通描述后追加路径提示。
- 文档类工具的普通和受控文本均在下方分别列出。
- 原生三个工具的普通文本以实际Pi SDK工厂返回值为准。

**read**

> 读取当前项目或工作区允许范围内的文本文件、图片和其他可读取文件。先使用路径参数定位文件；本轮每个读取路径都会经过统一路径检查。只能读取当前范围内的路径，无法确认或被拒绝的路径不会执行读取。使用offset和limit读取大文本的必要片段；DOCX、XLSX和PDF的结构化内容使用对应的Office工具读取。

**edit**

> 使用edits数组对当前项目或工作区允许范围内的文本文件进行精确修改，每项包含oldText和newText。各oldText必须在原始文件中唯一匹配，各替换区域不得重叠；所有项按同一份原始内容匹配，不依次匹配前一项修改后的内容。目标路径检查通过后才执行原生编辑，拒绝时返回原因。先读取或取得可靠内容依据；DOCX、XLSX和PDF使用对应Office工具。成功后返回原生差异。

**write**

> 在当前项目或工作区允许范围内创建或覆盖UTF-8文本文件。目标路径会经过统一路径检查；被拒绝或无法确认时不会创建目录或写入文件。仅用于TXT、MD、JSON等文本内容，不用于生成或覆盖DOCX、XLSX、PDF等二进制文档；这些格式使用对应的Office工具。

**docx_tool**

> 读取、创建和更新DOCX文档。使用extract_text读取标题、段落和表格，使用update_doc按append、replace、structured或add_image模式修改或创建文档。文档、source_path、image_path及输出位置按执行阶段经过统一路径检查，新增临时路径在使用前另行检查。首次检查拒绝时不读取或解析；后续检查拒绝时停止操作、清理临时文件且不发布产物。复杂Word结构无法安全保留时返回不支持错误，不通过重建正文静默丢失内容。

**xlsx_tool**

> 读取、创建和更新XLSX工作簿。使用list_worksheets、get_columns、get_range、find_text、get_cell读取，使用update_cell、update_range、create_workbook和save写入。工作簿、source_path和输出位置按执行阶段经过统一路径检查，新增临时路径在使用前另行检查。首次检查拒绝时不打开工作簿；后续检查拒绝时停止操作、清理临时文件且不发布产物。使用A1区域和类型化值，公式不会自动重算；复杂或不支持的工作簿特征返回错误，不静默覆盖。

**pdf_tool**

> 读取PDF文本和嵌入图片，或使用create_pdf生成基础PDF。使用extract_text、extract_images和create_pdf操作，使用output_dir指定图片提取位置。PDF源文件、模型指定的输出位置，以及运行中生成的临时目录和文件，按执行阶段经过统一路径检查。首次检查拒绝时不读取PDF；后续检查拒绝时停止操作、清理临时文件且不发布产物。生成使用服务端固定字体，不接受任意字体路径。PDF文本提取不执行OCR，复杂排版和通用正文编辑不在支持范围内。

- 启用路径决策时，工具描述整体切换为受控描述。
- 真正的允许与拒绝由共享checkPath结果决定。
- 模型不得通过改写描述中的路径范围、传入绝对路径或调用其他工具绕过决策。
- 路径检查成功只允许工具继续，不在模型消息或工具结果中显示成功。
- 路径被拒绝时才返回失败路径和description。
- 路径决策关闭时恢复普通描述和原工具集合。
- 结束、失败、取消后恢复本轮开始前的描述与工具快照。
- 工具描述切换和checkPath注入必须作为同一个本轮装配结果，不能出现描述已受控但实际未检查，或已检查但仍向模型提供普通描述的状态。

### 6.4 激活、检查与恢复

- 决策是独立模块，Office工具和read/edit/write被调用时，先通过共享checkPath入口判断本轮是否启用决策。
- 未启用时入口直接允许，不创建决策实例、不读取规则目录数组、不调用decide，工具按普通模式执行。
- 启用时入口把访问路径数组交给独立决策实例，允许则静默继续，拒绝则返回原因并停止本次操作。
- 开关判断在应用层注入的入口内完成，六个工具不读取页面状态或数据库。

- 页面只提交decisionEnabled。
- 服务端按本次消息的Session归属取得allowedRoots数组：独立项目Session为[所属Project.rootPath]，Workspace Session为所属Workspace全部当前成员项目rootPath。
- 访客强制决策额外按11 USER-033加入成员同级依赖的只读根，写入仍不包含项目或依赖根。
- 不能按页面当前选择的其他项目、单独的默认cwd或模型提供的路径确定规则。
- 仅启用时读取并固定本轮目录数组，再向本轮选中的受控工具提供同一个共享决策入口。
- 未选中的工具不因启用决策而自动激活。
- 路径不作为API字段下发，存储不可变等原有工具约束仍执行。

- 注册用显式extensionFactories和pi.registerTool，不开启外部扩展发现。
- read/edit/write复用当前SDK工厂定义、Schema和原生execute。
- 关闭决策时直接使用SDK原生ToolDefinition。
- 启用决策时保留原生name、parameters/schema和正常execute逻辑，在execute外层增加路径提取与checkPath前置拦截。
- 允许后才调用原生execute，拒绝则直接返回统一错误，不修改SDK原生参数或成功结果。
- 单有效名称、单包装，实际工厂签名须实施时核对。
- 保持原生文本／图片、offset／limit、编辑匹配、差异和错误。
- 工具描述明确Office结构交给专用工具，不用write覆写二进制包。

- 运行前保存原工具集，先应用本轮显式选择，再装配搜索。
- 搜索作用域不能重新加入被取消工具。
- 结束、失败、取消在finally按相反顺序恢复到原快照，不用多个相互覆盖的独立恢复器。
- 内部只读轮次只read且不扩大选择。
- 本轮决策启用时该read也检查。
- steer不接收toolOptions，不在运行中换工具。
- 具体Pi取消信号贯通主线程与worker，worker退出前不能报告工具完成。

- 不改变cwd、nativeRef、session文件及恢复身份，不另建Pi Session。
- 工具只通过所属Pi原生toolCall/toolResult记录，不额外调用prompt、steer、custom message、custom entry或compaction。
- 所有历史及导出保持完整原文。

</details>

## 7. 代码分层

<details>
<summary>展开详细规则</summary>

```text
bootstrap：工具目录、开关、checkPath与Pi装配
infrastructure/pi/document-tools.server.ts：工具Schema、Pi结果映射
infrastructure/pi/native-file-tools.server.ts：原生工厂委托和路径检查
application/document-tool-service.ts：快照、协调、取消与提交用例
application/ports/documents.ts：引擎、文件访问及CheckPath能力
infrastructure/documents/：worker、格式适配、文件提交
```

- domain定义内容、操作与DTO。
- application不直接调用ZIP／XML或文档库。
- 目录用例位于application/tool-catalog-service.ts，route只装配。
- 工具只依赖CheckPath接口，不依赖路径决策实现或用户Repository。
- UI只投影目录与配置API，现有预览／下载按04，无新增文档预览组件。

</details>

## 8. Node能力验证门槛与实施

<details>
<summary>展开详细规则</summary>

| 能力 | npm包／Node内置能力 | 首期状态 | 激活前证据 |
| --- | --- | --- | --- |
| DOCX新建 | `docx` | 新增生产依赖 | 标题、中文、样式和PNG/JPEG插图可重新解析。 |
| DOCX读取／局部修改 | 已有`fflate`＋`linkedom`，配合OOXML适配器 | 复用已有依赖 | 跨run单段替换、表格内文本、追加及图片关系正确；复杂节点不静默丢失。 |
| XLSX读取／生成／编辑 | `exceljs` | 新增生产依赖 | 多工作表、类型、缓存公式、批量区域及源内容保留。 |
| PDF文本／图片 | `pdfjs-dist`＋已有`sharp`（必要时） | `pdfjs-dist`新增生产依赖，`sharp`已存在 | 中文文本、栅格掩码／编码支持范围、同对象去重及输出限额。 |
| PDF生成 | `pdfkit`＋随包中文字体 | `pdfkit`新增生产依赖 | 中文无缺字、换页和字体许可／发布产物可用。 |
| ZIP／XML处理 | 已有`fflate`、`linkedom` | 已存在 | ZIP条目、XML命名空间、关系和安全限制通过验证。 |
| 任务隔离 | Node内置`worker_threads`、`fs`、`path`、`crypto`、`stream` | 无新增npm包 | worker取消、资源限制、文件提交和进程退出行为通过验证。 |

### 8.1 npm依赖声明

Tools实现需要在项目`package.json`的`dependencies`中声明以下生产依赖，并提交对应lockfile变更：

```json
{
  "dependencies": {
    "docx": "9.16.0",
    "exceljs": "4.4.0",
    "pdfjs-dist": "6.5.438",
    "pdfkit": "0.21.0"
  }
}
```

- `fflate`、`linkedom`和`sharp`当前已在项目依赖中，直接复用。
- 实现不得在代码中偷偷引入未声明包。
- `worker_threads`、`fs`、`path`、`crypto`和`stream`属于Node内置模块，不写入npm依赖。
- 若PDF图片解码超出`pdfjs-dist`能力，优先评估现有`sharp`。
- 引入新的图片包、字体包、Office转换程序或OCR引擎必须先更新本设计和依赖清单。

- `package.json` 和 `package-lock.json` 锁定以上版本。
- 目录通过固定 worker 入口检查依赖可解析性，PDF 工具另检查 Noto Sans SC 字体与 OFL 许可文件是否可读。
- 不可用原因指出缺失的固定资源或依赖名，适用于开发和发布两种运行方式。
- 字体和许可证位于 `src/infrastructure/documents/assets/`，来源为 [Google Fonts 的 Noto Sans SC](https://github.com/google/fonts/tree/main/ofl/notosanssc)。
- Next standalone 追踪包括 worker、依赖文件及 PDF 引擎资源。
- 发布脚本从已构建的 standalone 产物复制固定 worker、字体和许可证到 `runtime/documents/`，缺少任何文件时打包失败。
- 两种发布模式均包含这三个文件。
- `--without-node-modules` 使用服务器安装的锁定依赖。
- 引擎在发布目录使用 `runtime/documents/`，源码运行和直接启动 Next standalone 时使用原追踪位置。

- 版本在实施时核对官方API并由package-lock锁定，不使用未验证能力自动降级。
- 只承诺普通DOCX正文段落／表格及普通XLSX单元格。
- DOCX涉及修订／域／嵌入对象，XLSX涉及VBA、外部链接、透视表、图表或未知扩展时，写入先拒绝UNSUPPORTED_FEATURE，读操作可返回支持的内容并附notice。
- 具体包特征检测必须是实现的一部分，不以库“能打开”认定可安全保存。

- 技术验证是实施的首个门槛，设计细化不代表已经取得证据。
- 接口完整后可以开发端口和基础实现。
- 对应格式未通过门槛不得在生产工具集中标记available=true。
- 如部分operation不满足条件，首期整个格式工具标记不可用，不让模型发现半实现的操作。
- 未来按操作发布能力须另改目录契约。

**实施顺序**

- 按本契约完成格式能力验证→执行／提交基础设施→Office与原生工具适配→目录及消息配置→页面。
- 真实模型、浏览器、生产构建遵守项目授权边界。

- macOS、Node v26.6.0 定向验证覆盖三个格式的实际生成与重读。
- 使用临时副本完成 `npm run release`，将发布包移到独立目录启动，`GET /api/tools` 返回三种文档工具均可用。
- 发布包内的 worker 生成 DOCX、XLSX、PDF 并重读 PDF 中文正文。
- 另验证了 `--without-node-modules` 包含全部文档运行文件，以及 standalone 缺少字体时打包失败。
- 通过临时副本运行 `npm run dev`，复现 Webpack 改写动态 `createRequire` 导致三个文档工具不可用。
- 修复后 `GET /api/tools` 返回三项均可用。
- 临时移走中文字体时仅 PDF 工具不可用，并返回缺失的字体名。
- PDF 图片解码支持 RGB、RGBA 和一位灰度栅格，蒙版等未支持类型返回 `UNSUPPORTED_FEATURE`。
- 目标服务器、浏览器及真实模型待验。

定向验证使用临时目录、内存数据库和受控 Runtime：

- `tests/document-tools-api.test.cjs` 验证工具目录、文档生成与重读、局部编辑、独立副本、PDF 图片按对象去重、前置与后续路径拒绝、参数校验和执行前取消。
- `tests/pi-tool-options-api.test.cjs` 验证实际 Pi 工具调用、选择集与空集合、原生执行的路径拒绝及轮次结束后描述和工具集恢复。
- `tests/model-request-failure-api.test.cjs` 和 `tests/workspace-session-api.test.cjs` 验证项目和工作区消息受理、配置冲突、幂等及多根路径。
- 路径决策独立接口验证见[09 §6](09-path-decision-design.md#6-代码位置与验收)。

仍需验收真实模型选用工具、浏览器交互、目标服务器部署和外部并发下的提交边界。

</details>

## 逐项条件与既有记录

<details>
<summary>验收细节与记录</summary>

以下保留需求细节及当时的验证范围。历史状态不代表当前版本已通过。

- **PSES-028 · 独立项目Pi原生工具**　独立项目会话使用read/bash/edit/write，不注册project_*或Bot协作工具。
- cwd为所属项目，角色不限制工具。
- 原生bash可执行已有Python，原生文件工具可读取会话附件。
- 内部read轮次仅启用read，完成/失败/中止恢复；搜索开关可组合。
- 精确恢复与历史project_*原文保留，API参考/预览检查不变，无SQL或历史迁移。
- 工具服从宿主权限，不宣称cwd为沙箱。

原记录状态　已实现；定向验证通过，真实模型待验

- **UI-026 · 对话无额外读写勾选**　项目会话 Composer 不显示读写模式。
- 独立项目工具权限由项目执行策略确定而非角色，实际操作遵循用户请求。

原记录状态　修订中

</details>
