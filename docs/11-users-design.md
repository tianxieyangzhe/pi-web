# 11｜用户设计

RECENT-001：日常为普通预置Project，访客仅在projectIds已授权时可见/创建本人guest_sessions，现有资源归属/工具/敏感文件规则不变；不得因新增最近会话给访客分配应用目录、全量资源或管理员会话。预置准备接口仅管理员；不新增访客scope/字段/Schema或迁移。

## OPT-009/010｜访客会话整理

访客仅可整理本人guest_sessions：排序的完整行重插以user_id、scope及project_id/workspace_id约束；只改created_at，user_id/归属/原生身份/创建键/其余列逐值保留，现有触发器/外键/唯一约束维持，失败事务回滚。不改Schema或执行历史迁移。归档文件身份包含当前userId，管理员为null；文件归档/DTO及API见02/03，对其他身份或未授权资源返回404。新增整理入口不授予项目管理或files/open许可。OPT-011的dist/build目录按普通授权项目路径读取，仍受敏感文件和只读策略限制；安装包所在个人目录沿用个人文件列表/下载接口，不增加宿主打开许可。归档仅列表组织，不是终止访客活动。


状态：用户／认证后端、登录与管理API、Session授权入口、受控工具、用户文件API、登录页及用户管理页面已接入；整体功能仍未完成接口验收。开启模式不再用全站503代替授权，未登录业务请求由应用层返回401，未授权资源返回404或403。本文集中定义用户模型、认证、管理API、文件权限及Pi集成；本次实现以本文为用户专属权威，不自动修改运行配置或历史数据库。

## 1. 范围与依赖

本应用的“用户”指访客。面向使用者的导航、页面标题、字段、操作与提示统一使用“访客”，例如“访客”“访客管理”“访客名称”“编辑访客”；admin仍明确称为“管理员”。内部User／users类型、表、API路径、字段及错误码保持既有命名。系统永远只有一个管理员，账号固定为admin、密码固定为admin，不提供修改入口。其他账号全部是访客，不建设可配置角色系统。

本设计基于[09｜路径决策](09-path-decision-design.md)和[10｜Tools](10-tools-design.md)：用户模块保存身份和授权事实；应用集成层把这些事实转换为工具许可及路径规则；路径决策不认识用户、工具或操作；工具不访问用户Repository。

本文定义用户专属事实及未来集成目标。09、10现有的单规则装配、可关闭决策、默认四工具和路径来源是已有基础设计；接入用户后采用本文的访客约束。本文不表示现有实现已经支持这些约束，也不要求在本轮修改已有文档。实施集成时必须显式完成差异适配，不能直接沿用基础默认值作为访客权限。

### 1.1 settings.json启动配置

访客模式使用settings.json顶层布尔字段has_guest，默认false。服务端启动时读取所选settings.json并固定该值；省略字段表示关闭，只接受JSON布尔值true／false，字符串"true"、字符串"false"、null、数值及其他类型均报告配置错误并阻止启动。不读取同名环境变量，也不允许环境变量覆盖文件配置。

配置来源沿用01的应用级配置规则：从01选定的共用目录读取settings.json。运行目录只要存在settings.json或models.json就不读取全局settings.json。选定目录缺少settings.json时has_guest默认false。空文件、损坏JSON或权限错误报告配置错误，不能回退掩盖。应用层只消费has_guest，不读取、不校验、不要求user_auth_secret或任何认证密钥；其余Pi配置继续交给现有Pi适配，不改变模型参数解析规则。

启用示例（合并到现有settings.json，保留该文件其他配置）：

```json
{
  "has_guest": true
}
```

不新增可配置认证密钥。登录Cookie的签名材料由进程启动时随机生成并只留在内存，不写入settings.json、不展示、不下发、不传给LLM；进程重启后密钥和登录登记一并消失，所有人重新登录。已有文件中的user_auth_secret即使存在也忽略，不因此报告配置错误。

- has_guest=false：保持现有可信单管理员使用方式，直接进入应用，不强制登录；不开放访客身份进入。访客的资源过滤、强制决策、工具限制和用户目录上下文不作用于管理员，不改变管理员原有代码修改能力。
- has_guest=true：启用访客模式，登录页面生效；管理员和访客均须先经服务端确认身份，访客适用本文全部资源、工具和路径约束。开启模式不把所有调用者变成访客，admin仍是唯一管理员。

开关只在服务端进程启动时固定，不通过页面修改，不使用客户端可写值决定权限，不在运行中热切换。模式切换须由操作者修改所选settings.json并重启应用，本轮不操作服务。关闭模式仅允许创建／修改访客记录，不允许访客登录、使用或删除访客；既有单管理员业务继续保留。关闭模式不生成签名材料、不读取任何认证密钥字段，不删除users记录、资源集合、用户目录或已有会话；开启模式不自动迁移旧库或分配历史资源。

### 1.2 关闭访客模式的兼容契约

has_guest缺省或明确false时，现有管理员业务必须与接入用户模块前保持一致。本节是关闭模式的优先适用规则；后文登录、受理、Schema、工具和订阅规则不得被无条件套入现有业务链路。

| 边界 | has_guest=false必须保持的行为 |
| --- | --- |
| 页面入口与身份 | 直接进入现有应用，不跳/login，不要求admin/admin；不挂载登录／退出、clientId生成、Web Locks、认证广播或登录名额检测。新增用户管理仍按已批准范围提供创建／修改入口，不改变原页面业务许可 |
| HTTP与SSE | 原业务API沿用现有入参、返回、归属、Origin及访问边界，不新增Cookie、nonce、clientId或users集合检查，不因缺少Origin／认证头拒绝过去可用的请求；SSE与文件下载不新增认证失效事件或身份重连 |
| 模型与工具 | 模型、助手、技能、扩展、cwd及原生Pi恢复沿用现有流程；bash仍为原生bash，其他工具及可选路径决策按10原配置使用，不强制决策、不固定访客工具、不追加用户XML或限制输出目录 |
| 执行与幂等 | 沿用原lease、Session锁、journal、载荷摘要和重放规则；不要求users记录存在，不把新增userId／revision／nonce或访客配置指纹加入旧业务摘要，不额外创建用户受理门禁 |
| Schema与启动 | 既有合法基线库不因缺少users而拒绝原业务；目标users结构兼容时可用新增管理能力，不自动迁移。users专属结构检查或访客Runtime能力不可用均不阻断原管理员业务；不存在须配置的认证密钥；原业务本身已有Schema检查保持不变 |
| 访客历史状态 | 已有兼容users时仍尝试执行§8.5的启动离线重置；失败报告管理能力不可用，只关闭新增用户管理，不阻断原业务启动或擅自修库。无users或不兼容则跳过用户重置并禁止用户管理写入 |

关闭模式的新用户管理API、/auth/session及显式GET /tools?audience=guest是新增能力，仍可使用本文各自的Schema、参数及同源校验；这些检查只能影响新接口。/auth/login、force-logout、访客删除及/me/files均不可用于开启访客能力；关闭模式下不得签发访客Cookie。运行中不切换模式，启动分支决定原业务或认证业务的装配，不能以运行时异常回退来混用两种模式。

## 2. 需求与验收条件

下列需求为当前目标设计，全部待实现、待验收；设计完善不代表迁移或运行行为已经生效。

| ID | 需求与验收条件 |
| --- | --- |
| USER-001 | 用户身份仅存users，访客业务会话独立存guest_sessions；无is_admin字段；admin是唯一管理员，密码固定admin，禁止新增第二个、改名、删除或停用admin。 |
| USER-002 | users直接保存拥有的独立项目集合和工作区集合；服务端核验真实调用方及集合归属，不能只凭客户端资源ID、租约或随机ID授权。 |
| USER-003 | 管理员配置访客可用项目／工作区，访客在获授资源下创建Session；会话仍定位Project或Workspace；访客会话按USER-031独立存储并归本人所有。 |
| USER-004 | 访客必定开启路径决策，不能通过省略配置、关闭选项、直接请求或恢复历史工具集合绕过；获授bash时只能使用§5.4的受控检索实现。 |
| USER-005 | 项目／工作区只允许读取；edit、write及Office写入不能修改项目／工作区文件。只有管理员能修改代码。 |
| USER-006 | 访客创建、编辑文件和生成文档、提取图片及临时产物只能位于运行目录users下自己的名称子目录；拒绝其他用户目录、越界及符号链接绕过。 |
| USER-007 | LLM通过服务端系统上下文获得真实用户输出目录，并在工具参数中主动使用其绝对路径；自定义助手不能移除该上下文。 |
| USER-008 | 读取规则与写入规则分别装配，文档源与目标分别检查；检查拒绝或不可用时不继续被拒绝阶段，保留10的取消、原子提交及unknown语义。 |
| USER-009 | 权限覆盖工具、既有HTTP接口、目录与SSE订阅；跨用户资源不能通过直接读取、订阅、导出或恢复取得。 |
| USER-010 | 管理员导航的“访客”入口位于“助手”下方，进入展示访客管理列表（含固定管理员行），列表与创建页的导航、主画布和返回行为沿用助手入口形式；页面可见文案统一称访客，admin称管理员。 |
| USER-011 | 创建访客时填写名称，选择项目／工作区集合及工具；资源默认不选，普通工具默认全部屏蔽，保存空工具集合不会回退到默认四工具；路径决策固定开启。 |
| USER-012 | 用户列表始终至少包含固定admin，系统仍仅允许一个admin；admin不允许编辑、删除、改名或停用，页面与服务端同时执行限制。 |
| USER-013 | 启动从settings.json读取布尔has_guest，默认false，不读取环境变量；遵循本地整份优先及文件不存在时全局回退。false保持可信单管理员直接使用，true启用登录与访客权限；非法值报告配置错误，不热切换、不修改历史数据。 |
| USER-014 | 页面刷新时先用中性的加载状态等待 GET /api/auth/session，认证成功直接显示工作台，确认未认证才显示登录页。读取失败显示可重试的错误状态。has_guest=true时未登录进入登录页，业务API拒绝未认证调用；admin使用固定admin/admin，访客成功登录后仅进入授权资源，失败留在登录页，不以页面跳转替代服务端认证。 |
| USER-015 | 访客密码仅存scrypt哈希；签名Cookie、主动退出与管理员强制下线不新增表；每次请求重读用户事实。开启访客模式后，管理员和访客均在导航底部看到“退出”，显式调用既有退出API，等待时禁用重复操作，成功返回登录页；关闭模式不显示退出。 |
| USER-016 | 创建用户同时创建对应目录，创建不依赖认证密钥；目录／SQL失败有明确结果，失败不收养已有目录、不清理他人数据。 |
| USER-017 | 用户表保存服务端维护的在线状态；在线用户不可修改权限，更新与登录互斥；管理员可先独立强制下线，完成后另行修改。 |
| USER-018 | 用户文件列表、预览、下载和删除使用当前访客的个人目录；拒绝跨用户及符号链接路径，输出不借项目文件API绕过。 |
| USER-019 | 改造现有两类Session的创建、打开／恢复、发送及配置流程，统一装配调用方运行上下文；保留原API路径，不新建访客Session API，不接受客户端系统提示词或权限覆盖。 |
| USER-020 | 访客页面不挂载工具入口；工具集合由管理员配置并由服务端固定装配，访客不能新增或取消工具，直接提交toolOptions／toolSearch或读取工具配置目录均拒绝；不可用工具不静默剔除。 |
| USER-021 | 访客获授bash后使用只读受控实现，支持&&、管道及封闭命令／参数集；逐阶段报告退出信息，单阶段退出不等于全部失败；AST全量预检、递归逐路径检查、有界流和取消贯通，不降级原生bash。 |
| USER-022 | 创建访客创建对应目录；访客模式下删除离线访客同时删除对应目录，在线拒绝、admin拒绝；关闭访客模式只允许创建／修改，密钥不生效。 |
| USER-023 | 每次重启在接收请求前将所有访客online_status重置为offline，清空登录登记并要求重新登录；两种has_guest模式均执行，不改变启停、密码、授权、目录或会话事实，重置失败在开启模式阻止启动，关闭模式只禁用用户管理、不影响原业务。 |
| USER-024 | 全应用同一时刻最多一个访客登录，admin不占名额；同账号同clientId验证密码后复用凭据，其他已验证访客登录自动撤销旧登录，调用既有下线收尾并等待完成后签发新nonce。旧凭据立即失效，登录页提醒再次登录会使原登录下线；收尾中不允许新登录穿透。 |
| USER-031 | 访客会话独立持久化于guest_sessions；按本人user_id与资源许可双重校验，不能读取管理员／其他访客会话。创建／幂等／native绑定／恢复／导航／订阅不读写原会话表，原记录及Pi文件不自动迁移。接口及历史库升级分别验收。 |
| USER-025 | 全部Route及共享订阅先执行身份与范围许可；未列入访客许可的管理、宿主操作、MCP及图片工作台接口默认拒绝，catalog和navigation只返回可见资源。 |
| USER-026 | 管理员按访客模式取得工具候选和实际可用性；用户列表订阅提交后的用户事实，不轮询、不把UI缓存当修改许可。 |
| USER-027 | 用户产物定位由认证后的文件解析API转换为用户根内相对路径；原始Pi历史不改写，解析与读取分别核验路径。 |
| USER-028 | 登录签发与nonce登记、操作受理与下线门禁串行；删除先持久化准备标记再改名，崩溃可按SQL与目录身份恢复，不删除或收养身份不明的数据。 |
| USER-029 | 浏览器随机clientId持久保存并在访客登录时提交，与唯一登录nonce绑定；不采集硬件指纹、不证明物理设备唯一，允许复制标识与凭据，不新增用户字段、请求头或在线检测。 |
| USER-030 | has_guest缺省／false时，原管理员页面、API、SSE、工具、路径决策、模型、lease、幂等及旧库使用按§1.2保持现有行为；新增用户能力不可用不阻断原业务，不引入登录、clientId、认证Origin校验或访客限制。 |

## 3. 持久模型：用户与独立访客会话

### 3.1 表数量与关系

新增的独立持久事实是用户身份、启停状态、拥有的资源集合和工具许可。全部集中到users，不新增角色表、权限表、用户资源关联表、用户目录表或登录会话表。

本范围新增users和guest_sessions两张表（本次相对已有users目标增加1张），不合并或退役既有表。独立持久事实为访客拥有的私有会话及其唯一Pi身份；原sessions／workspace_sessions继续承载管理员会话。拒绝只加过滤字段而继续共用旧会话表的方案；不为项目／工作区各建访客表，使用scope和受约束外键表达两种归属。Project／Workspace不加user_id，资源许可仍唯一存于users集合，guest_sessions.user_id表达会话所有者。

```text
Project ── sessions（管理员） ── 独占Pi Session Tree
Workspace ── workspace_sessions（管理员） ── 独占Pi Session Tree
users ── guest_sessions ── Project 或 Workspace／默认WorkspaceProject
                      └─ 独占新的Pi Session Tree
users.project_ids／workspace_ids ── 资源读取许可（不授予旧会话）
users.name ── 派生 <运行目录>/users/<name>
```

用户自身不拥有Pi transcript。用户目录是普通磁盘目录，不是文档注册表、历史版本库或第二份对话存储。

### 3.2 users字段

| 字段 | 类型与约束 | 职责 |
| --- | --- | --- |
| id | TEXT PRIMARY KEY，稳定且不可变 | 用户身份 |
| name | TEXT NOT NULL UNIQUE，创建后不可变 | 用户名称及对应子目录名 |
| status | TEXT NOT NULL，enabled或disabled | 启停事实；admin固定enabled |
| project_ids | TEXT NOT NULL，默认JSON数组[] | 拥有的独立Project ID集合 |
| workspace_ids | TEXT NOT NULL，默认JSON数组[] | 拥有的Workspace ID集合 |
| allowed_tools | TEXT NOT NULL，默认JSON数组[] | 管理员配置的固定工具名称集合，访客不能增减；创建时默认全部屏蔽 |
| created_at | TEXT NOT NULL | 创建时间 |
| updated_at | TEXT NOT NULL | 最近修改时间，UTC ISO字符串 |
| password_hash | TEXT，访客必填，admin为NULL | scrypt算法参数、随机盐和派生值；不保存明文 |
| revision | INTEGER NOT NULL DEFAULT 1，正整数 | 用户配置版本；每次更新递增，用作ETag及凭据失效依据 |
| online_status | TEXT NOT NULL DEFAULT offline，online或offline | 服务端维护的在线状态，恢复与维护规则见§8.5；表单不可写 |
| login_ip | TEXT或NULL，默认NULL | 最近一次登录的来源IP记录，无法可靠取得时NULL；只用于管理员查看，不参与认证、在线判断或请求拦截 |

不设置is_admin、角色字段、用户目录绝对路径或访客可关闭的决策字段。管理员通过name精确等于admin识别，其他用户不能占用该保留名称。管理员密码由服务端固定校验，不在表中保存管理员密码副本。

三个JSON列均是有明确元素类型的字符串数组，不能变成任意授权JSON。数据库CHECK json_valid且json_type为array，application检查全部元素为非空字符串、去重排序、引用存在性和工具合法性；数组元素约束不使用SQLite CHECK不支持的子查询。status与online_status各自使用枚举CHECK；created_at及updated_at写入服务端UTC ISO时间，id使用服务端UUID。访客offline时login_ip必须NULL；online允许NULL，收尾中允许online且login_ip为NULL。数据库不将online等价为IP非空或活跃连接。增加部分唯一索引CREATE UNIQUE INDEX users_one_online_guest ON users(online_status) WHERE name <> 'admin' AND online_status = 'online'，从SQL约束全应用最多一个online访客，不新增表或占位用户。收尾期间保留online继续占名额；admin不进入该索引。集合不保存项目路径、WorkspaceProject ID或Session ID。工作区成员关系沿用Workspace自身模型，不重复存入用户表。

唯一name约束保证admin至多一条；初始化建立该保留行，应用与数据库保护共同禁止编辑、删除、改名或停用admin，保证正常可写目标库中始终一条。admin行不是资源集合编辑或工具许可编辑的目标；其管理员权限由固定身份决定，不因保留行中的访客集合字段为空而失去管理能力。访客通过管理员创建时设置的密码登录；哈希及版本保存在本表，不新增凭据或登录会话表。数据库CHECK约束admin的password_hash为NULL，访客password_hash非空；revision为正整数。admin行固定id='admin'、status=enabled、三个集合=[]、password_hash=NULL、login_ip=NULL、revision=1；创建时间与更新时间初始化后不变。admin行建立后仅允许服务端维护online_status，其他列由BEFORE UPDATE触发器逐列比较并禁止变化，BEFORE DELETE触发器禁止DELETE；访客id、name与created_at也禁止更新。不得以INSERT OR REPLACE绕过，Repository禁止该写法；BEFORE INSERT在已有admin时拒绝新行使用id='admin'或name='admin'，不依赖SQLite替换操作是否触发DELETE触发器。初次保留行只允许固定id与name同时为admin；其他行不得使用该id或保留名称，数据库与application共同校验。

### 3.3 名称与目录身份

name使用NFC规范化，1～64个Unicode码点、UTF-8不超过192字节，不允许首尾空白、控制字符、路径分隔符、NUL、.、..、字符<>:"|?*、Windows保留设备名（含扩展名形式）及末尾点；避免用户目录名被09解释成glob，或在目标文件系统不可创建。保留名称判定为NFKC(name).toLowerCase()等于admin；拒绝Admin及全角等兼容形式，不采用含糊的视觉相似字符判断。另拒绝以.user-delete-开头的名称（忽略ASCII大小写），该前缀仅供§8.5.2删除恢复使用。数据库名称唯一之外，还须检查目标文件系统的实际重名情况，避免大小写或规范化差异造成两个用户共用目录。

用户目录由服务端根据稳定运行根与已认证用户name派生；创建后名称不可修改，避免隐式搬迁文件。不得复用来源和身份未确认的已有目录。用户目录根及其下访问位置沿用09的真实路径、符号链接和身份复查约束。

### 3.4 资源集合写入

首期由管理员创建和维护项目／工作区，再在用户管理中为访客选择资源集合；访客可以在已授资源内选择会话默认项目，不能增减本轮工具、修改工具授权、自授资源或修改根目录。访客对Project／Workspace配置写入、成员增删、规则生成及删除均返回FORBIDDEN/403。本文的“用户配置项目／工作区”指配置其可用集合，不开放任意宿主目录注册。

每个独立Project或Workspace首期最多授予一名访客；管理员始终能管理所有资源。分配时在同一SQLite写事务内使用json_each检查其他users行的集合，发现重复返回RESOURCE_ALREADY_ASSIGNED/409。不同资源记录即使路径相同也不因此共享身份，但分配时全部真实根均须按受保护存储位置核验，不能与users、应用数据根、Pi历史根或已选应用配置／凭据存储位置重叠；项目内部普通.env／*.key等文件按§5.4.4敏感文件策略屏蔽，不因项目中存在这些文件而拒绝整个项目。users目录与项目根任一方向重叠都不得分配，不能把应用运行根作为访客项目根；应用自身源代码如需读取须选择不包含敏感运行数据的独立源码目录。

资源授权只授予资源读取与创建本人访客会话的许可，不包含管理员或其他访客的会话历史。两范围所有会话定位同时核验当前资源许可及会话user_id；资源转授不改变既有guest_sessions所有者，原访客失去资源许可后也不能继续访问该资源会话。管理员普通会话接口只显示原表，不通过同一路径隐式访问访客私有会话。输出文件不随资源转授自动移动。

资源引用存在性、JSON集合类型和唯一分配由application事务保证，不宣称JSON列具备普通外键能力。资源删除时先按§8.5核验受影响访客离线并建立变更门禁，再在同一SQL事务清理所有users对应数组、递增受影响revision、更新updated_at及删除业务行；任何失败整体回滚，不留下悬空ID。独立Project删除在原BEGIN IMMEDIATE事务内完成上述核验与清理，保留既有If-Match和引用拒绝顺序；没有users或users结构不兼容时关闭模式走原项目删除，不新增用户Schema前置条件，不改写不可识别用户表。Workspace成员、默认项目、资源启停或根路径变动同样先核验受影响访客离线，再提交并使其revision失效、updated_at更新；新增／更换根须重新满足§3.4受保护位置规则。既有03／06不允许的删除或修改（例如已被Session引用）仍拒绝，本文不新增Workspace物理删除能力。项目／工作区本身不保存user_id副本。

### 3.5 GuestSession：独立访客会话（USER-031）

仅新增guest_sessions一张业务会话表，不是登录会话表。字段：id TEXT PK；user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT且禁止admin；scope TEXT project|workspace；project_id可空REFERENCES projects(id) ON DELETE RESTRICT；workspace_id可空REFERENCES workspaces(id) ON DELETE RESTRICT；default_project_id可空，与workspace_id组成外键REFERENCES workspace_projects(workspace_id,id) ON DELETE RESTRICT。CHECK：project作用域仅project_id非空；workspace作用域仅workspace_id/default_project_id非空。不以任意JSON保存这些关系。

共有purpose（非NULL，最多500字）、created_at／updated_at、可空ended_at（仅历史）、可空native_ref_json（完整Pi字段校验）；project另有可空agent_id／agent_snapshot_json（成对且ID匹配）、create_request_key_hash／create_request_sha256；workspace另用create_request_key／create_request_sha256。工作区行禁止agent引用。创建身份在(user_id,scope,资源ID,创建键)内唯一；项目创建／派生ID与operationId额外包含真实user_id，journal目录按访客隔离，管理员沿用原算法和路径。Runtime活动、lease、锁、草稿不持久化。

索引按user_id、scope、资源、created_at/id读取，nativeRef.sessionId及sessionFile各自唯一；SQL触发器校验与原sessions／workspace_sessions跨表ID／Pi身份不能碰撞、native cwd等于对应资源目录、user_id非admin。身份、所有者、scope、资源、默认项目、创建键／摘要不可变；创建时间仅按OPT-009显式排序调整，保留禁止UPDATE的SQL触发器并在短事务同ID重插提交；nativeRef只允许NULL首次绑定，已结束历史不可改写。源项目及默认成员目录被任何访客会话引用后禁止更改。外键RESTRICT保留历史，不自动级联删除用户／资源／Pi文件；访客可以按下文删除本人会话。

API仍使用既有两范围sessions路径及DTO，不接受userId或表名选择。服务端按认证身份在Repository端选择guest_sessions或旧表；列表／详情／模型／助手／参考文件／文件／消息／恢复／fork／SSE均复用此选择，找不到本人记录返回NOT_FOUND/404。导航访客只查询本人guest_sessions活动，管理员只查询原表。创建在短SQL事务插入guest_sessions；失败不写原表，不调用Pi，幂等重放不新建树。首次打开复用原生初始化／bind回调，nativeRef只更新本人访客行；绑定提交未确认保留文件与unknown证据，不通过重建绕过。关闭／退出不删除会话。完整transcript仍原样投影所属树。

历史映射：已有sessions／workspace_sessions逐行原位保留，不能从users资源许可反推历史会话的访客所有者。默认新表从空开始，旧访客曾写入的原表记录继续保留在原范围，不擅自归户、改写Pi文件或搬移journal。新建空库初始化包含新表；已有库缺表或约束不符时访客会话返回SCHEMA_INCOMPATIBLE/409，管理员原业务不因此不可用。用户已在本轮明确要求“数据升级一下”，授权新增空guest_sessions表及其索引／触发器。使用独立scripts/upgrade-guest-sessions-schema.cjs先只读计划、确认无连接、完整备份，再单事务升级；原表Schema对象及行摘要逐项保留，不推断历史所有者、不移动Pi历史。脚本默认只读，重复执行仅核对目标；不启停用户服务。

## 4. Session与文件权限

### 4.1 归属与cwd

访客通过users.project_ids或users.workspace_ids取得资源许可。独立项目Session继续属于其Project；工作区Session继续属于其Workspace，默认项目仍从其WorkspaceProject集合选择。创建、发送、steer及修改本会话模型／参考文件／助手选择等会话操作允许在授权资源内执行，仍受原有租约和忙碌门禁约束；不会因业务配置写入而获得项目文件写权。项目和工作区自身的创建、修改、删除为管理员操作，访客直接请求返回 FORBIDDEN/403，页面隐藏对应入口；包括新建项目会话弹窗的无项目空态，访客只显示联系管理员分配项目的说明，不显示“新建项目”。项目级规则的生成、取消生成和修改同样只允许管理员。访客可以从两类会话列表删除本人会话。沿用既有 DELETE 会话 API、同源校验、删除锁、运行停止和租约清理。持久化按 user_id、scope、project_id 或 workspace_id 和 id 原子删除单条 guest_sessions 记录，保留 Pi 历史文件、项目文件、个人文件、管理员及其他访客会话。目标不在本人分区或资源未获授权时返回 NOT_FOUND/404。访客可以维护本人会话的参考文件（包含移除），会话树读取、导出和压缩沿用所属资源许可。关闭访客模式时维持可信管理员行为。

Pi cwd继续为所属项目根目录或工作区会话默认项目目录，不改为用户目录；每条guest_sessions独占新的Pi身份和原生文件，nativeRef首次绑定后不可替换，精确恢复本人该行的树，不从原会话fork或复制历史。cwd及项目集合不授予写权限。访客按guest_sessions.user_id隔离；原sessions／workspace_sessions只用于管理员。

### USER-033｜工作区同级依赖项目只读

仅访客Workspace消息工具范围额外包含每个成员项目规范根目录的父目录下其他直接子目录，作为只读依赖，不要求登记为WorkspaceProject或分配其他业务资源。仅枚举普通非符号链接目录，敏感/忽略目录、应用运行目录及其祖先、users个人目录不加入。不得授权父目录自身、父目录文件、上层或堂级目录；多个成员父目录分别枚举，按真实路径去重并固定本轮快照。父目录不可枚举或规则超限时明确PATH_RULES_UNAVAILABLE，不静默漏项。原生read、受控bash、Office源文件共用该读取规则及敏感文件校验，依赖目录不可写；独立项目访客和管理员不扩展。目录关系是临时派生规则，不是新持久模型，不新增SQL/API/工作区成员，不改变cwd/Pi身份/HTTP文件浏览和引用许可，不调用额外Pi。配置范围来自服务端Workspace记录，模型不传规则。模型上下文明确同级依赖仅可读且不属于成员。验收：工作区消息接口验证未登记同级依赖读取、敏感及符号链接/父目录文件/堂级拒绝、依赖写入拒绝、原成员与个人目录权限不变；状态：代码已接入；tests/guest-bash-api.test.cjs的访客工作区HTTP messages接口用例通过（1项），覆盖未登记同级依赖的受控bash读取、共享读写检查的依赖只读、敏感/链接/其他个人目录拒绝、父目录文件拒绝及独立项目不扩展。类型和差异检查通过；临时内存库/目录、受控Pi，不调用真实模型，不操作用户服务/用户库，服务器尚未更新。

### 4.2 访客权限矩阵

| 工具／操作 | 当前Session所属项目／工作区目录 | 当前用户目录 |
| --- | --- | --- |
| read | 授权后允许 | 授权后允许 |
| edit | 拒绝 | 授权后允许 |
| write | 拒绝 | 授权后允许 |
| bash（访客受控实现） | 授权后允许只读检索，支持&&和管道 | 授权后允许只读检索，不能写入 |
| Office读取源文档或附属图片 | 工具授权后允许 | 工具授权后允许 |
| Office创建、更新、保存目标 | 拒绝 | 工具授权后允许 |
| PDF提取图片输出、临时目录／文件 | 拒绝 | 工具授权后允许 |

项目／工作区中只有读取能力；格式化读取通过Office专用工具完成，不能因工具含读取operation而一并放行其写operation。访客获授bash时装配§5.4的受控命令实现，禁止装配Pi原生任意shell执行器，也不装配能绕过受控文件访问的未知工具、外部扩展或命令执行入口。

allowed_tools由管理员以工具为许可选择单位配置，是访客每轮固定使用的工具集合；访客不能取消已有工具或新增工具，也不能放宽固定路径限制。Office工具内部仍按operation及各路径用途执行检查。管理员保留代码修改能力，现有可选决策模式可继续用于管理员。

### 4.3 用户输出目录

固定结构为：

```text
<运行目录>/users/
├── 张三/
└── 李四/
```

运行目录使用应用启动时确定的稳定本地根，与现有npm启动目录配置根对齐，不随Pi cwd或bash工作目录变化。服务端从真实调用方计算userDirectory = resolve(runtimeRoot, 'users', user.name)。客户端及模型不得指定user.name来改变实际权限。

除USER-032当前会话附件读写例外外，访客的文档、普通文本输出、编辑目标、DOCX／XLSX副本、PDF、提取图片、临时文件与临时目录必须位于自己的userDirectory内。其他用户目录、项目目录、应用代码和配置位置均不能成为访客输出目标。配置项目时须拒绝将当前用户输出目录与代码项目根重叠，否则无法保证项目只读与个人目录可写同时成立。

模型填错路径时返回拒绝，不自动改写到用户目录；禁止根据扩展名猜测是否为代码来放行项目写入。项目源文档可以使用10的source_path写入用户目录中的新目标，原件不变；之后只编辑副本。上传附件不可变及其现有读取边界继续遵守10。USER-032：按用户明确要求，当前访客当前实际Pi Session的sessionFileDirectory(nativeSessionId)允许已授权工具读取、修改原件/图片/content.txt及创建附件内新文件；这是个人输出目录之外的唯一会话附件写入例外。Runtime从真实Pi身份派生范围，不接受客户端或模型传入归属，不放行整个session-files或其他会话；路径逐项核验，Office不可变检查仅对该范围豁免，其他范围不变。旧0400附件仅在合法写入检查时按需改为0600，不在启动时批量修改；同一文件已可写时不重复chmod，避免破坏事务身份校验。新访客附件0600，同内容同名重传保留该会话已修改的文件，不重置编辑结果；原件与提取文本独立，修改一个不会同步另一份，摘要路径只定位初次上传，不再承诺当前字节不变。混合路径须全部通过，符号链接、越界与其他会话拒绝；项目仍只读。无需SQL/HTTP变化或迁移，不新增工具授权，未获read/write/edit或Office工具仍不可调用。受控Pi send验收覆盖本会话文本/图片读取、原件文本和Word修改、新文件创建、其他会话和链接拒绝、项目只读、重复上传保留修改及工具恢复。状态：代码已接入，tests/pi-tool-options-api.test.cjs的受控Pi send接口定向测试通过（1项），覆盖上述读写与隔离行为；类型与差异检查通过。仅临时目录及受控模型，不改用户库，不调用真实模型；真实模型、浏览器及服务器部署待验。

## 5. 09与10的用户集成适配

### 5.1 两种规则，同一决策接口

下列访客工作区读取根的基础规则额外叠加USER-033同级依赖目录，只读权限不等同业务资源许可；当前会话附件读写按USER-032。

09的PathDecision.decide(paths:string[])、PathDecisionRules及CheckPath签名不变，不增加userId、角色、工具名或access参数。应用层为本轮固定两组规则并创建对应实例：

- readRoots：当前Session所属独立Project.rootPath，或所属Workspace全部成员rootPath，再加当前userDirectory。
- writeRoots：仅当前userDirectory。

不为Workspace设置成员数量上限，也不因成员多而截断授权目录。09单实例最多128条规则保持不变：应用层把去重后的readRoots按最多128项及64KiB限制拆为多个决策实例，checkReadPath仍只有一个入口。checkReadPath先按09验证整个输入数组（1～128项、每项≤4096字节、总计≤64KiB），输入错误不能因为拆实例而放宽；验证后逐个输入路径按固定实例顺序检查，任一实例允许即允许该路径；只有全部实例明确PATH_DENIED才拒绝，其他输入、身份或检查不可用错误直接返回，不作为继续尝试的允许信号。所有实例在受理消息前完成验证，任何规则不可用使整体装配失败。不得合并成更宽的父目录；成员规模只影响处理成本，超时／资源不足明确报错，不减少实际读取范围。

同一用途复用同一个检查入口与规则快照，不允许六工具各自复制用户权限逻辑。两组规则不能合并后用于所有访问，否则会把项目目录变为可写。工具端口接收checkReadPath和checkWritePath两个CheckPath函数；普通未启用决策的模式可注入直接允许实现，访客永远注入真实决策。

read使用checkReadPath；edit／write使用checkWritePath。Office工具把已知路径按源文件、图片输入和写入目标分组，分别检查：source_path及图片走读取检查；有写入副作用的path、output_dir及其父目录、临时和最终位置走写入检查；纯读取operation的path走读取检查。需要读取既有写目标时，该目标仍须先通过写入检查，不能仅凭读取许可修改。

同一操作的已知源和目标必须全部通过后才能读取正文、调用格式引擎或写入；后续新生成的临时位置另行检查。两个入口保留09的数组校验、稳定首错、拒绝／不可用结果，映射继续采用10的工具错误及文件提交规则。工具上下文不接收用户实体或Repository。

### 5.2 工具目录和消息受理

访客页面不存在工具入口，不展示工具选择面板或路径决策复选项，也不保存本轮工具草稿。两类会话共用PromptInput按IdentityView.permissions.canConfigureTools决定是否请求/api/tools及挂载工具入口；无该许可时发送消息必须省略toolOptions与toolSearch（false也不能提交），搜索菜单只保留供应商内置搜索与无搜索，不展示工具搜索。身份与授权仍由服务端从Cookie及users读取，页面许可仅投影入口，直接伪造字段继续FORBIDDEN。GET /api/auth/session返回permissions.canConfigureTools=false、decisionRequired=true；页面按该许可不挂载工具入口，不能只禁用按钮。管理员canConfigureTools=true，沿用10的工具目录和选择模式；用户管理页仍由管理员选择访客的allowed_tools。

访客直接GET /api/tools返回FORBIDDEN/403；该工具配置目录只供有canConfigureTools许可的调用方使用，不为隐藏入口保留可写配置通道。管理员会话目录沿用10的DTO；管理员配置访客授权时使用§8.3的audience=guest投影，同样不新增required字段。

访客POST messages必须省略toolOptions；只要显式提供该字段，即使与授权集合完全相同或仅提交空数组，也返回FORBIDDEN/403，且不准备journal、不调用Pi。服务端读取allowed_tools固定装配完整集合，decisionEnabled始终true，不接受新增、取消或关闭决策。授权集合为空时不启用普通工具，不回退read/edit/write/bash；集合中任一工具不可用返回TOOL_UNAVAILABLE/409，不静默删掉工具继续执行。仅文件访问已受控的工具才可授予访客。

现有搜索配置也不能绕过固定工具集合：web_fetch等工具是否存在只由管理员授权决定，访客请求不得通过toolSearch或旧搜索装配器重新增加、取消工具。客户端省略toolSearch，服务端从固定集合派生工具搜索配置；访客显式提供toolSearch返回FORBIDDEN/403。供应商webSearch沿用既有能力契约，不据此注册额外Pi工具。

顺序为：真实身份与启停校验→资源集合及Session归属→工具许可和组合→用户目录身份→两种路径规则及系统上下文装配→现有幂等及journal流程→Pi。仅has_guest=true时，有效userId、revision、固定工具／决策模式及路径配置指纹加入消息规范化载荷摘要，避免同键跨身份或跨授权版本被当成相同执行；不加入IP、在线活跃时间或Cookie随机nonce。授权失败不写业务SQL、不准备新journal、不调用Pi。既有幂等回执也须先验证当前读取许可，不能用旧键跨用户读取结果；回执不重放副作用。

运行中固定本轮身份、工具和规则快照，不使用全局可变“当前用户”。冷恢复、重用句柄、分支操作及内部只读轮次不能恢复出访客的原生bash或无检查工具；steer不改变权限。停用或撤权按§8.5核验用户离线后才能提交，在线时直接拒绝，不强行终止用户执行以修改权限。

### 5.3 HTTP及订阅许可

has_guest=true时，既有项目／工作区／Session API、文件预览／下载、导出、目录列表及SSE资源解析均先校验当前身份；访客另查users集合许可，再执行既有数据库归属校验。访客不能通过管理接口、生成项目规则、宿主命令或其他写文件路径修改代码。目录、导航与catalog只能返回有读取许可的资源，不把租约当认证。请求身份及受理标记的AsyncLocalStorage句柄按进程全局单例保存，供instrumentation、Route与全局缓存服务的不同模块副本共享；只有句柄全局共享，每个并发请求仍有独立身份，禁止将当前身份存入可变全局字段。全局缓存的项目／工作区服务声明授权上下文版本，旧缓存无版本或不符时仅开启模式拒绝访问并返回SERVICE_RESTART_REQUIRED/503，不重建或丢弃活动句柄，须由操作者重启加载。

用户目录的列表／预览／下载使用§8.6的独立接口，不能让项目文件API因工具返回路径而扩大读取范围。涉及用户上传的既有会话附件仍沿用其原始归属及不可变存储；该基础设施存储不属于模型可指定的文档输出位置，仅按USER-032授权当前Pi会话附件目录，不授权共享附件根或其他会话。

访客许可采用下表白名单，先在application统一解析真实身份再进入对应用例；Route只装配。has_guest=true时除/login、登录状态查询、登录、同源幂等退出及应用必需静态资源外，未认证业务请求统一UNAUTHENTICATED/401；已认证访客访问未列出的业务能力统一FORBIDDEN/403。范围资源不存在或不在集合内统一NOT_FOUND/404。页面隐藏不替代此规则，新增Route必须显式声明归属，不能默认给访客开放。

| API范围 | 访客许可与过滤 |
| --- | --- |
| projects、workspaces目录及单条GET | 只返回获授的独立Project／Workspace；工作区成员必须由获授workspace定位，不能把成员ID作为独立Project ID |
| 所属sessions创建／读取、runtime、messages、steer、models／model、assistant、context-files、context、compact／cancel、fork、interrupt、end、restore、recover及旧role入口 | 在获授资源内按§6及原接口许可执行；end只关闭会话运行使用权，不是用户退出；recover只核对所属资源证据，不接受自由文件路径 |
| 所属files列表／content／download、会话changes及export | 读取所属根或该Session不可变附件；会话changes只投影已有Pi证据，完整原文不变。项目级Git changes首期仅管理员，访客FORBIDDEN/403，避免通过仓库命令读取敏感文件或执行仓库配置；访客不允许任何files/open宿主文件管理器入口 |
| agents候选与详情GET | 通用型正式助手可读；其他助手须在现有适用范围规则之外，所有来源资源均在当前访客许可内（Workspace来源项目子集必须仍属于获授Workspace）。详情和精确历史版本使用同一核验；来源不明的旧版本不供访客采用，不因Session曾绑定而新增目录许可 |
| agents/skills列表及详情GET | 读取现有受控技能目录内已发布技能文本，作为所有登录用户可引用的公共材料；仍按原API校验，不接受自由路径，不安装／执行技能，不授予工具 |
| agents创建／prepare／更新／删除、project或workspace配置与成员写入、agent-rules生成／启停 | 仅管理员；访客不可调用这些写操作。必要的已启用规则由服务端按现有助手装配读取，不开放规则管理入口 |
| mcps全部接口、images全部接口、其他宿主命令／设置管理 | 首期仅管理员，访客无独立授权模型，统一拒绝 |
| tools、users管理、me/files | 分别遵循§5.2、§8.3、§8.6，不接受切换userId |

共享GET /api/events仍只接受03的资源白名单及本文新增的/api/users资源。catalog投影只含可见projects／workspaces及可用助手，mcps=[]；navigation仅汇总可见资源及其活动，不把其他会话ID或运行计数发给访客。导航查询在读取projects／workspaces前按当前访客projectIds／workspaceIds限定SQL集合，访客活动只查询guest_sessions中本人且仍获授资源的会话；管理员继续查询sessions／workspace_sessions；空集合返回空对象，管理员及关闭模式保留全量投影。共享订阅每次读取快照重新认证原请求Cookie并建立相同全局请求上下文，不沿用连接初始身份代替当前数据库许可。每个资源快照复用相同授权用例，不能先构造全量快照再交客户端过滤。混合订阅中的无权资源发送resource_error NOT_FOUND，/api/users管理资源向访客发送FORBIDDEN；连接未认证直接HTTP 401。认证撤销时关闭其共享与会话SSE，事件auth_required只表达应用身份失效，不进入Pi历史。

### 5.4 访客bash改造：受控检索与组合执行

#### 5.4.1 工具身份与边界

保留模型工具名bash，管理员仍使用Pi原生bash；访客的allowed_tools含bash时，服务端以单一同名受控实现替换原生执行器，不同时注册两个bash，不通过描述约束后继续调用原生shell。输入形状沿用所安装Pi bash的command和timeout参数，实施前核对实际Schema；未定义字段拒绝。用户不新增命令权限表，不单独选择rg或ls，管理员以bash工具为最小授权单位。

该实现是明确的命令语法子集，支持一次调用组合多个检索步骤，不提供任意shell解释器。09的decide(paths)不解析命令，也不增加命令或操作参数；命令解析与执行计划属于bash适配，文件访问通过同一checkReadPath。访客bash与强制路径决策兼容，覆盖10基础目录中path_decision与原生bash不兼容的集成元数据；管理员原生bash的不兼容关系保持不变。受控实现不可用时标记bash不可用，不降级为原生execute。

#### 5.4.2 支持语法

使用确定的词法／语法解析器生成AST，不靠正则剥除危险片段；不将原字符串交给sh、bash -c、exec或shell:true。

```text
chain    := pipeline ( '&&' pipeline )*
pipeline := command ( '|' command )*
command  := name argument*
```

支持单引号、双引号、反斜线转义普通字符、带空格参数及--参数终止符。双引号中不执行变量或命令替换；包含$变量展开、${...}、$(...)、反引号、波浪号展开、环境赋值、重定向（含>、>>、<及2>&1）、分号、||、后台&、子shell、花括号执行、here-doc、换行命令分隔等语法直接拒绝。引号中的这些字符作为普通搜索文本允许，但$()和反引号在任何位置都不执行；解析器必须区分文本参数与操作符。路径glob首期不进行shell展开；rg的显式-g模式只过滤受控遍历所得的相对路径，不能扩大根目录。

&&按左侧pipeline最后阶段的退出码决定是否执行右侧；管道只传标准输出，标准错误及每阶段退出码分别记录。单阶段退出或非零退出码不代表全部失败，不自动启用pipefail。独立rg未匹配返回1，会跳过后续&&；rg ... | head的组合则由head退出码决定是否继续。跳过的分组记录skipped，不伪造执行结果。下游head达到行数后正常结束并关闭上游输入，上游记录提前结束原因。权限拒绝、解析错误、超时、取消及资源超限是执行器错误，才令整条工具调用失败；普通程序退出信息由模型结合阶段输出判断。

示例：

```bash
ls src && rg -n -F 'createSession' src | head -n 80
rg --files src | sort | head -n 50
cat README.md | head -n 40 | wc -l
```

#### 5.4.3 命令与参数白名单

只接受裸命令名，拒绝用户指定/bin/rg等可执行路径、别名及函数。每条命令使用以下封闭参数集合，未知选项拒绝BASH_ARGUMENT_DENIED，不用“看起来只读”推断放行；参数解析遵守--及参数值，不把搜索表达式误当路径。

| 命令 | 首期参数与用途 |
| --- | --- |
| pwd | 无参数，返回固定会话cwd；调用前核验cwd属于读取范围 |
| ls | -a、-A、-l及其组合；零或多个目录／文件；不跟随符号链接，零路径取cwd |
| rg | -n、-i、-F、-l、-c、--files、--hidden、-e pattern、-g glob、-m N、--max-count N、--、查询与路径；禁止--pre、--pre-glob、--follow、--search-zip、配置加载及未列出的选项 |
| head、tail | -n N或-nN，N为0～10000；可读已校验文件或管道输入；tail不支持-f |
| cat | --及文件路径，或管道输入；不接受设备／伪文件路径 |
| wc | -l、-w、-c及其组合；文件或管道输入 |
| sort | -r、-u；只对管道输入做有界内存排序，不支持文件参数、-o、-T或落盘临时排序 |
| uniq | -c、-d；只接受管道输入，不支持输入／输出文件位置参数 |
| cut | -f LIST、-d CHAR；只接受管道输入，LIST为1起始数字／正向区间的逗号列表，最多128项，CHAR为单字符 |

没有文件参数且没有管道输入的cat、head、tail、wc、sort、uniq、cut返回INVALID_INPUT，不读取宿主终端。rg缺路径默认cwd；在管道阶段缺路径时搜索管道文本，禁止把输入文本自动解释成文件路径。不开放find -exec、xargs、sed、awk、python、node、git、curl、cp、mv、rm、mkdir、chmod、sh、bash或其他任意程序入口。

#### 5.4.4 路径与实现

整条AST先完成语法、命令、选项及已知路径校验，再执行任何读取。所有路径按固定Pi cwd解析，交给checkReadPath；任一拒绝则整条调用不开始执行，不只执行前半段。每次实际打开文件、进入目录或处理递归发现位置前再次检查路径及真实身份，不跟随符号链接，不允许通过/proc、设备、FIFO、套接字或其他非普通文件读取宿主状态。ls可以显示链接条目名称及其类型，但不能读取链接目标内容或把链接目标当可搜索目录。

目录遍历和文件打开由受控文件访问端口完成；不能仅检查rg起始路径后启动无约束递归进程。rg尊重普通隐藏文件／忽略规则的过滤语义，--hidden只放开隐藏名过滤，不放开敏感路径；不读取全局配置、环境配置或父目录中读取范围之外的忽略文件。读取规则匹配仍叠加03§14的敏感配置／凭据路径拒绝，不因隐藏文件选项而获得权限。该策略对访客所有项目读取入口一致，包括read、Office源路径、参考文件、HTTP预览及受控bash；用户目录内普通输出不按扩展名视为宿主凭据。受控递归自动跳过被策略隐藏的目录／文件及符号链接，不读取其内容；显式指定被禁止位置则返回拒绝，不能以搜索过滤绕过。

优先在application实现命令计划、通过infrastructure的受控文件端口及流式文本处理执行ls、cat等步骤。rg可以调用固定绝对路径、受信版本的二进制，但只能逐个处理已打开并校验的文件字节（从stdin传入），搜索结果文件名由服务端关联；不把模型提供的路径交给二进制自行递归。用--no-config及明确编码／输出选项，清除RIPGREP_CONFIG_PATH和外部预处理相关环境；以参数数组spawn且shell:false，固定最小环境，不继承API密钥。不得为了保持单次调用性能而跳过逐路径检查；--files由受控遍历直接产生。

受控rg按以下固定汇总语义执行：根参数保持输入顺序，目录内按规范相对路径Unicode码点排序遍历，重复文件按真实身份去重。逐文件使用固定rg二进制从stdin搜索，关闭颜色和heading，显式使用UTF-8及原生默认二进制检测；二进制文件跳过，诊断只写stderr。匹配文本以服务端关联的相对cwd路径前缀输出（用户目录可能为../users/...），-n再加1起始行号；管道纯文本模式不加文件前缀。-l每个匹配文件只输出一次路径；-c输出每文件匹配行数且仅列有匹配文件；-m／--max-count是每文件最大匹配行数，N为1～10000。--files不接受查询、-e、-n、-i、-F、-l、-c或-m，仅允许路径、--hidden及-g；-l与-c不能并用。-e可重复，多个表达式按OR匹配，不再消费位置查询；其他输出选项组合按固定rg语义，不能拼接模型可选的隐藏参数。

整个rg阶段有任一子搜索程序退出2则最终exitCode=2；否则至少一个文件有匹配为0，没有匹配为1。--files有输出为0、无输出为1。程序报告正则错误属于普通exitCode=2；文件权限、身份检查或读取失败属于执行器错误并停止后续访问，不能汇总为无匹配。下游提前完成时上游stage记录termination='downstream_closed'、exitCode=null，不把应用关闭的管道伪造成超时或程序失败；pipeline仍按最后阶段码决定&&。仅最后执行的pipeline结果作为chain最终exitCode，跳过阶段exitCode=null。

文本处理以UTF-8流、LF分行；wc -c按原字节、-l数LF、-w按Unicode空白分词；sort使用Unicode码点稳定排序，uniq仅合并相邻相同行，cut按字符分隔符保留选中列、无分隔符的行原样通过。已列出参数之外的长选项、组合短选项或附着值均拒绝，只有ls／wc的表内组合、head／tail的-nN允许；rg -e、-g、-m及cut参数值使用独立参数。目录忽略使用受控遍历器内现有.gitignore／.ignore规则及rg -g语义，限于已授权且通过敏感检查的普通文件；禁止加载仓库外父级／全局忽略配置。

实现装配：application/guest-bash-plan负责确定语法及封闭参数计划，application/guest-bash-service通过受控文件／逐文件rg端口执行有界异步管道；infrastructure/pi/guest-bash-files提供带身份复核的文件流及固定rg子进程，guest-bash注册同名Pi工具。管理员创建／编辑访客的工具候选包含bash，defaultSelected=false，仅当前平台受控执行依赖可用时available=true；未授权时不装配，不自动修改已有allowed_tools。普通读取根由服务端装配，并叠加项目敏感路径策略，用户输出目录的普通文件不套用扩展名屏蔽。二进制、解析器和过滤语义在目标平台验证通过前bash对访客available=false；不自行实现不兼容正则后声称等同rg。固定程序的加载位置不属于模型文件授权，不向checkReadPath扩展任意应用目录。

#### 5.4.5 限额、取消、返回与提示词

command为非空字符串、UTF-8不超过16KiB；最多8个&&分组，每条pipeline最多8个阶段，总计最多32阶段。整条调用默认30秒、最大120秒，显式timeout只允许有效正数且不超过120；单文件读取不超过50,000,000字节、累计读取不超过100MB、遍历最多10000项、深度最多64、单阶段缓冲最多8MiB、最终stdout与stderr总计最多512KiB。超过返回LIMIT_EXCEEDED，保留已生成内容并明确标记不完整，不把截断或未遍历结果称完整成功。计数和有界队列同时作用于管道中间阶段，sort不能借临时文件绕开内存限制。

管道由应用连接有界流、提供背压，&&由计划执行器控制；不要求模型拆成多次工具调用。AbortSignal及超时贯通所有阶段和子进程，停止启动后续阶段，关闭流并等待子进程退出；先发终止信号，2秒内未退出再强制结束本次拥有的子进程，不能杀无关用户进程。未确认退出前仍计为活动执行，用户不能被判定离线。

运行依赖为POSIX文件身份适配、ignore 7的.gitignore语义及固定受信安装位置的ripgrep 14或更新版本（/usr/bin/rg、/usr/local/bin/rg、/opt/homebrew/bin/rg、~/.pi/agent/bin/rg）；不从项目PATH查找，不自动下载。rg仅接收最小环境，逐文件stdin搜索，不接受模型文件路径。依赖不可用时访客候选保留bash并标记unavailable，运行返回TOOL_UNAVAILABLE；管理员原生bash不受影响。

正常输出通过Pi工具结果返回文本，details包含mode:'guest-controlled'、完整命令原文、各分组／阶段exitCode、最终exitCode、stdout、stderr及truncated=false；不另建HTTP执行API或日志表。语法、命令、选项拒绝分别使用BASH_SYNTAX_DENIED、BASH_COMMAND_DENIED、BASH_ARGUMENT_DENIED；路径拒绝沿用TOOL_DECISION_DENIED／TOOL_DECISION_UNAVAILABLE；取消／超时使用EXECUTION_CANCELLED／EXECUTION_TIMEOUT，均按10的Pi失败结果结构返回，保留已产生输出。普通非零退出码只写入对应阶段及最终exitCode，不因此设置整条工具isError:true；已经完成的阶段保留结果，不自动重试。执行器错误才设置isError:true；任何阶段决策失败必须终止后续访问并报告该错误，不能被最后程序退出码掩盖。

访客bash使用§5.4.6的完整description，与受控execute一同装配，不将其追加到原生bash描述后继续调用原生execute。命令原文、阶段信息和结果完整记录于所属Pi树，管理员原生bash返回语义不受此改造影响。

#### 5.4.6 bash工具description

管理员模式：description直接使用所安装Pi SDK bash工具工厂的原始值，不由应用改写或翻译。管理员原生bash与路径决策的兼容限制继续按10处理，不能因为访客有受控实现就把管理员原生执行器标记为受控。

访客模式：以下文本为完整运行时description，整体替换原生bash描述，不与原描述拼接。具体用户输出目录仍从固定系统上下文提供，不在描述中硬编码用户名称或绝对目录。

> 在当前项目／工作区及当前用户允许的读取范围内执行只读文件检索和文本处理。此工具提供受控命令语法，不执行任意shell；不能创建、修改、删除文件或运行脚本。创建和编辑文本使用已授权的write／edit，处理Office文档使用对应文档工具，所有写入目标必须位于系统上下文给出的用户输出目录内。
>
> 使用command提交命令，支持单引号、双引号及带空格的参数，支持&&按成功条件顺序执行，支持管道|把前一步标准输出交给下一步处理。例如：ls src && rg -n -F 'createSession' src | head -n 80。可以在一次调用中组合检索和过滤，减少重复工具调用。
>
> 只支持以下命令与参数；未列出的命令、选项和组合会被拒绝：
> - pwd：无参数，显示固定的会话工作目录。
> - ls：支持-a、-A、-l及其组合，可传文件或目录；缺省浏览当前工作目录。
> - rg：支持-n、-i、-F、-l、-c、--files、--hidden、-e pattern、-g glob、-m N、--max-count N及--。用于搜索文本或列出文件；缺省在当前目录搜索，在管道中未提供文件路径时搜索输入文本。搜索表达式包含特殊字符时使用引号；按字面搜索优先使用-F。-g只过滤允许范围内的相对路径，不扩大访问范围。
> - head、tail：支持-n N或-nN，N为0～10000；读取已授权文件或管道输入，不支持tail -f。
> - cat：读取已授权文件或管道输入，支持--终止选项。
> - wc：支持-l、-w、-c及其组合，统计文件或管道输入。
> - sort：仅处理管道输入，支持-r和-u，不支持写文件或临时落盘排序。
> - uniq：仅处理管道输入，支持-c和-d。
> - cut：仅处理管道输入，支持-f LIST及-d CHAR；LIST使用从1开始的列号或正向区间，CHAR是单个分隔字符。
>
> 相对文件路径从固定会话工作目录解析，也可提供允许范围内的绝对路径；不要使用cd改变目录。路径不得越界，不跟随符号链接，不读取设备、伪文件或凭据等受保护位置。--hidden不会放宽权限。命令路径不做shell通配展开，文件筛选使用rg --files或rg -g。
>
> 不支持重定向、命令替换、变量展开、环境赋值、分号、||、后台执行、子shell或换行分隔命令；不能使用>、>>等方式生成文件，不能调用sh、bash、python、node、xargs或其他未列出的程序。引号内的搜索文本不会作为代码执行。
>
> &&按前一条管道最后阶段的退出码决定是否继续；单个程序退出不等于整条调用失败。独立rg没有匹配时退出码为1，会跳过后面的&&；rg ... | head则按head的退出码决定。管道只传标准输出，标准错误、各阶段退出码及跳过的分组分别返回。下游head完成限定行数时可以提前停止上游；请结合各阶段输出判断检索结果。
>
> 整条命令在执行前进行语法、命令、选项和已知路径检查；执行中发现的新路径继续检查，拒绝时停止并返回原因，不自动改路径或重试。单次command不超过16KiB，最多8个&&分组、每条管道最多8阶段、总计最多32阶段。默认超时30秒，可设置timeout但最多120秒；遍历最多10000项，输出总计最多512KiB。超限、超时或取消会明确返回错误及已有输出，不能把不完整结果当成完整搜索。请优先缩小目录、增加检索条件或使用head限制结果。

该描述是访客bash的模型调用契约，不是页面工具目录的简要说明。目录可使用“在授权范围内组合执行只读检索，支持&&和管道”，但不能用该简介替代上述运行时description。注册时必须同时核对描述列出的语法、参数、限额与实际解析器能力；能力未实现不得只发布描述。

## 6. 向LLM传递用户目录

### 6.1 服务端系统上下文

在创建、初始化、冷恢复或重新装配访客Session系统提示词时，服务端把真实userDirectory及固定规则加入最终系统提示词。例如：

```xml
<user_file_context>
  <output_directory>/srv/app/users/张三</output_directory>
  <rules>
    项目和工作区目录只用于读取。
    创建、编辑文件及提取文档图片时，目标必须位于output_directory内。
    工具的输出路径使用绝对路径。
    用户要求修改项目或工作区原件时，说明原件只读；不擅自改写输出路径或创建副本。
    仅在用户明确要求另存副本或生成补丁文件时，才把对项目原件的修改写入output_directory，并明确说明交付的是副本或补丁。用户直接要求创建的新文件可写入个人目录。
    生成Office副本时，使用source_path读取原件，path指向output_directory内的新文件。
    临时文件和提取目录同样必须位于output_directory内。
  </rules>
</user_file_context>
```

标签内容由服务端按XML文本规则转义，不能将用户名或路径拼成可注入的标签。工作区结构体继续表达项目集合，用户上下文独立表达输出位置。自定义助手替换基础提示词时，固定用户上下文仍由服务端追加，不能被助手正文覆盖或移除。

目录是供模型生成工具参数的服务端执行上下文，不作为独立HTTP字段返回绝对路径。工具目录说明和工具description不携带具体绝对目录，仍沿用10的普通／受控描述选择；用户目录的实际值在系统上下文中提供。已有transcript与工具结果按既有契约完整保留，不因其中包含模型使用的路径而过滤。

### 6.2 模型工具参数示例

创建文档：

```json
{
  "operation": "update_doc",
  "path": "/srv/app/users/张三/分析报告.docx",
  "content": "报告正文"
}
```

读取项目原件并生成修订副本：

```json
{
  "operation": "update_doc",
  "source_path": "/srv/projects/demo/说明.docx",
  "path": "/srv/app/users/张三/说明修订.docx",
  "content": "补充内容",
  "params": { "mode": "append" }
}
```

系统上下文帮助模型主动给出正确路径，真正权限仍由工具集合与路径检查保证。相对输出按原cwd解析，落到项目目录即拒绝，不暗中切换cwd或重定向。

### 6.3 Pi归属和装配生命周期

用户不新增Pi Session，不创建独立transcript。沿用所属业务Session的prompt、steer、原生工具及完整树；用户模块本身不调用prompt、custom message、custom entry或compaction来发送目录说明。系统提示词在统一装配位置合成，不把用户目录每轮塞入普通用户消息。

访客Pi初始化必须显式关闭从项目／全局自动加载可执行扩展、hooks、命令及外部工具注册；资源加载器只能读取当前授权项目内经同一敏感路径策略允许的指导材料，不能自动执行项目.pi代码或将其他目录中的配置／AGENTS.md当作文件许可。模型与认证配置仍由应用可信的统一配置适配加载，已启用项目规则及技能材料按现有应用端口受控装配。SDK默认行为若不能关闭这些可执行入口，访客Runtime初始化失败USER_RUNTIME_UNAVAILABLE/503，不用提示词承诺代替执行隔离。

内部只读轮次的工具集必须取allowed_tools与{read}的交集；未获授read时不能临时补入，需读取的内部操作返回TOOL_NOT_ALLOWED/403，不发起该次prompt。压缩使用Pi原生能力，但不能在回调中临时注册未授权工具。普通read/edit/write及Office的受控运行时description须明确区分项目只读与用户目录可写，不继续使用10中“当前范围均可写”的单范围措辞；Schema和非权限相关返回保持原生契约，具体输出目录只由§6.1提供。

装配指纹包含真实userId、user.revision、规范用户目录、读取根、工具许可及规则版本；指纹不变时复用最终系统提示词，变化时在下一空闲操作重建并复核。运行中不热换工具或规则。共享句柄不能因另一调用者的身份而在活动轮次中切换用户上下文；身份或权限不兼容时必须拒绝复用活动配置，不能串用目录。

### 6.4 现有会话流程改造

本节新增身份与配置检查适用于has_guest=true；has_guest=false按§1.2走原业务链路，不要求users可用或认证凭据。

采用现有Project／Workspace Session API，不另建访客专属创建、打开、发送、订阅或恢复API。会话身份、所属业务资源、nativeRef和原生树不变；服务端application及Pi装配流程必须修改，不能仅在新用户管理入口补提示词。下面定义用户集成后对现有流程的改造，原接口请求／响应与事务保持所属文档约定，新增身份许可及运行上下文检查。

调用方运行上下文是进程内派生配置，包含真实userId、user.revision、管理员／访客模式、当前资源身份、读写根、工具许可、固定用户XML及配置指纹；不增加Session持久字段或第二份对话。统一装配器由两类Session共用，数据库读取与授权在application完成，Pi系统提示词和工具实例在infrastructure/pi完成。

| 原有入口 | 必须加入的服务端步骤 | 不通过时的结果 |
| --- | --- | --- |
| POST两类资源下的sessions | 在原创建事务前校验身份、资源集合和创建许可；事务提交前复核用户revision及配置门禁；访客只写guest_sessions；管理员继续写原业务Session行 | 不创建Session、不初始化Pi，不把请求体用户名或输出路径当权限 |
| POST S/runtime/open及内部冷恢复 | 精确恢复前读取当前调用方、资源和用户目录，生成固定上下文及受控工具；首次Pi初始化也必须使用该配置 | 不返回可执行lease，不回退到普通工具或管理员配置 |
| POST S/messages | 校验当前身份、lease持有人、revision及配置指纹；在准备新journal和prompt前保证实际句柄与当前调用方配置一致 | USER_CONFIGURATION_BUSY或SESSION_BUSY/409；授权失败不调用prompt |
| POST S/steer及既有运行中纠正入口 | 只允许与活动根请求相同userId及有效revision的调用方追加；沿用本轮配置，不在运行中换目录、提示词或工具 | 其他调用方FORBIDDEN/403；管理员可使用既有interrupt停止，不以跨身份steer接管 |
| 既有模型／助手／参考文件配置、压缩及分支创建 | 先校验真实身份和资源许可，再执行原有互斥及事务；任何重新初始化Pi的位置必须经过统一装配器，派生树不能继承可执行权限 | 保留原Session和历史，不产生无检查的临时执行句柄 |
| messages／events／export及共享SSE读取 | 按当前身份、所属会话表、user_id与资源集合读取完整历史；只读不为展示创建或切换Pi运行配置 | 不泄露无权资源，不把历史内旧工具声明当成当前工具许可 |

业务Session创建如果只写SQL、不创建Pi句柄，则不提前调用模型或为注入XML建立Pi Session。在首次runtime/open初始化时加入固定系统上下文，确保首次模型请求已经包含它；原创建流程若同时初始化Pi，则在该初始化之前完成同样装配。系统上下文不通过创建请求新增systemPrompt、userDirectory、userId或角色字段，也不以custom message补写到普通对话。

最终系统提示词先按现有默认／助手继承或替换规则生成，再追加当前访客的固定用户上下文；工作区XML继续按原规则保留。助手内容不具有移除固定上下文的能力。系统提示词更新使用现有Pi装配能力，不另建模型调用，不改写既有历史system节点。

### 6.5 跨调用方复用与发送前核验

同一业务Session在管理员与访客之间复用时，读取许可和运行配置分别处理。lease在进程内绑定真实userId、nonce与revision（关闭模式使用固定可信管理员标识）；随机lease ID本身不授予身份。访客只允许一个有效登录nonce，同一Cookie的多个标签页仍各自按原规则取得lease；管理员的另一有效登录不能借用不同nonce的lease；打开幂等命中若旧lease已撤销或归属其他nonce，返回RUNTIME_LEASE_EXPIRED/409，调用方以新的打开意图取得lease，不改写旧journal或重放模型。管理员也不能拿访客lease发送消息，须按既有打开流程取得自己的合法lease，沿用原有单运行使用权规则。

空闲时只有确认无活动prompt、工具、压缩及配置写入，且原生状态可恢复，才可切换调用方配置。复用句柄若不能可靠替换系统提示词、完整工具集及双路径检查，先释放再按同一nativeRef恢复，不能带旧管理员工具执行访客请求。重建句柄不创建新Pi树，也不重发旧输入。

运行中的配置指纹固定；另一身份打开可按原接口返回忙碌，不能覆盖活动上下文。活动完成后工具恢复器只恢复受当前调用方约束的安全快照，不能恢复历史管理员工具后允许访客直接发送。发送前再次比较身份、revision、资源根和实际工具模式；有差异先在同一执行互斥内重装配，再准备journal，不能先prompt后补约束。

has_guest=false时装配器直接沿用现有管理员配置与lease／journal流程，不读取users或nonce、不生成新增用户配置指纹、不追加访客输出目录约束；true时即使已有缓存句柄，也必须经过身份与配置指纹检查。新流程实施须覆盖首次创建、首次打开、空闲复用、冷恢复、管理员转访客、访客转管理员及派生后打开，不能只验证新建会话。

## 7. 访客管理页面投影

### 7.1 入口与列表

管理员导航中的“访客”入口位于“助手”下方。入口行为形式与助手一致：进入后在导航右侧主画布展示访客列表，从列表进入创建页，取消或创建成功后返回列表；不使用对话浮窗承载访客管理，不另建一套页面布局。访客不能通过直接访问页面或请求管理接口取得访客管理许可。导航中的“助手”和“MCP”仅管理员可见。独立项目与工作区的会话输入框仅为管理员展示“引用助手”和“引用 Skill”，访客页面不读取会话助手名称或引用候选；附件与项目参考文件继续按既有许可展示。此规则仅约束页面入口，API许可沿用§5.3。

列表读取GET /api/users及其共享订阅快照，展示访客名称、启停状态、在线／离线状态、最近登录来源IP、项目／工作区集合及工具许可；loginIp为NULL显示“未知”。列表首次加载及显式刷新读取GET /users，进入页面时把/api/users加入03共享订阅，离开移除；初始、重连快照均返回{items:UserView[],pendingDeletions}，待删除记录定义见§8.5.2。创建、更新、登录、退出、强制下线及删除在SQL提交／在线事实完成变化后通知访客列表；变更／清理门禁建立或解除导致permissions变化时同样通知，快照内无须新增门禁字段；online与IP变化不递增revision，仍须发送新快照。无定时查询或失败后的轮询回退；订阅失败保留旧数据并标不可用，重新连接由既有EventSource机制处理，修改入口以最新服务端许可再次检查。列表始终至少有一条admin；admin为固定管理员，不提供编辑、删除、改名或停用动作。服务端对直接提交的admin修改和删除同样拒绝，不能只隐藏按钮。初始化和旧库升级的授权边界仍按§9处理，不为补列表而静默迁移已有访客库。

固定admin不可编辑、删除。普通访客离线时允许编辑授权集合、工具许可、启停及重置密码，名称不可修改；在线时拒绝修改。has_guest=true时允许删除离线访客并删除其对应目录，必须二次确认；has_guest=false时仅允许创建／修改，不允许删除。admin始终不能编辑或删除。

页面实现映射：LoginGate将auth/session的IdentityView通过只读React上下文提供给导航；只在canManageUsers=true时挂载助手下方的“访客”入口。访客主画布复用助手编辑布局、共用Settings表单与Button、ErrorToast；列表首次GET并在挂载期间订阅/api/users，离开注销订阅，无轮询。创建／修改成功返回列表，切换导航卸载表单并忽略迟到响应；在线变化和revision变化使旧编辑草稿不能继续提交。强制下线由明确点击发起，未确认结果保留原控制键，重试复用同键；按服务端canDelete显示删除按钮；确认当前应用范围后DELETE，失败保留错误并重读事实，pendingDeletions提供核对及继续清理动作。新增可见内容复用原生main／section／form／fieldset及既有助手页面结构，沿用01已评估的通用表单与错误通知例外，不新增基础组件体系。

### 7.2 创建访客

从列表的创建入口进入创建页，填写用户名称、初始密码及密码确认，选择已有独立项目／工作区及可用工具。密码确认仅用于页面校验，不作为API字段；初始密码只发送一次，不回显或记录日志。项目和工作区支持集合选择，可同时分配两类资源；只写users.project_ids与workspace_ids，不因选择而复制或新建项目／工作区。候选资源必须由服务端管理许可核验后返回，工作区内部成员不重复选择。

项目、工作区初始均不选；普通工具默认全部屏蔽，allowed_tools初始为[]，管理员逐项显式授权。工具是权限选择的最小单位，不按角色模板批量授予。bash仅在§5.4受控实现通过验收后可授予，未接入访客受控执行的工具不能授予；read、edit、write、bash和Office工具即使获选，仍受§4的固定路径权限约束。路径决策固定开启，不属于可取消的普通工具授权项。

提交空工具集合表示该访客没有可执行的普通工具，服务端不得补入read/edit/write/bash；访客会话不提供工具选择入口，每轮仅使用管理员配置的固定集合。资源空集合保持无资源访问权，不表示拥有全部项目／工作区。

保存时服务端校验名称及目录身份、资源引用和工具许可，在单张users表写入用户记录和所选集合。创建不能使用admin名称，也不能携带角色、管理员标记、关闭决策或输出目录覆盖值。目录创建与SQL失败按§8.4处理，不能把文件系统创建声称为SQL事务内原子操作。

等待、成功和失败来自管理API响应；失败保留表单与已选集合，不伪造创建成功，成功刷新列表。布局、字段和按钮复用助手页面形式及现有共用组件规范；新增组件实施前仍须完成官方组件评估。管理HTTP契约见§8，页面仅提交对应API定义的写入字段。

### 7.3 登录页面

增加独立登录页/login，作为has_guest=true时的应用入口。未登录访问应用页面转到登录页；直接调用业务API必须由服务端拒绝为UNAUTHENTICATED/401，SSE、文件读取和导出同样核验身份，不能只依赖页面跳转。has_guest=false时进入/login转回应用，不建立访客登录状态。

登录页提供账号、凭据输入与登录按钮；admin使用固定账号admin、密码admin。访客账号对应users.name，使用管理员创建或重置的密码，不允许仅凭用户名登录。

登录页视觉投影：浅灰蓝页面底色、柔和浅绿装饰和中性灰黑正文；宽屏采用左侧用途介绍、右侧登录表单的双栏布局，窄屏上下排列并收起装饰示意。介绍只说明已有项目／工作区、助手对话和文档能力，不展示虚构资源或运行数据。账号与密码显示显式label，复用04 FORM-001的settingsInput／settingsLabel；登录及重试复用BUTTON-001的Button。提交期间禁用字段和重复提交，原位显示等待；API或网络错误复用顶部ErrorToast且保留账号，密码始终遮蔽、不持久化，成功后清空。首次身份读取显示加载，失败提供显式重试，不自动轮询。复用既有LoginGate、原生布局、lucide图标及共用控件，不新增可见组件体系。登录容器独立占据视口并允许纵向滚动，兼容应用body禁止滚动及移动端键盘压缩视口。实现后npm run typecheck与git diff --check通过；本次只调整页面投影和既有请求等待／错误反馈，未新增API或测试文件，未执行浏览器视觉验收、生产构建或操作运行服务。

登录成功后由服务端确认身份并进入应用，admin获得管理入口，访客只看到获授项目／工作区，工具按服务端固定集合装配，不显示工具配置入口。返回目标限应用内合法地址；客户端提交的用户名、角色或目标资源不能直接成为授权事实。登录失败留在页面并显示API错误；登录页固定提醒“同一时间仅允许一位访客在线，再次登录会使原登录下线”；GUEST_ALREADY_ONLINE/409显示“原登录正在下线，请稍后重新登录”，不展示占用账号信息、不自动轮询或重试。提交中禁止重复提交，不保存或回显密码。登录界面复用共用表单和Button，实施新增可见组件前完成既有组件治理要求。

登录不新增登录会话表；签名Cookie、退出与HTTP契约见§8。IdentityView.guestMode=true且authenticated=true时，在左侧导航底部显示共用Button“退出”，其后以淡灰色显示IdentityView.user.name（长名称单行截断），管理员和访客一致；关闭模式不挂载退出动作。LoginGate提供独立动作上下文，IdentityView上下文保持只读；点击按user-auth-v1锁串行POST /api/auth/logout，等待期间显示“正在退出…”且禁用重复点击，不自动重发。成功通过浏览器完整导航返回/login，销毁当前页面全部内存资源缓存及连接；/login复用首页LoginGate入口。收尾已撤销的USER_LOGOUT_PENDING／USER_LOGOUT_FAILED同样完整导航，登录页显示“已退出，后台任务仍在收尾”；退出Route仅对这两种确认撤销错误清同属性Cookie，来源拒绝／非法入参不清Cookie。其他API／网络失败保留当前页面并用ErrorToast提供重试。认证动作结束后以不含身份的auth-changed通知其他标签页，各页完整重载后单次读取auth/session再装配，避免复用旧缓存或订阅；不支持BroadcastChannel时使用既有约定localStorage事件，clientId保持不变。启用访客模式但认证配置或目标Schema不完整时，应拒绝受保护请求，不能回退为匿名管理员。

## 8. 架构与API契约

### 8.1 分层、部署及通用HTTP

用户模型和集合校验放domain／application，users SQL放infrastructure/database，目录身份检查和密码／签名实现放infrastructure，真实身份到规则与工具的转换放应用装配层。Pi系统提示词合成放现有infrastructure/pi；09不导入用户模块，10不导入用户Repository。route与page只作为入口和投影。

首期单进程长驻Node部署，用户及资源互斥、连接清退由同一应用协调器维护；不宣称多进程、多个副本间的内存锁可提供一致性。检测或配置为不支持的多写实例部署时不得启用访客写执行，返回DEPLOYMENT_UNSUPPORTED/503。外部进程恶意改文件的竞态保证仍受09、10边界限制。

路径相对/api，JSON成功沿用{data:...}，错误沿用03的{error:{code,message,recoverable,operationId?}}，需要补充失败事实时仅增加安全details；recoverable表示存在文档规定的核对或重试动作，不代表可以自动重放。JSON未知字段拒绝INVALID_INPUT/400；新增接口不接受表内未声明的查询参数，用户详情／删除／强制下线目标不存在NOT_FOUND/404。所有认证／用户读操作no-store，除明确下线收尾外不调用Pi。新增用户／认证／文件定位API的JSON正文最大64KiB，既有消息及附件API保留原容量，不能被该默认值覆盖；损坏JSON、数组或null返回INVALID_JSON/400，超限REQUEST_TOO_LARGE/413；单次用户授权请求中资源集合各不超过512项、工具集合不超过128项；该请求载荷限额不是Workspace成员上限，成员根按§5.1分批装配，ID非空且不超过128字符，去重排序。所有新增POST／PUT／DELETE，以及has_guest=true时的既有业务写请求校验精确同源Origin；has_guest=false的既有业务沿用原校验，不新增这一前置条件；在本文同源校验适用的请求中，缺失或不符返回ORIGIN_REJECTED/403，不开放跨域凭据请求。预期Origin使用应用服务端已确定的公开地址；直连可取已验证Host与实际协议，已有部署代理适配时只用该适配验证的公开地址，不信任任意X-Forwarded-*头。当前Next入口采用Request URL提供的http／https协议及格式核验后的唯一Host构造目标Origin，Host须为纯主机与可选端口（含方括号IPv6），拒绝空值、多值、用户信息、路径、空白及非法端口；Host缺省时才使用Request URL的Origin。不能直接使用Next按监听地址构造的URL主机比较浏览器Origin，否则绑定0.0.0.0时会误拒绝localhost、局域网IP及域名访问。认证接口与开启模式业务写入口复用同一校验；不根据Origin、Referer、Sec-Fetch-Site或未经验证的Forwarded／X-Forwarded-Host反推目标地址。此约束不新增源IP检测。

DTO定义：

```ts
type UserView = {
  id: string; name: string; status: 'enabled' | 'disabled';
  projectIds: string[]; workspaceIds: string[]; allowedTools: string[];
  revision: number; createdAt: string; updatedAt: string;
  onlineStatus: 'online' | 'offline';
  loginIp: string | null;
  permissions: { canEdit: boolean; canDelete: boolean; canForceLogout: boolean };
};
type IdentityView = {
  guestMode: boolean; authenticated: boolean;
  user: null | { id: string; name: string };
  permissions: { canManageUsers: boolean; canConfigureTools: boolean; decisionRequired: boolean };
};
```

UserView只供管理员，admin的canEdit、canDelete及canForceLogout始终false；访客仅在offline且无变更／清理门禁及活动执行时canEdit=true，此条件加has_guest=true时canDelete=true（还须目标平台支持§8.5.2耐久删除）；canForceLogout只在has_guest=true且online访客为true，收尾未完成时仍允许管理员重试。IdentityView由服务端派生，不作为授权输入；未登录user=null且permissions全部false。DTO不返回密码、哈希、Cookie、签名密钥、原生路径或创建载荷摘要。日期只作展示，ETag使用revision，不用毫秒时间猜测并发。

#### 8.1.1 统一受理与并发边界

本节仅用于has_guest=true的认证业务及两种模式下新增用户管理用例；has_guest=false的原业务不进入新增用户受理区，原有Session门禁保持不变。应用级用户协调器提供一个短时受理临界区，串行化用户／资源变更登记、登录／退出及受保护操作受理；这是进程内锁，不新增持久模型。临界区内只做用户事实复读、相关门禁核验、操作登记或短SQL事务，不能持锁等待模型、文件遍历、worker结束或网络响应。目录生命周期长操作先在临界区按userId及规范名称登记排他门禁，再在区外执行文件动作；提交SQL前重新进入临界区复核。同一协调器登记资源ID集合，资源删除／成员变更先在区内发现全部受影响users，避免用户锁与资源锁顺序反转；§8.4～8.5中的“用户／名称／资源互斥”统一由该门禁机制实现，不另建相反顺序的嵌套锁。

业务写操作不能只在请求入口验一次Cookie：在原Session执行门禁受理处重新核验nonce仍有效、用户revision及所属资源门禁，并登记{userId,nonce,resourceId,sessionId,operationId}活动，再离开受理区执行。先登记后下线则下线必须等待／取消该活动；先建立下线门禁则受理失败401，不准备新journal。短SQL类操作也须在同一受理区复核后提交。保留原有Session执行锁及journal顺序，不持受理锁等待Session锁；竞争时返回原忙碌错误或释放后重新核验，不能绕过受理门禁。

长连接、下载流及lease登记所属userId和nonce，注册时再次核验；撤销nonce可关闭相应连接。运行注册包括接受后尚未开始prompt的排队任务、初始化、配置、压缩、文件提交及工具worker，结束确认后才注销。nonce撤销后不得启动已排队模型请求。强制下线仅取消该用户发起的活动，不中止同资源内管理员的活动或释放管理员lease；unknown历史记录不是仍在执行，但原Session的unknown门禁继续有效。正常HTTP认证和该受理复核不包含活跃度／源IP／时间检测。

### 8.2 凭据与登录状态

创建及重置访客密码要求6～12个Unicode码点，不要求大小写、数字或特殊字符组合，纯数字、纯字母及空格均允许，不trim、不Unicode规范化密码，拒绝NUL。登录原样验证已保存密码，保留最多128码点／512字节的历史凭据输入边界，不因新建／重置规则变化使已有密码失效，不自动改写密码哈希。admin固定admin不适用访客长度规则。开发热更新不得继续用全局缓存管理实例的旧密码策略处理新表单；管理实例声明密码策略版本，bootstrap在返回缓存前核对。旧缓存缺少版本或版本不符时返回SERVICE_RESTART_REQUIRED/503并明确提示重启，不自动重建实例、清除未决创建／更新门禁或改写登录状态；服务重启由操作者执行。访客密码使用Node scrypt，N=32768、r=8、p=1，随机盐16字节，派生值32字节，maxmem至少64MiB；存储版本化算法参数，验证使用恒定时间比较。密码哈希任务（登录、创建、重置及假哈希共用）并发最多4个，队列最多32，超出AUTH_BUSY/503，不记录请求密码或完整载荷。

所选settings.json不包含、也不要求认证密钥。has_guest=true时，进程启动生成32随机字节作为本次HMAC密钥，只保存在内存，不落盘、不记录日志，不从环境变量、admin密码、另一份settings.json或已有user_auth_secret派生或读取。false时不生成该密钥。该密钥仅用于访客模式下的登录凭据签名，用户创建／修改不依赖它。签名Cookie名user_auth，使用HMAC-SHA256；编码为base64url(UTF-8 JSON载荷).base64url(HMAC-SHA256(前一编码段))，拒绝额外段、非规范编码及超过4KiB的值。载荷包含v=1、userId、revision及随机nonce，访客额外包含clientId，管理员不包含clientId；nonce为16随机字节base64url；载荷拒绝未知键，userId为≤128字符非空字符串、revision为正安全整数，v仅允许整数1，nonce须解码为16字节且规范编码；访客clientId沿用§8.2.1的32字节规范编码校验。Cookie载荷键顺序固定为v、userId、revision、nonce、clientId（管理员省略最后一项），JSON无额外空白，复用nonce时按同一方式重建相同签名值，不把HTTP Cookie属性纳入签名。管理员与访客均不设置exp、登录租期、空闲超时或续约机制。Cookie使用持久Cookie（Max-Age=400天，受浏览器自身上限约束），仅登录时签发，不创建刷新／续约API或定时任务。服务端不按Cookie年龄判定下线：登录后保持在线，直到主动退出、管理员强制下线或应用重启。浏览器自行清理Cookie只使该浏览器需要重新登录，不自动将服务端用户标记离线。

请求仍须校验Cookie签名、本进程nonce登记、用户存在性及启停／revision等基本授权事实；这不是在线有效期检测。源IP、网络状态、最后访问时间及空闲时长均不参与认证判断。不接受客户端自行声明身份，也不能只凭online_status放行业务请求。

Cookie固定HttpOnly、SameSite=Strict、Path=/，不设置Domain；HTTPS使用Secure，本机HTTP开发不设置Secure。退出清除相同属性Cookie并移除本进程登记的当前nonce；后续认证同时核验nonce登记，复制的同一Cookie也随该nonce移除失效。不新增登录表或耐久token黑名单，进程重启要求重新登录。访客改密码、启停及授权更新递增revision，使其全部旧Cookie失效；admin固定不可编辑；撤销全部登录只需重启进程，内存密钥与nonce登记同时消失，不通过更换配置密钥实现。

合法形状的登录凭据验证失败统一INVALID_CREDENTIALS/401，不区分用户名不存在、密码错误或停用；不存在用户也执行等价假哈希验证。按规范账号限制每滚动60秒10次失败；可靠来源地址存在时叠加相同来源限制，来源未知时只使用账号限制，不能因IP缺失拒绝登录。达到限制后后续尝试返回AUTH_RATE_LIMITED/429及Retry-After；只用有界内存窗口，不新增表，不宣称重启后保留限流。has_guest=false时身份解析为固定admin，不接受Cookie切换为访客；用户表尚未获准升级时仍可沿用原管理员业务，但用户管理API返回SCHEMA_INCOMPATIBLE，不能隐式建表。

#### 8.2.1 浏览器标识

本设计中的客户端“指纹”采用随机clientId，只识别同源浏览器存储实例，不采集Canvas、字体、屏幕、硬件、User-Agent或IP来计算身份。浏览器以crypto.getRandomValues生成32随机字节，编码为无填充base64url（43个字符），保存到同源localStorage的user_client_id_v1；首次访客登录前生成，此后刷新、关闭页面、主动退出或强制下线均不自动更换。同一来源的不同账号共用该标识，不按用户名建多个标识；其他来源、隐私窗口或独立浏览器配置有独立存储，视为不同客户端。访客登录请求必填clientId，服务端严格校验规范编码及解码长度；缺失或非法INVALID_INPUT/400。localStorage或安全随机源不可用时页面显示CLIENT_ID_UNAVAILABLE并阻止访客提交，不降级为空串或固定值；不影响管理员使用admin/admin登录。

生成与读取以同源Web Locks的user-auth-v1锁串行化：持锁后先读取并校验现有值，合法则直接复用，缺失或损坏时才生成、写入并立即读回验证；登录请求也在同一锁内读取最终值后提交，直到响应结束才释放，防止首次多标签页各自生成不同值。首期访客页面支持具备Web Locks、localStorage及安全随机源的浏览器，网络部署须通过HTTPS提供这些能力（浏览器认可的localhost可信上下文可用）；能力缺失显示CLIENT_ID_UNAVAILABLE，不实现靠定时器争抢localStorage的伪锁。此锁仅协调本浏览器，服务端仍必须独立处理任意客户端并发，不能把浏览器锁当授权依据。

clientId仅随POST /auth/login正文提交，服务端绑定在访客进程内登录登记{userId,revision,nonce,clientId}及签名Cookie中，不新增users列或登录表。普通HTTP、原生EventSource、文件预览及下载由浏览器自动携带HttpOnly认证Cookie，不增加自定义指纹请求头、查询参数或周期采集任务。服务端校验签名载荷的clientId与nonce登记一致；clientId单独不是凭据，不能凭它查询用户、取得Cookie或释放名额。管理员可省略clientId，若提供须为合法格式但不绑定、不保存。

标识可被用户复制，复制clientId、账号密码可复用同一浏览器身份，复制完整有效Cookie可直接使用同一登录；这是明确接受的边界，不承诺物理设备唯一或防复制。复制后仍共享唯一nonce和访客名额，退出或强制下线使所有副本一起失效；此处“失效”指旧Cookie无法使用，拥有密码及clientId的调用方在名额释放后仍可明确重新登录，不将强制下线解释为永久封禁。清理localStorage后生成的新标识视为另一客户端，明确验证账号密码后可按§8.2.2接管已在线登录；若仍有有效Cookie，现有请求可继续使用，页面不自动因本地标识变化撤销认证，重新登录须按下节规则处理。

#### 8.2.2 登录提交、退出与失败结果

登录name按§3.3的字符串／长度及NFC规则规范化并精确查找；登录允许精确admin，不执行创建时的保留名称拒绝，Admin等别名不映射到admin。密码原样验证；无效name／密码类型为INVALID_INPUT/400，合法但凭据错误为INVALID_CREDENTIALS/401。密码哈希验证在受理锁外进行，完成后在受理区重读id、status、revision和密码哈希，变更则返回USER_CONFIGURATION_BUSY/409，由用户主动重新提交，不能凭旧哈希签发或在服务器内部反复重算。在受理区先按下文判断能否复用已在线登记；仅首次建立登录时生成随机nonce与Cookie，在短SQL事务写online_status及访客login_ip，提交确认才加入进程登记（同步登记失败也不得发Cookie，并保留在线事实供下线核对），最后发Set-Cookie；此过程受同一受理门禁保护。SQL失败不登记、不发Cookie；提交结果不明先核对，无法证明返回AUTH_LOGIN_FAILED/500，保持online的保守事实，管理员可强制下线。进程在SQL提交后终止由重启重置处理。

再次登录先验证账号密码；即使已持Cookie，登录恢复也不绕过密码验证或限流。已携其他账号有效Cookie时返回AUTH_ACCOUNT_SWITCH_REQUIRED/409，须先主动退出。访客目标已在线时，只有目标userId、revision及提交clientId均与现存有效nonce登记匹配、且没有下线门禁，才复用原nonce并重发相同签名Cookie返回200；即使原Cookie丢失也可恢复，不新增登记、不旋转凭据、不更新login_ip或额外占名额。不同账号或clientId密码正确时自动接管旧访客登录：同步撤销旧nonce、建立下线门禁，复用强制下线的活动stop与offline收尾（可调用Pi abort），等待完成后复核目标status/revision/passwordHash及配置门禁，再按唯一名额事务建立新nonce。旧Cookie立即无效；错误密码不撤销原登录。任意访客下线门禁期间仍GUEST_ALREADY_ONLINE/409，目标门禁USER_CONFIGURATION_BUSY/409；超过10秒或SQL失败沿用USER_LOGOUT_PENDING/USER_LOGOUT_FAILED，不签发新Cookie，收尾结束后允许用户主动重试。不新增表或迁移。错误响应不得返回占用者姓名、IP、clientId或凭据；恢复成功仅通过Set-Cookie返回调用方自身凭据，不在JSON中返回。管理员允许多个登录，不受访客名额限制；携当前管理员有效Cookie重复登录复用原nonce。SQL提交成功但响应丢失可能留下无法由该浏览器退出的登记，不自动推断离线，管理员可强制下线。nonce只登记服务器签发值，验证签名采用恒定时间比较；签名正确但未登记的值仍无效。

GET /auth/session对无凭据、无登记、签名错误或已撤销凭据都返回200 authenticated=false，不自动中止其他有效登录，也不发送清Cookie的Set-Cookie，避免旧GET响应迟到清掉刚建立的登录；其他受保护业务API返回UNAUTHENTICATED/401。已认证身份下UserView／IdentityView按当前事实派生；has_guest=false时IdentityView始终投影authenticated=true、固定admin、canConfigureTools=true、decisionRequired=false；canManageUsers按用户Schema兼容且用户初始化／重置成功派生，无users或用户专属故障时为false，不能让应用壳因用户管理不可用而跳/login。原可信管理员业务继续，用户管理返回SCHEMA_INCOMPATIBLE/409或USER_MANAGEMENT_UNAVAILABLE/503，不伪造可用用户列表。

登录与退出页面请求均使用同一user-auth-v1浏览器锁串行化（管理员在支持该能力时也复用）；不自动重发POST，登录／退出结束后广播无身份数据的auth-changed消息，各标签页收到后清空旧资源缓存、关闭旧订阅，并只发一次GET /auth/session取得当前身份后重新装配。客户端对认证读取及业务响应保存本地身份代次，身份切换后丢弃旧代次响应；auth/session的HTTP错误显示不可用，不能解释成authenticated=false。收到auth_required或当前代次业务401时关闭旧连接、清缓存并转/login，不自动用保存的密码或clientId恢复登录；密码不保存到localStorage、sessionStorage或事件消息。无BroadcastChannel时使用localStorage中的user_auth_event_v1随机事件值及storage事件通知；事件不含Cookie、clientId、账号或密码，不用作认证或在线事实。这个事件同步不创建轮询；同一标签页显式完成动作后也执行相同同步。

POST /auth/logout没有凭据或凭据已撤销时重复返回200并清Cookie，不释放他人的访客名额；有效访客凭据先撤销唯一 nonce 并关闭其连接，更新登录状态后释放全局访客名额。管理员退出仅撤销当前 nonce，最后一个管理员 nonce 退出才更新离线状态。两种身份的已受理活动均继续；收尾失败返回§8.5.1规定的409／500，同时仍清Cookie且旧凭据无效，页面转/login并提示“已退出，后台任务仍在收尾”，不能通过重登录穿透门禁。admin同样按nonce数量维护online_status；最后退出可取消其发起活动，但不写admin的login_ip或其他不可变列。has_guest=false的退出只清Cookie，不退出可信管理员模式。

#### 8.2.3 登录判定顺序与响应边界

身份与名额判定采用以下固定顺序，不由各Route自行选择错误码：模式／部署／Schema可用性→同源与JSON形状→凭据类型、clientId格式及限流→密码验证→受理区复读用户事实→账号切换检查→目标用户门禁→访客名额／复用检查→提交与登记→响应。密码验证期间发生配置变化返回USER_CONFIGURATION_BUSY/409，客户端保留账号但清空密码，用户主动重试；不在服务端循环哈希。合法但错误的凭据始终INVALID_CREDENTIALS/401，不能提前返回名额占用而绕过密码验证。

| 受理区内事实（密码已验证） | 行为 |
| --- | --- |
| 目标用户有下线／配置／删除门禁 | USER_CONFIGURATION_BUSY/409，不恢复、不发Cookie |
| 管理员无门禁 | 复用本次已携带的有效管理员nonce，否则新建管理员登录；不查询或占用访客名额 |
| 访客全局名额空闲，目标offline且无活动／未知登录门禁 | 创建唯一访客nonce并占名额 |
| 在线访客就是目标账号，revision及clientId与登记匹配 | 复用唯一nonce，保持SQL不变，重发相同Cookie |
| 其他账号占名额，或目标clientId不匹配，或登记无法证明有效 | 正常在线时按§8.2.2接管；任意访客下线门禁期间仍GUEST_ALREADY_ONLINE/409 |

认证恢复也在同一受理锁内复核nonce，不能先读取后在强制下线结束后重新登记旧值。恢复先受理、随后下线：即使恢复响应迟到写入旧Cookie，该nonce仍已撤销，后续业务401，不能重新置online；下线门禁先建立则恢复409。若下线已全部结束、目标offline且名额空闲，再次输入正确密码建立的是新的登录nonce，属于新登录意图，允许使用原clientId；强制下线不是账号停用。复制凭据的请求适用完全相同顺序。

普通业务响应、401及GET /auth/session都不设置／刷新／清除认证Cookie；仅POST登录成功与POST退出响应可设置该Cookie。过时响应可能影响浏览器本地Cookie存储，但服务端从不根据Cookie重新登记登录，且客户端必须经当前auth/session确认身份，不保证任意第三方并发请求或被复制凭据的浏览器获得跨设备Cookie响应排序。

### 8.3 登录与用户管理接口

| 方法与路径 | 许可、请求 | 成功返回与副作用 |
| --- | --- | --- |
| GET /auth/session | 公开读取启动模式与当前身份，无正文 | 200 IdentityView；缺失或失效凭据统一authenticated=false，不改Cookie、不修改online状态、不打开Pi |
| POST /auth/login | has_guest=true；{name,password,clientId?}，访客必填clientId，管理员可省略；无幂等键 | 200 IdentityView并设置Cookie；服务端将online_status更新为online，访客尽力记录login_ip，不修改revision；接管可通过既有活动stop调用Pi abort，不调用模型；正常访客占用时按§8.2.2接管，门禁期间GUEST_ALREADY_ONLINE/409，同账号同clientId通过密码验证可复用原凭据，管理员不占名额；false时GUEST_MODE_DISABLED/409 |
| POST /users/:id/force-logout | 仅has_guest=true的admin，目标访客；空正文或{}，Idempotency-Key必填，无需If-Match | 200 {userId,onlineStatus:'offline'}；按§8.5.1撤销全部登录并停止活动；离线重复调用不改变授权，admin目标403 |
| POST /auth/logout | 同源，空正文或{}，可重复，无幂等键 | 200 {loggedOut:true}并清除Cookie；不删除Session；最后一个登录退出更新登录状态，已受理执行继续 |
| GET /users | 仅admin，无参数 | 200 {items:UserView[],pendingDeletions:[{userId,name,revision}]}，admin置顶，其余按规范名称及id稳定排序，待清理项见§8.5.2 |
| GET /users/:id | 仅admin，无正文 | 200 UserView及ETag |
| POST /users | 仅admin；{name,password,projectIds,workspaceIds,allowedTools}，后三项仅省略时缺省[]，显式null或非数组拒绝400；不要求Idempotency-Key | 201 UserView及ETag；按§8.4创建用户与目录；重试名称冲突后由GET核对，不重设密码或覆盖目录 |
| PUT /users/:id | 仅admin，目标必须离线访客；{status,projectIds,workspaceIds,allowedTools,password?}，除password外必填；If-Match必填 | 200 UserView及新ETag；按§8.5整体替换可写配置，password省略保持原哈希 |
| DELETE /users/:id | 仅has_guest=true的admin，目标必须离线访客；无正文或查询参数，If-Match必填；路径只定位用户，服务端派生所有清理位置 | 200 {deleted:true,userId}，该users及guest_sessions行和本应用个人目录均已删除；Pi历史与资源保留；失败按§8.5.2 |

If-Match格式为带引号的user:<id>:<revision>，缺少PRECONDITION_REQUIRED/428，过期VERSION_CONFLICT/409。PUT不新增耐久幂等记录：同一旧ETag重试返回409，客户端GET核对当前状态，不自动重放密码或许可变更。admin任何PUT／DELETE返回ADMIN_IMMUTABLE/403；访客在线时PUT／DELETE返回USER_ONLINE/409，不接受请求体onlineStatus覆盖在线事实。has_guest=false时访客DELETE返回GUEST_MODE_DISABLED/409，不删除记录或目录。

用户创建不保存创建键或载荷HMAC，不依赖额外认证配置，关闭访客模式时同样可创建／修改。名称唯一约束防止重复创建；响应丢失后客户端通过用户列表／详情核对，不把名称相同视为载荷相同的成功重放，不自动重设密码。既有业务Session的幂等与journal保持原契约不变。

项目／工作区候选复用既有管理员列表API，已分配对象可由GET /users派生展示占用提示，保存仍以事务核验为准。工具候选使用GET /tools?audience=guest（仅admin，has_guest两种模式均可），省略audience仍是10原有管理员目录，其他值或重复参数INVALID_INPUT/400。返回仍为10的ToolCatalog：仅包含完成访客边界接入的kind=tool项，defaultSelected全部false；bash的description、available、unavailableReason及incompatibleWith来自访客受控实现，六个文件工具来自双路径接入能力，web_fetch只在无任意本地文件访问且明确兼容强制决策后列出；不包含path_decision复选项。未接入安全适配的工具不列入候选；已完成适配但引擎暂不可用的项保留available=false。此投影只读注册表，不初始化Pi或试运行工具。所有引用保存前在SQL事务中再次核验存在性及单用户分配；未知工具INVALID_INPUT/400，原生任意shell或无受控能力工具FORBIDDEN/403，完成访客接入但引擎暂不可用工具可保存授权；未接入访客适配的项即使在管理员目录已注册仍FORBIDDEN/403。运行时对固定集合验证available及incompatibleWith，冲突TOOL_CONFIGURATION_CONFLICT/409，不可用TOOL_UNAVAILABLE/409。资源不存在NOT_FOUND/404，名称重复USER_NAME_EXISTS/409。访客无权读取其他用户的管理DTO；管理接口统一FORBIDDEN/403，无权业务资源返回NOT_FOUND/404以保持定位边界。

### 8.4 创建用户与目录的一致性

管理员创建请求先验证身份、参数和Schema；在受理锁外计算密码哈希，生成本次确定的新userId，再按§8.1.1取得规范name和资源集合的变更门禁。目录只由该创建用例建立，不能由模型工具在不存在的users根下自行初始化用户。

1. 创建用户时校验runtimeRoot；users根不存在则排他创建并设置POSIX 0700，已存在则核验真实身份，不能为符号链接。目标目录或该名称的未完成删除标记存在时返回USER_DIRECTORY_EXISTS/409，不收养、覆盖或递归删除。
2. 在SQL事务外确认父目录身份，以排他mkdir建立users/<name>，POSIX设置0700，并固定目录身份；非POSIX按平台能力验收。出现EEXIST拒绝，不接受外部竞争创建的位置。名称门禁阻止此时登录及并发创建；目录存在不表示用户行已创建。
3. 目录身份复查后进入短受理区及SQLite写事务，重新核验管理员凭据、名称、资源引用、根目录边界及其他访客集合，INSERT一条确定userId、status=enabled、revision=1、online_status=offline、login_ip=NULL的完整users行并提交，不持SQL事务等待文件操作。提交确认且名称门禁解除后才通知列表并返回DTO，permissions按收尾后的事实计算；新建离线访客canEdit=true，成功POST与随后GET一致。
4. 提交前失败回滚SQL，只用rmdir移除本请求新建且身份未变化的空目录，再解除门禁。非空或身份变化绝不递归删，返回USER_CREATE_FAILED/500并明确存在受管理残留，由操作者核对。
5. 数据库提交结果不明时，使用新只读连接按本次userId及name核对；可证明已提交则返回成功，可证明未提交则清理本请求空目录，否则USER_CREATE_UNKNOWN/409，保留目录和本进程名称门禁，客户端通过列表／详情核对，不自动重放副作用。

SQLite事务不使文件系统原子化：进程在mkdir后提交前崩溃可能留下孤立目录，下一次创建必须报冲突，不自动收养。数据库已提交但目录被外部移除时同样拒绝执行，不重建隐藏丢失。该方案只保证受控失败和可核对结果，不宣称跨SQL／文件系统exactly-once。

### 8.5 在线状态与离线修改

users.status继续表示enabled／disabled；新增online_status表示online／offline，二者不能混用。在线状态只由服务端维护并在UserView返回，管理员列表直接展示；修改用户请求不得写该字段。维护在线状态及login_ip不改变revision或updated_at，不触发admin不可编辑规则的业务字段变更。

访客名额是全应用的单一名额，不是每账号各一个。密码验证通过后，在§8.1.1全局受理临界区内检查任意非admin用户是否online或有访客下线／登录提交未知门禁；已占用时先判断§8.2.2的同账号同clientId复用条件；不满足则按§8.2.2撤销旧登录并等待收尾，再复核目标及全局名额；已有下线门禁仍GUEST_ALREADY_ONLINE/409，不发Cookie。空闲时在同一BEGIN IMMEDIATE事务再次检查并更新目标访客online_status=online，提交确认后同步登记唯一nonce，再释放受理锁并返回Cookie。部分唯一索引冲突同样映射GUEST_ALREADY_ONLINE/409；并发登录可先后成功，任何时刻至多一个有效访客nonce，较晚接管使旧Cookie失效；同账号同clientId可复用nonce，接管收尾期间其他请求拒绝，失败请求不占名额。进程内nonce登记按userId唯一维护访客凭据及clientId，不同clientId登录必须先撤销旧nonce；同账号同clientId恢复按§8.2.2复用现有登记，不通过IP辨认设备。

登录提交结果不明、nonce登记失败但SQL已在线、响应丢失或浏览器Cookie丢失都保守保留名额，不能用“没有连接”推断释放。管理员仍可登录并对占用访客强制下线。同账号同clientId在密码验证后的恢复按§8.2.2处理，不作为第二个登录；凭据提交已确认且登记存在时，响应丢失或Cookie丢失可恢复，否则由管理员强制下线。用户级login_ip只记录实际新登录的来源，不保存IP历史或每设备表。

页面不创建续约、认证轮询或有效期检测定时任务。关闭页面、断网、IP变化及长时间不操作都不改变服务器online状态；只要用户没有主动退出、被管理员强制下线或遇到应用重启，就保持在线。业务请求只核验当前凭据和授权，不比较IP，也不维护最后活跃超时。

登录来源IP仅作管理员查看信息：基础设施能够可靠取得TCP对端时记录规范IPv4／IPv6，IPv4映射IPv6转为IPv4；若已有可信反向代理适配则使用其已验证来源。不新增trusted_proxy_cidrs配置、代理探测或IP验证流程；不能可靠取得来源时写NULL，不能因此拒绝登录，也不直接信任任意客户端填写的转发头。源IP变化不返回认证错误，不强制重新登录，不关闭连接。

访客退出移除其唯一 nonce，清空 login_ip、标记 offline 并释放全局名额，已受理执行继续。Cookie丢失或页面关闭不会伪造主动退出；管理员可用强制下线清理这些仍在线的用户。不新增登录表，nonce／活动登记保存在进程内，online_status及login_ip保存在唯一users表。

启动由src/instrumentation.ts的Node register钩子调用用户bootstrap并等待初始化结束；Node专用导入必须置于显式NEXT_RUNTIME === 'nodejs'分支内，使Webpack能从Edge编译目标剔除SQLite／fs依赖，不能用分支外导入或运行时提前return代替。启动不依赖首次/auth/session或/users请求；生产构建阶段跳过这一运行时初始化，不能打开用户库。进程内共享已初始化服务，后续认证／管理请求不重复重置在线状态。关闭模式用户专属重置失败需报告错误并保持管理能力禁用，原业务继续。

每次应用重启，在开始接受登录及业务请求前，无论has_guest为true还是false，都在同一短事务将所有访客（name不等于admin）的online_status统一重置为offline、login_ip置NULL，并将admin的online_status重置为offline；同时清空上一进程的登录nonce、连接及活动登记。has_guest=false的固定管理员身份由模式派生，不因此新增登录登记。只要已有users表及其目标结构兼容，就必须执行该重置，不依赖上次是否正常退出，也不沿用数据库中残留的online状态。此重置只写online_status及login_ip，不修改status（enabled／disabled）、revision、updated_at、密码、资源集合、工具授权、用户目录或业务Session记录；不将停用访客重新启用。

旧Cookie不恢复登录，全部访客必须重新登录；不能通过读取旧Cookie把用户自动标记为online。启动时须确认没有其他仍在服务的旧进程，禁止一边重置一边让旧进程继续执行。目标库可用但状态重置失败时，has_guest=true阻止启动；has_guest=false按§1.2仅禁用用户管理并报告错误，原管理员业务继续；开启访客模式时不得以在线状态未知继续服务；已有库缺users时仍按Schema兼容与显式迁移边界处理，不为重置隐式建表。重启不自动重发旧任务、不解除原Session的unknown门禁。

所有用户均不设登录到期扫描任务。管理员强制下线或最后一个登录退出时，SSE 发送 auth_required 后关闭。强制下线在活动结束前维持下线门禁；主动退出后活动仍在执行时，禁止修改或删除该访客。网络断开本身不触发该流程。

管理员PUT在目标用户互斥内检查在线状态及活动登记，online直接USER_ONLINE/409；offline但仍有活动或门禁返回USER_CONFIGURATION_BUSY/409，绝不自动abort或强制下线来修改。离线时建立变更门禁，阻止并发登录和新操作；按资源类型及ID固定顺序取得相关资源互斥，再开启SQL事务重新检查revision、offline及资源引用／唯一分配，更新允许字段、updated_at和revision=revision+1。明确未提交时整体回滚并解除门禁，成功后旧版本Cookie失效。UPDATE只允许status、project_ids、workspace_ids、allowed_tools、password_hash（提供时）、updated_at及revision，其他列禁止写；以id、旧revision及offline作条件，BEGIN IMMEDIATE内检查资源引用和其他users集合。SQL提交结果不明时在门禁内重读完整预期配置（含内部密码哈希）及revision，匹配新值返回成功、匹配旧值返回USER_UPDATE_FAILED/500，无法证明返回USER_UPDATE_UNKNOWN/409并保留变更门禁；GET可核对事实，后续PUT先只读核对解除门禁，不能重做未知写入。登录、主动退出与强制下线使用同一个用户互斥，不能在离线检查与提交之间穿透；下线门禁期间旧凭据直接401。

资源删除、成员变更或根路径变更若影响任何在线访客，同样拒绝RESOURCE_USER_ONLINE/409；不以修改资源的旁路改变其实际权限。管理员若需停止执行可使用既有interrupt，但只停止执行不等于退出登录，也不能据此跳过在线保护。关闭访客模式时没有访客登录／运行，创建和修改按离线流程办理，不生成或读取认证密钥。

#### 8.5.1 强制下线与主动退出收尾

USER-034：强制下线浏览器控制键复用web/api/random-uuid.ts，HTTP来源缺少crypto.randomUUID时使用getRandomValues生成UUID；同一未决操作保留原键，不新增不安全随机降级。验收覆盖原下线接口幂等及待收尾流程，浏览器HTTP点击待验。USER-035：访客重复登录接管按§8.2.2，验收涵盖同账号新clientId/不同账号、错误密码不撤销、旧Cookie与退出副本不能影响新登录、并发最终单一nonce及收尾失败不签发。状态：代码已接入。实际运行tests/users-api.test.cjs共18项通过，使用临时库/目录及受控活动端口；覆盖同账号新客户端及不同账号接管、错误密码保留旧登录、并发最终唯一有效凭据、旧Cookie退出不影响新登录、取消待收尾拒绝新登录、强制下线同键与SQL失败回归。git diff --check通过；HTTP浏览器强制下线与双客户端交互待验。未执行生产构建/部署、未改用户数据库、无需迁移。

强制下线的Idempotency-Key为1～200个可打印ASCII字符，拒绝首尾空白、多值及控制字符；缺失IDEMPOTENCY_KEY_REQUIRED/400；管理员一次明确点击生成一个新键，网络结果未知或USER_LOGOUT_PENDING时保留该键，禁止自动生成新键重试。application在本进程以{adminId,targetUserId,key}登记固定下线操作及首次受理时的目标nonce，门禁串行处理；同键请求只共用／核对这一操作，不因用户重新登录而撤销新nonce，结束后返回原200结果。目标初始已offline则登记无副作用成功结果；不同目标ID有各自作用域。控制记录在本进程保留至重启，不新增表，全局控制记录最多10000条，达到上限时拒绝新操作AUTH_BUSY/503，不淘汰未决记录后将旧键当新请求；重启后管理员凭据失效，页面丢弃未决控制请求，重新登录后先读列表核对，再以新明确意图发新键，不承诺跨进程耐久幂等。SQL失败或任务待收尾的同键继续原收尾，不新建另一轮取消。

管理员列表为在线访客提供独立“强制下线”操作，许可由UserView.permissions.canForceLogout返回：仅has_guest=true且目标为在线访客时为true。强制下线不是权限修改的隐式副作用；先完成下线，再另行修改或删除。

用户互斥内建立下线门禁，立即撤销全部nonce，使全部旧Cookie失效；不修改密码、资源、工具或revision。先启动活动取消／收尾，再独立尝试短SQL事务清空login_ip（该字段仅是来源记录，凭据失效依据是nonce撤销）；清空IP失败也不得阻止或延迟取消，失败保留online与门禁并返回USER_LOGOUT_FAILED，同键重试继续核对。通过不依赖Session执行锁的abort入口先发取消，再等待prompt、压缩、受控bash子进程、文档worker及已接受文件提交收尾，不能先等待执行锁再abort。SSE发auth_required并关闭，终止下载流、释放访客lease与配置句柄。已发布文件、成功及COMMIT_UNKNOWN证据和Pi历史保留，不声称取消回滚文件副作用。

全部执行结束后写online_status=offline，清除门禁并释放全局访客名额后再返回200；nonce撤销、SSE关闭或abort发出本身均不释放名额。强制下线不等同停用，用户之后仍可凭正确密码重新登录；下线收尾期间登录返回USER_CONFIGURATION_BUSY/409，旧身份均401。等待最多10秒仍未确认全部活动结束返回USER_LOGOUT_PENDING/409，旧身份保持无效，online_status暂保留online且禁止修改权限、继续占用全局访客名额，服务端继续收尾，管理员可重试核对。清空login_ip或最后写offline失败返回USER_LOGOUT_FAILED/500并保留拒绝旧身份的门禁，不伪报成功。服务端在活动结束事件及管理员重试时继续核对并完成offline写入；临时SQL失败仍无法完成时保留门禁并报告，不忙循环、不靠活跃度定时检查。

最后一个登录主动退出只更新登录状态，不调用活动停止，不因网络断开、空闲或源IP变化触发下线。登录与下线串行，下线门禁先建立则旧登录不再有效；重启重置所有访客online_status和login_ip，不恢复旧登录或自动重发任务。

#### 8.5.2 删除用户及对应目录

仅has_guest=true时管理员可删除离线访客；admin始终不可删除。USER-022按用户“清理力度仅限当前项目”的要求限定为本应用配置根applicationConfigRoot下users/<name>个人目录，以及当前数据库该users行和本人guest_sessions行；不清理获授项目／工作区源文件、其他用户目录、原sessions／workspace_sessions、Pi原生文件及journal，不扫描全局Pi／HOME。页面确认明确说明上述范围。目标在线直接USER_ONLINE/409；关闭模式DELETE为GUEST_MODE_DISABLED/409。UserView.permissions.canDelete由服务端按离线、门禁、删除适配能力派生，不由页面推断。

在用户及名称互斥内核验If-Match与离线状态、无活动及旧清理标记，建立登录／变更门禁。验证users根、目标目录真实身份且无其他用户共享；目录有符号链接条目时只解除链接本身，绝不跟随删除链接目标。流程顺序固定如下：

1. 生成随机deleteId，暂存目录为.user-delete-<deleteId>.dir，标记为.user-delete-<deleteId>.json；rootIdentity／directoryIdentity只记录平台可稳定复核的卷／设备及目录文件ID和类型，不以会因改名、写标记或清理而变化的mtime／ctime判定同一目录。在users根中排他创建标记，写入{version:1,deleteId,userId,name,revision,rootIdentity,directoryIdentity}，fsync文件与父目录。暂存名从deleteId派生，不保存客户端绝对清理路径。文件POSIX 0600、根0700；标记仅供服务端恢复，模型工具不能访问其他用户的users父根。
2. 标记耐久后，将原用户目录原子改名到确定暂存名，复核身份并fsync父目录；不允许覆盖已有暂存目标。标记写失败不改名；改名失败保留足以核对的标记并返回USER_DELETE_UNKNOWN/409，禁止继续DELETE行。
3. 在BEGIN IMMEDIATE短事务内复核id、name、revision及offline，先DELETE guest_sessions WHERE user_id=?，再条件DELETE users行（目标不得admin），释放许可集合；两步原子提交，不修改任何资源、其他用户会话或原会话表。新表不存在的历史库无访客会话可删，仅删users；新表存在但不兼容则SCHEMA_INCOMPATIBLE并保留现状。条件不匹配整体回滚并恢复目录。提交未知时先按userId重读核对，不清理文件。
4. SQL确认行已删除后，按已固定目录身份递归清理暂存目录，随后删除标记并fsync父目录；全部完成才解除名称门禁并返回200。目录已清理但标记删除失败仍是清理待完成，不开放同名重建。

SQL明确未提交则把同一暂存目录恢复原名；恢复失败返回USER_DELETE_UNKNOWN/409并保留标记，不自动重建空用户目录。SQL提交状态不明时先按userId读取核对，不能先删除文件；无法核对时保留暂存和标记等待显式核查。提交确认后递归清理暂存目录，完成才返回200。清理失败返回USER_DELETE_CLEANUP_FAILED/500及{deleted:true,cleanupPending:true}安全details，明确用户记录已删除、文件清理未完成，不伪报全部回滚；标记使同名重建保持阻塞。目录原本缺失时返回USER_DIRECTORY_UNAVAILABLE/409供操作者核对，不把缺失直接当已删除成功。

启动重置在线状态后、受理用户管理／访客登录前，读取users根中固定命名、非链接、普通文件且≤16KiB的删除标记；校验版本、字段、文件系统身份及派生命名，只按SQL事实恢复，不依赖可能尚未写入的阶段字段：

| SQL及目录事实 | 恢复动作 |
| --- | --- |
| 原userId／name行仍存在，原目录身份匹配、暂存不存在 | 尚未改名或已恢复，删除标记并解除门禁 |
| 原行仍存在，原目录不存在、暂存身份匹配 | 将暂存恢复原名并fsync，再删除标记；保留原用户全部配置 |
| 原行不存在，原目录不存在、暂存身份匹配 | 删除本次暂存目录，完成后清标记 |
| 原行不存在，原目录及暂存都不存在 | 清理已完成，仅删除标记 |
| 其他组合，包括原名被不同userId占用、两目录同时存在、身份不符、标记损坏或数据库不可核对 | 保留全部现状，报告USER_DELETE_UNKNOWN；冻结该名称和目标用户的登录／写操作，不自动删文件或建空目录 |

该生命周期由application/user-deletion-service协调，infrastructure/auth/user-deletion-store固定本应用目录和标记格式，数据库删除在UserRepository中实现。bootstrap在重置在线状态后、接受身份请求前同步执行恢复；无法核对时拒绝新增用户认证／管理，不对身份不明的目录清理，关闭模式既有可信业务继续。显式DELETE重试可按同一userId、If-Match与标记继续核对；完成且无标记的再次DELETE返回NOT_FOUND。GET /users及其共享SSE返回{items,pendingDeletions:[{userId,name,revision}]}；pendingDeletions只读投影当前有效删除标记，不暴露路径或文件身份，供管理员在用户行已删除后继续同一DELETE。页面显示“核对并继续删除”，复用原If-Match；初次删除用现有确认方式明确本项目清理范围。清理未完成的同名仍被保留标记及名称门禁阻止重建；不引入单独清理HTTP接口、耐久业务表或数据库迁移。

标记持久化前没有目录改名，因此不存在“改名成功但无标记”的正常崩溃窗口。恢复自身中断可以按同一矩阵重做；平台不能证明标记／改名耐久顺序时不开放访客删除，返回USER_DELETE_UNAVAILABLE/503。目录及标记清理后才允许同名新用户创建。无标记的可疑暂存目录仅报告，不扫描猜测归属或删除。此标记只用于文件删除收尾，不是登录表或业务Session数据。

### 8.6 用户文件接口

路径固定为/me/files、/me/files/content、/me/files/download及/me/files/resolve；只允许has_guest=true且当前身份为enabled访客。admin如需代查用户目录不借此接口切换userId，首期不提供代查API。

| 方法与路径 | 入参 | 返回及边界 |
| --- | --- | --- |
| DELETE /me/files | 同源，正文仅{path,type}，path为用户根内非空相对路径，type为file或directory | 200 {deleted:true,path}；删除普通文件或整个子目录，个人根不可删除 |
| GET /me/files?path= | 用户根内相对目录，缺省空串表示根 | 200 {path,parent,entries:[{name,path,type:'file'或'directory',size:number或null}]}；根path=''、parent=null，其他parent为根内相对父路径；目录size=null，文件size为字节数；目录优先、名称按Unicode码点稳定排序，最多1000项，超出FILE_LIST_LIMIT_EXCEEDED/413，不伪造完整列表 |
| GET /me/files/content?path= | 必填用户根内相对文件路径 | 复用03既有FilePreview形状、格式／容量及安全回退，返回path保持用户根内相对路径 |
| GET /me/files/download?path= | 必填用户根内相对文件路径 | 复用03当前原件下载头、有界流、身份变化与取消关闭规则 |

这些接口无SQL写入、lease、幂等键或Pi调用；来源根只能从真实用户派生。三个GET查询只允许唯一path参数，UTF-8不超过4096字节；拒绝绝对路径、NUL、..段、URI及任何符号链接，目标不存在NOT_FOUND/404，文件接口缺少必填path为INVALID_INPUT/400；越界PATH_OUTSIDE_USER_DIRECTORY/403、目录不可用USER_DIRECTORY_UNAVAILABLE/409。列表不显示符号链接、设备、FIFO或套接字；content／download显式指定非普通文件返回INVALID_FILE_TYPE/400，目录列表目标非目录返回INVALID_DIRECTORY/400。文件读取前后复查真实根及目标身份，不返回绝对根或允许指定其他用户名。

DELETE /me/files只由当前启用访客调用，无查询参数。删除前核验个人根和每层目录身份，拒绝越界、目标或祖先为链接、跨设备位置；目录内的链接仅解除自身。目标不存在返回NOT_FOUND/404；目标类型与确认时不一致或处理期间身份变化返回FILE_CHANGED/409。删除直接作用于文件系统，不写SQL、不调用Pi；递归失败可能留下部分内容，返回USER_FILE_DELETE_FAILED/500并重新读取当前目录。页面只在“我的文件”列表中提供删除按钮，确认目录时注明会删除全部内容，删除后刷新列表并关闭对应预览。

POST /me/files/resolve为文件定位读取接口，同源、无幂等键，正文{path:string,scope?:{kind:'project'|'workspace',ownerId:string,sessionId:string}}；path非空且UTF-8≤4096字节，拒绝NUL、URI及glob。scope各字段必填、ID限额沿用§8.1；scope提供时先校验业务Session属于获授owner且读取现有nativeRef.cwd，没有nativeRef返回NO_NATIVE_REF/409，不创建Pi。绝对path直接定位；相对path无scope时按用户根解析，有scope时按该Session固定cwd解析（允许工具返回的../users/...，最终仍须处于当前用户根）。不允许其他自由cwd、userId或用户名参数。POST JSON中的path按原字符串解释，不做URL解码；GET查询由框架解码一次，所有入口都不做递归解码；目标类型不是普通文件或目录（设备、FIFO、套接字等）返回INVALID_FILE_TYPE/400。解析后核验用户根及目标真实身份、拒绝符号链接，成功200 {path:string,type:'file'|'directory'}只返回根内相对位置；不存在404、越界PATH_OUTSIDE_USER_DIRECTORY/403、身份变化FILE_CHANGED/409，其余读取失败FILE_READ_FAILED/500。

用户产物链接的候选原文交给该解析接口，返回相对path后页面调用前述GET预览／下载；每次GET仍独立授权与复查，解析成功不是长期文件许可。项目文件链接继续走原项目范围，用户根外的候选不能由本接口降级到任意宿主路径。客户端不能因字符串以users开头就判定可读，失败保留原文本链接和明确错误，不猜测同名文件。转换只影响链接动作，不修改Pi节点、工具结果或导出原文。独立项目和工作区的“文件检查”默认打开“我的文件”的用户根，通过GET /me/files浏览目录，通过content及download预览和下载；可切换“项目文件”以浏览原有项目范围。访客点击项目范围外的本地文件链接时，先把解析后的绝对候选路径交给POST /me/files/resolve，成功定位普通文件后使用个人文件API；不属于个人目录时沿用原会话文件入口。项目范围内链接仍走项目API。个人文件不提供服务端文件管理器打开动作；不提供改名或上传覆盖接口，文档创建和编辑仍经本轮受控工具。

### 8.7 运行恢复与错误边界

用户目录缺失、根身份变化或规则构造失败在新journal准备前返回USER_DIRECTORY_UNAVAILABLE/409或09的PATH_RULES_UNAVAILABLE/409，不调用Pi。执行中的路径拒绝继续使用10的TOOL_DECISION_DENIED／TOOL_DECISION_UNAVAILABLE；文件提交结果不明仍为COMMIT_UNKNOWN，不能因登录退出或权限变更改写为成功或普通失败。

应用启动只对真正空库按批准目标初始化，建立唯一admin保留行；已有库缺users或约束不符时has_guest=true拒绝进入正常服务并报告SCHEMA_INCOMPATIBLE。恢复登录不重发历史消息，不创建替代Pi树；原生身份、请求journal、完整历史、工具结果及unknown门禁继续沿用既有业务契约。新增用户接口不调用模型；强制下线可调用Pi abort／释放句柄，只有既有会话操作在授权后调用模型。

### 8.8 实施顺序

临时全站503开发门禁已移除。has_guest=true时，业务Route在应用层核验登录和资源授权；未登录返回401，越权返回403或404。has_guest=false不增加认证前置条件。尚未完成全部接口验收前，不得把访客功能标记为整体完成。

开发按以下顺序交付，每步在临时库／目录可审查，不以真实库迁移作为开始编码的条件：

1. domain/user及application用户用例、端口，infrastructure/database中的users目标Schema／约束／Repository与兼容诊断；已有表保留，用户模块在既有7表基线上增加users与guest_sessions为9表（不含图片等其他专属范围的扩展表），不改变旧行。迁移是否执行单独遵守§9。
2. infrastructure/auth中的密码与Cookie、基础来源信息端口，application身份解析及§8.1.1受理协调器，bootstrap注入；先保证管理员／访客／关闭模式及撤销原子边界。
3. 将身份与范围检查接入所有Route对应application入口、catalog／navigation与共享订阅，再实现用户管理和目录创建／删除恢复；所有公开入口默认拒绝未声明的访客能力。
4. 按§6.4～6.5改造两类Session的创建／打开／冷恢复／发送／配置，infrastructure/pi统一装配固定XML、受控资源加载、完整工具集和读写双端口，保留原API、nativeRef及journal。
5. 实现访客bash执行计划、受控遍历及有界流，并提供GET /tools?audience=guest实际能力投影；实现用户文件定位／列表／预览／下载，最后装配登录、用户管理及文件页面。
6. 按§9接口验收矩阵验证；未通过的访客工具保持不可用，不标记需求完成。类型边界变化时运行类型检查，不附带全量测试、真实模型或生产构建。

新旧路径双入口不兼容时阻止访客启用，不以基础单规则执行降级。受控bash按§5.4完成解析、受控遍历、流式阶段及取消验证后才进入访客可授予目录；实际工具装配必须按调用方替换同名bash及兼容元数据。

首期目标包括USER-031的独立访客业务会话；不包括多进程部署、访客自助注册／找回密码、任意目录授权或管理员代查用户文件。这些边界不影响本期契约验收；平台尚未验证的目录权限与文件系统行为按实际证据记录。

## 9. 历史数据与验收记录

现有用户库不因本文自动新增users／guest_sessions或分配资源，不把已有项目、工作区、Session静默归入admin或某个访客。已有Pi身份、原生历史、请求journal、附件和文件保持不变。

用户已明确授权本次升级缺失users的历史库。升级仅新增本文users表、索引、触发器及固定admin行，全部既有表／行／Pi身份保持原样，不分配历史资源、不创建用户目录。scripts/upgrade-users-schema.cjs默认只读生成带摘要的计划；显式execute须核对计划、无其他数据库连接并建立完整备份，再单事务执行并逐表核对原Schema和行摘要，重复执行只核对当前目标。不接受已有但不兼容的users或未知业务Schema；失败回滚，不清库、不自动修复历史。发布包包含该独立升级脚本与目标users-schema.sql，打包显式排除运行时users目录。脚本独立于启动和Schema初始化；本次授权只覆盖该增量目标，不扩大后续迁移授权，不启停用户服务。

后续只按需新增API接口测试，使用临时数据库、目录和受控Runtime。验收以Route Handler或application service的公开接口为边界；受控bash通过实际消息接口及受控模型工具调用验证，不把解析器或内部函数测试归类为API测试。运行前列出对应文件与接口范围，默认不运行全量测试。

| 需求 | 接口验收范围与通过条件 | 状态 |
| --- | --- | --- |
| USER-031 | 两范围会话只写guest_sessions；本人及资源双校验，旧表不可见、资源转授不转移历史、幂等作用域独立、native首次绑定与重开身份不变、原生身份冲突拒绝、导航与订阅隔离、旧库缺表拒绝且管理员仍可用 | 模型/API已实现，定向接口通过；历史库已获授权并完成增量升级，完整消息/恢复矩阵待验收 |
| USER-030 | 对has_guest缺省／false的原业务接口逐项核对§1.2：无Cookie／clientId、缺少新增Origin头、既有基线库无users、用户Schema不兼容／重置失败、无访客密钥或Web Locks时原业务仍可用；tools默认／原生bash／可选决策、模型／助手／Pi恢复、lease／旧幂等键摘要和SSE／下载保持原契约，用户管理失败只影响新接口 | 待实现／待验收 |
| USER-001／002／003／012 | users创建／更新／读取及资源API；唯一admin、不可变列／替换保护、单表集合与单用户资源分配；空集合无授权、历史Session不迁移，新访客Session按USER-031独立归属 | 待实现／待验收 |
| USER-013／014／015／024／029 | auth/session、login、logout及受保护接口；配置选择／缺省／非法值／密钥关闭不生效，scrypt及签名／nonce核验，长期空闲／断网／IP变化保持online，来源未知可登录、首次多标签页串行生成同一clientId、存储损坏重新生成／读写失败或能力不可用明确失败、认证响应迟到不覆盖新身份，全局一个访客名额／管理员不占名额／同账号不同clientId及不同账号接管／同clientId密码验证后复用及Cookie丢失恢复／并发不同clientId最终仅一个有效凭据／同clientId并发复用唯一nonce／标识非法及仅凭clientId不能认证／复制凭据共享撤销／下线与恢复并发不复活旧nonce／退出收尾后释放名额，Cookie丢失不自动下线 | 待实现／待验收 |
| USER-017／023／028 | PUT users、force-logout、资源变更与业务受理；登录／修改／下线并发，旧nonce不可开始新任务、强制下线同键重试不取消后来的新登录，abort不等待执行锁，不停止管理员任务；收尾失败保留门禁；重启重置online及IP但不改授权／历史，不同阶段SQL未知可核对 | 待实现／待验收 |
| USER-004／005／006／007／008／019 | 两类Session创建／open／messages／steer／配置／压缩／fork／恢复；首次和冷恢复装配、跨身份复用及nonce绑定lease、XML不可被助手移除、双路径源／目标预检、临时产物位置、内部read交集、扩展自动执行关闭，保留nativeRef和unknown证据 | 待实现／待验收 |
| USER-009／025 | catalog、navigation、agents／skills、文件／changes／export、共享及会话SSE、管理／MCP／images／files/open直接调用；按§5.3逐项允许或拒绝，无跨资源ID／计数泄露，完整Pi原文不脱敏 | 待实现／待验收 |
| USER-011／020／021／026 | tools?audience=guest、users授权及messages；管理员／访客bash能力分离，固定空集合不补默认、不可用不降级、toolOptions／toolSearch拒绝；&&／管道退出语义、rg跨文件汇总、敏感／链接路径、全量预检、限额／背压／取消、完整description与实际能力一致 | 待实现／待验收 |
| USER-016／022／028 | POST／DELETE users及启动恢复的application接口；名称冲突、目录身份、创建提交未知、删除准备标记各崩溃窗口、恢复矩阵、清理失败阻止同名重建，保留业务资源与Pi历史 | 删除模型/API及页面已接入，定向接口通过；平台崩溃耐久性及浏览器待验，不标记整体完成 |
| USER-018／027 | me/files四接口；scope归属、绝对／cwd相对定位转换、跨用户／链接拒绝、解析与下载间变化、大文件流及安全预览、原始历史不改写 | 待实现／待验收 |
| USER-010／012／014／020／026 | API返回IdentityView／UserView权限及/api/users订阅、浏览器身份代次和auth-changed事件同步；登录／管理／文件页面按这些事实装配，共用表单与Button；访客无工具入口，列表不轮询，迟到响应不跨身份覆盖；页面仅作投影核对，不新增组件／源码断言测试 | 待实现／待验收 |

验收完成后逐项登记实际运行的API测试文件、结果和未覆盖限制；本表不是已经通过的测试证据。不得用函数级、组件或源码断言测试替代接口验收。

本轮审核结论：本文已明确当前范围的模型约束、接口输入／返回／错误、授权白名单、运行装配、并发受理与SQL／目录恢复；补齐clientId首次多标签页生成、同标识登录恢复、登录错误优先级、恢复与下线竞争、迟到认证响应，以及强制下线幂等重试不误伤新登录的契约，设计层无待用户确认的开发阻塞项，可按§8.8进入实现。登录持续在线，全应用同一时刻最多一个访客登录、管理员不占名额，不建设超时、续约或IP变更检测；源IP仅作可选来源记录。新增USER-025～030补足既有目标的验收覆盖；§1.2和USER-030明确关闭访客模式时原有行为保持不变，不扩大用户表数量或新增个人Session模型。

当前实现记录：

- USER-025资源列表泄露修复：user-actor的身份／受理AsyncLocalStorage句柄改为进程全局共享，避免instrumentation和Route模块副本与缓存服务各读独立上下文而落入可信模式；并发请求仍各自隔离。项目／工作区缓存服务装配授权版本守卫，旧实例仅开启模式返回SERVICE_RESTART_REQUIRED，不丢弃运行及未决状态。navigation查询在SQL读取资源／会话前限定授权ID集合，访客空授权返回空对象且不访问其他会话活动；共享订阅每个快照重新执行原请求Cookie认证。新增tests/guest-resource-scope-api.test.cjs使用内存库、临时目录和受控Runtime，实际调用项目／工作区列表Route及共享SSE，覆盖两份actor模块与先创建的服务共存、管理员／访客并发、部分及空集合授权、越权资源404、匿名401、MCP不泄露、后续变更快照及撤销后401、旧缓存拒绝与关闭模式兼容。实际运行node --test tests/guest-resource-scope-api.test.cjs tests/application-events-api.test.cjs（9项通过），以及node --test tests/guest-resource-scope-api.test.cjs tests/users-api.test.cjs tests/users-events-api.test.cjs（17项通过）；npm run typecheck及git diff --check通过。未操作实际服务／数据库，需操作者重启加载新上下文；未做浏览器验收或生产构建，整体USER-025各Route矩阵仍未完成验收。

- 主动退出入口：导航底部MCP下方按IdentityView.guestMode／authenticated挂载共用Button，管理员和访客均可退出；LoginGate独立动作上下文串行调用既有POST /api/auth/logout，等待防重复，成功完整导航/login（复用首页装配）以清空页面资源缓存／连接。确认撤销但收尾未完成时清Cookie并返回登录页显示收尾提示；其他API／网络失败留页提示重试。登录／退出使用同一浏览器锁；跨标签页以无身份auth-changed通知完整重载，无BroadcastChannel时使用storage事件，不改clientId，不轮询。复用既有导航、Button、ErrorToast与原生布局，无新增基础组件。实际运行node --test tests/auth-origin-api.test.cjs tests/users-api.test.cjs，16项通过，覆盖真实退出Route的同源限制、成功／重复退出、收尾pending／failed时清Cookie与旧nonce失效、活动未结束不提前判离线；使用内存库及受控活动端口。npm run typecheck及git diff --check通过；未做浏览器／多标签页实际验收或生产构建，未启停运行服务及操作实际数据库，整体USER矩阵不标记完成。

- 访客密码热更新缓存保护：管理实例声明guest-password-6-12-v1，bootstrap复用全局缓存前核对版本；旧实例缺版本或版本不符返回SERVICE_RESTART_REQUIRED/503，保留原实例及未决操作状态，须操作者重启应用后加载新规则。实际运行node --test tests/users-password-policy-api.test.cjs tests/users-api.test.cjs，16项通过；新增真实POST /api/users Route测试使用临时目录和内存库，验证旧缓存不执行创建、不被替换、返回明确重启提示，以及新实例用123456创建成功并验证持久哈希。npm run typecheck及git diff --check通过。未向运行服务提交创建请求，未启停用户服务或修改实际数据库；运行进程是否仍持旧缓存不能仅凭磁盘编译产物确认。

- 按用户要求，创建／重置访客密码改为6～12个字符，无复杂度要求；后端校验与表单提示一致，既有密码登录不被新建规则拒绝，不改写已有哈希。实际运行node --test tests/users-api.test.cjs tests/users-events-api.test.cjs，16项通过；新增管理application接口边界覆盖5／13位拒绝且配置不变、6位纯数字创建及登录、12位纯字母重置及登录、旧密码拒绝、中文与空格密码允许。git diff --check通过；无类型边界变化，未运行类型检查或全量测试。

- USER-022／028删除定向验收：tests/user-delete-api.test.cjs六项通过，覆盖真实DELETE Route的匿名／访客／admin不可删、同源、If-Match、拒绝正文与查询、在线拒绝、离线许可、用户及本人guest_sessions删除、旧管理员与其他访客行／项目源文件／Pi文件保留、链接只解除自身、SQL失败回滚并恢复目录、活动拒绝、目录缺失、关闭模式拒绝、清理失败安全details／pendingDeletions／同名重建门禁／重启式重试、COMMIT后异常按实际SQL事实核对、改名后中断阻止登录、准备／改名／提交／清理后的恢复矩阵及身份冲突／损坏标记拒绝。结合tests/users-api.test.cjs、tests/users-events-api.test.cjs、tests/users-password-policy-api.test.cjs、tests/guest-bash-api.test.cjs、tests/auth-origin-api.test.cjs共25项定向API检查通过；npm run typecheck、git diff --check通过。全部使用临时库与目录／受控依赖，未删除任何实际访客、未改实际数据库、未启停服务、未执行生产构建或浏览器验收。POSIX目录fsync／rename顺序已实现，真实断电／崩溃与其他平台未验收，不宣称系统沙箱强度。
- USER-022／028删除实现：新增DELETE /api/users/:id，仅管理员、开启访客模式、离线、无活动且版本匹配可删除；admin拒绝。同步耐久标记→本应用users根内原子暂存→短事务先删除本人guest_sessions再删除users→目录清理及标记移除；提交未知先重读，不猜测；SQL失败恢复原目录。清理失败返回安全deleted/cleanupPending事实，GET /users及SSE以pendingDeletions投影原userId/name/revision供显式重试。启动重置后同步按SQL及目录身份恢复，失败阻止新增认证／管理，关闭模式原可信业务继续。名称保留和登录门禁贯通未完成删除。目录清理逐级固定身份，不跟随符号链接；不清理项目／工作区、其他用户、管理员会话、Pi原生文件、journal或任何全局目录。新管理实例含删除版本，旧缓存拒绝并要求操作者重启。页面复用现有确认、Button、ErrorToast及列表布局，删除成功刷新，失败重读事实并保留错误，待清理项可继续；无新增基础组件或数据库迁移。
- USER-020会话发送修复：审查定位共享PromptInput未读取canConfigureTools，访客仍请求/api/tools、挂载工具面板，并随普通消息发送toolSearch=false，触发服务端guestFixedTools的FORBIDDEN。现按auth/session返回许可控制目录请求／工具面板／工具搜索选项；访客提交省略toolSearch及toolOptions，JSON序列化不发送undefined字段。服务端继续独立认证、按本人guest_sessions及资源许可定位，并从users.allowed_tools装配固定集合，未放宽伪造字段校验。两范围共享修复，无模型或数据库变化。实际验证tests/guest-sessions-api.test.cjs扩充application消息接口：普通访客消息可接受、管理员空工具授权不补默认工具且强制决策、写根为本人目录；显式toolSearch=false／true及伪造toolOptions两范围均FORBIDDEN且不准备工具。结合tests/guest-resource-scope-api.test.cjs共2项接口测试通过，npm run typecheck和git diff --check通过。测试仅临时库／目录及受控依赖；未运行组件／页面测试、浏览器、真实模型或生产构建，未操作用户服务或数据库。浏览器发送与完整会话动作矩阵仍待验收。
- USER-031实现记录：新增guest_sessions目标Schema及约束、按请求身份分流两类Repository；访客项目Session ID、创建幂等与操作journal均加入不可变user_id作用域，管理员原算法和路径保留。每行保有独占Pi身份、native cwd与资源匹配；首次绑定冲突返回REQUEST_UNKNOWN，保留原绑定。助手退役在同一事务解除三种会话表的引用，其他字段及原生身份不变；项目／工作区成员引用检查纳入新表。授权服务版本升至2以拒绝复用旧缓存，退出活动回调绑定原身份。共享SSE的变更匹配和快照均在订阅者当前请求身份中执行；认证撤销继续产生读取错误，不静默停在旧快照。发布文件列表包含新SQL；历史库不初始化或自动迁移。
- USER-031实际验收：tests/guest-sessions-api.test.cjs通过1项application接口测试，使用临时库／目录及受控Runtime验证项目和工作区新表创建、同键重试与冲突、管理员/访客会话互不可见、原表逐行保留、Pi首次绑定／原身份重开／碰撞拒绝、资源转授后新访客无旧历史、导航归属及缺表SCHEMA_INCOMPATIBLE且管理员仍可创建。tests/guest-resource-scope-api.test.cjs通过1项HTTP/SSE测试，增加本人会话导航与从其他请求发出的session通知仍能更新本人会话列表，保留撤销凭据后错误验证。tests/application-events-api.test.cjs、tests/users-api.test.cjs、tests/users-events-api.test.cjs、tests/users-password-policy-api.test.cjs共25项通过；启动API测试的临时发布目录补齐新SQL。tests/workspace-session-api.test.cjs与tests/agent-delete-api.test.cjs共9项回归通过（独立临时预加载固定关闭访客模式并禁止生产认证初始化），助手删除接口增加访客行的引用解除／其余字段完整保留验证。本轮合计36项API测试通过；npm run typecheck、git diff --check通过。无真实模型、浏览器或生产构建验收；无用户数据库、迁移或服务启停操作。USER-031历史库升级已按下条完成；完整消息／恢复矩阵仍待验收。
- USER-031历史库升级记录：用户要求“数据升级一下”后执行scripts/upgrade-guest-sessions-schema.cjs；先临时库验证升级／备份／数据保留／重复执行，再核对实际库无其他连接并备份，单事务从11表增至12表，新增空guest_sessions及目标索引／触发器。全部11张旧表原Schema对象和逐表行摘要保持不变，保留10条独立Session、13条工作区Session、2名用户及全部其他记录，不移动Pi文件或journal。planSha256=ee4c1fa493d9a8128cd7f94bd2ab9db98a3e85eb5240a9ead22e42a204260bbe；备份目录.data/ai-workspace-v5.sqlite.guest-sessions-upgrade-a2a9789b-4c04-4ced-9f68-f30335a1d184，before.sqlite权限0400、SHA256=ba558266a661fbfe3953469b0d0824fdc032ea0efb7473a70e38b6dd8796b6f1。提交前integrity_check=ok、foreign_key_check=0；升级后独立只读复核status=current、12表、guest_sessions行数0。未启停服务，未创建用户目录或分配历史资源。本次授权仅覆盖该增量目标。
- 用户管理页面：管理员导航“助手”下方新增“访客”，IdentityView只读上下文按canManageUsers挂载。右侧沿用助手主画布布局，列表展示固定admin、启停／在线状态、IP、资源及工具；创建／离线编辑表单支持名称、密码确认、启停、项目／工作区集合、固定工具集合及重置密码，空集合保持空授权。使用共用Settings控件、Button和ErrorToast；已复核官方AI Elements目录中的Panel／Confirmation／Prompt Input，均不承载用户授权管理表单，复用01登记的原生表单例外。资源分配现提示访客会话独立、不共享其他身份历史（替代本条初版的共享历史提示），在线／revision变化或订阅不可用时暂停旧草稿提交。强制下线按明确点击执行并保留未确认操作的控制键；耐久删除现已按USER-022接入，仅canDelete为true时显示删除；待清理项按API事实提供继续操作。
- GET /api/events新增/api/users资源装配，复用管理list用例每次重验Cookie／管理员许可，仅users提交通知触发快照；用户页面首次GET、挂载订阅、卸载注销，不轮询。实际运行node --test tests/users-api.test.cjs tests/users-events-api.test.cjs tests/application-events-api.test.cjs，23项通过，覆盖管理Route创建／更新与ETag、推送提交后配置／在线许可、访客resource_error FORBIDDEN、未认证401及原共享订阅回归。原共享订阅API测试显式固定关闭访客模式并隔离认证bootstrap，不依赖本机运行配置。npm run typecheck及git diff --check通过；未新增组件／渲染测试，未运行浏览器视觉验收、生产构建或迁移，未启停运行服务。整体USER矩阵仍未完成；目录删除的后续定向验收见本节最新记录。

- 登录同源误拒绝修复：认证接口及开启模式业务写入口共用request-origin.server，以格式校验后的Host及Request URL协议构造目标Origin，避免Next监听0.0.0.0时误拒绝实际访问IP／域名；不读取Forwarded或X-Forwarded-Host，不为admin跳过同源校验。实际运行node --test tests/auth-origin-api.test.cjs通过：内存库与受控收尾端口调用真实登录／退出Route，覆盖localhost、局域网IP、域名、IPv6、默认端口、HTTPS Secure Cookie、错误密码、缺失／跨域Origin、不同端口／协议、非法Host及伪造转发头。npm run typecheck及git diff --check通过；未操作用户服务或实际数据库，未验证重写Host的外部代理部署。

- USER-021／026受控bash实现：管理员创建／离线编辑访客的工具候选已包含bash，defaultSelected=false，不自动授权给现有访客。访客每轮固定使用users.allowed_tools；bash获授后注册单一同名受控execute，管理员原生bash及不兼容关系保留。新增确定命令计划、白名单参数、全AST已知路径预检、有界惰性管道与&&；逐路径身份检查、O_NOFOLLOW普通文件流、受控忽略文件、敏感路径／设备／伪文件系统拒绝、递归跳过链接及受保护项；rg逐文件stdin处理，真实文件身份去重。超时／AbortSignal贯通遍历、读取和子进程，等待本次所有子进程close后才结束活动。bootstrap访客读规则叠加现有项目敏感路径策略，用户输出目录普通文件保留可读。每轮结束恢复原生bash定义。无新增表或HTTP执行入口。
- USER-021／026验收：tests/guest-bash-api.test.cjs通过真实工作区消息HTTP接口、独立项目application消息接口及受控Pi模型工具循环，验证管理员创建时选择并保存bash、会话实际声明仅获授工具、跨成员检索、ls／rg／head／tail／cat／wc／sort／uniq／cut组合、引号字面量、隐藏／忽略过滤、glob／多表达式／计数／文件名／最大匹配／重复根去重、普通非零退出与&&跳过、全计划预检、越界／敏感／链接／任意命令／写语法／未知参数拒绝、输出限额及超时、执行中取消与子进程启动后取消且全部close、结果保存在各自Pi树及只写guest_sessions；移除管理员授权后下一轮bash不可调用，原生定义恢复。使用临时库、目录及真实本机rg，无联网或真实模型。Linux／Windows平台和浏览器验收未执行，整模块状态不变。受控bash、会话隔离、用户创建与原工具的六个定向API文件（tests/guest-bash-api.test.cjs、tests/guest-sessions-api.test.cjs、tests/guest-resource-scope-api.test.cjs、tests/users-api.test.cjs、tests/users-password-policy-api.test.cjs、tests/pi-tool-options-api.test.cjs）共20项通过，npm run typecheck及git diff --check通过；未操作用户数据库或服务。
- 此前禁用记录（由上述USER-021受控实现替代）：移除未满足全量预检、逐文件受控访问、有界流和取消要求的访客bash执行器，guestBashAvailable固定false，注册入口返回TOOL_UNAVAILABLE；访客候选不提供该工具，历史已授权bash在运行装配时拒绝执行。管理员原生bash不受此变更影响。保留§5.4.6完整description作为后续实现契约，不宣称已完成受控bash。
- 本轮对照修复USER-026／018：认证服务的changed回调接入users主题；个人目录列表独立枚举普通文件／目录，不调用Git或套用项目敏感文件名过滤；拒绝URI和任意路径组件中的符号链接，复查目录身份。活动登记观察成功与失败两种结束结果，避免finally产生无人处理的拒绝，并在取消前固定等待对象快照。实际运行node --test tests/users-api.test.cjs tests/user-files-api.test.cjs，15项通过；覆盖认证／管理application接口、在线变更通知、退出收尾与个人文件列表／预览／下载的路径拒绝，使用内存库、临时目录和隔离子进程；个人文件列表验证不执行Git、保留普通个人隐藏文件、拒绝链接祖先和URI。npm run typecheck通过，git diff --check通过。未执行全量测试、浏览器／真实模型验收、生产构建或历史库迁移；尚未完成§9整体矩阵。

- 新增domain/user、users目标SQL／Repository、用户专属Schema诊断、scrypt有界任务队列、签名Cookie、应用级单访客nonce／下线协调用例、创建目录与离线更新用例。生产入口先提供GET /auth/session及GET／POST /users、GET／PUT /users/:id；无用户表的旧库仍可使用原业务，新管理入口拒绝隐式升级。应用仅在空库初始化时创建目标users和固定admin；历史库按§9显式升级，不通过启动隐式迁移。
- 关闭模式的旧业务不新增身份、Origin、lease或消息摘要检查；数据库基础Schema比较仅排除users所属对象，用户表单独校验。发布包包含users-schema.sql，发布覆盖保护增加users目录；未运行发布脚本。
- 开启模式的业务Route已接入应用层身份与范围检查，Proxy不维护或共享认证nonce。当前存在登录、强制下线、活动登记、Session用户上下文、双路径工具及用户文件接口的实现；这些入口尚未按§9完整验收。目录删除恢复已补充定向接口验收，资源变更联动及部分页面投影等仍有未完成范围，不能据此标记整体访客功能完成。
- 本轮修复5项审核问题：独立项目删除在原事务清理离线用户授权并递增revision，失败整体回滚、在线访客拒绝；下线先独立启动活动取消，清IP SQL失败不阻止取消且保留门禁／名额；启动register在受理请求前重置且后续请求不重复执行，构建阶段跳过；创建集合仅省略时取[]，显式null拒绝；创建成功先解除门禁再返回实际canEdit许可。
- 实际运行node --test tests/users-api.test.cjs，13项通过。验收边界为用户管理／认证及原项目catalog的application公开接口，使用内存库、临时目录和受控活动端口；覆盖固定管理员保护、创建／离线更新／版本冲突、唯一资源分配、已有目录保留、全局单访客与并发、同clientId恢复、Cookie副本撤销、下线等待及同键重试不影响新登录、长期在线及IP变化、配置选择和关闭模式下无users／不兼容users的原项目CRUD。新增覆盖项目删除关联授权／无关用户保留／失败回滚／在线拒绝、IP SQL失败仍调用取消及同键重试、POST／GET编辑许可一致、显式null与其他非数组输入拒绝、启动重置失败的模式分支，以及隔离子进程实际调用Next register后认证Route返回200／构建跳过／后续请求不重复重置。不据此声称所有USER需求已完成。
- npm run typecheck通过。未运行全量测试、真实模型、浏览器验收、生产构建或发布；运行settings.json、实际users目录及用户服务状态不变。历史库本次显式升级记录见下；后续继续按§8.8补齐集成及对应接口验收，本表整体状态仍待验收。
- 取消可配置访客认证密钥：settings.json只消费布尔has_guest；开启模式的Cookie签名密钥在进程内随机生成，不读取、不校验user_auth_secret。非法has_guest仍阻止启动，缺省或false不生成密钥。
- 启动修复：instrumentation使用显式Node分支包含动态导入，解决Edge编译目标引入better-sqlite3而找不到fs；隔离完整源码副本以临时端口运行next dev --webpack，auth/session和原projects接口均200、关闭模式身份保持可信admin，无模块解析错误。仅启停临时测试进程，未操作用户原服务；13项users-api接口测试及类型检查再次通过。
- 用户明确授权后，执行scripts/upgrade-users-schema.cjs显式增量升级.data/ai-workspace-v5.sqlite：原10表增为11表，仅新增users及固定admin记录；6个Project、10个独立Session、2个Workspace、14个WorkspaceProject、13个WorkspaceSession、4个Agent、83个image_assets及其他既有记录的逐表摘要与原Schema均不变。执行前无其他数据库连接，planSha256=f4ef358d938fb6164e47ad9d4c0c64b92765729bcfc74442d810e38596606aee；备份目录.data/ai-workspace-v5.sqlite.users-upgrade-fd107a0b-7d4c-48f3-b14f-97168e894436，before.sqlite权限0400、SHA256=0603fdf33c1f4ef8d9bf43f33681a19e3e9ab5b2189f6c79af0f023fb4c7ef84。升级后只读复核status=current、基础与用户Schema均匹配、integrity_check=ok、foreign_key_check=0；不分配资源、不改Pi历史、不创建users目录。临时库验证基线／当前图片／前版图片三种Schema可升级并重复执行只读，不兼容users拒绝。此次授权仅覆盖增加users，不代表访客功能已整体验收。
