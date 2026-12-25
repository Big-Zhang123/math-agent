# 进度与续做指南（PROGRESS）

> 最后更新：2026-12-20 ｜ 最初方案：`01-开发方案与可行性评估.md`（仅本地保留、不入库）｜ 交接文档：`HANDOVER.md`
> 当前状态：**源码完成，单文件已构建并可互传；离线可验证的全部通过（自测 244/244、真实 Edge `file://` E2E 83/83）；唯一缺口是没有真实 API Key 时的真实模型调用链未实测。**

---

## 一、交付物（现在就能用）

| 文件 | 说明 |
|---|---|
| `math-agent.html` | **发给同学/双击打开的就是它**（348,715 字节，约 340 kB；无任何 Key、无运行时 CDN） |
| `dist/index.html` | 同一内容的构建产物，由 `npm run build` 生成 |
| `README.md` | 学生/家长使用说明 + 给开发者的目录与命令 |
| `docs/providers-matrix.md` | 2026-12-20 开发机历史探测记录（不在界面显示、不用于限制随缘池或默认厂商） |
| `PROGRESS.md` | 本文件 |

重新生成：`npm run build && npm run pack`（`pack` 会把 `dist/index.html` 复制成根目录 `math-agent.html`）。

---

## 二、已完成

### 1. 产品与技术口径（全部按 v2.3 落地）

- 单 HTML、无后端/无 Worker/无中继/无统计/无公开链接；`file://` 直接打开。
- 输入：拍照（`capture="environment"`）/ 相册选图 / 文件夹（`webkitdirectory` 列表弹层）/ 拖拽 / `Ctrl+V` / 手动输入。`getUserMedia` 自绘相机与 `showDirectoryPicker` 可用时启用，不可用自动回退。
- 闸门优先级：**非数学拒绝 > 看不清重拍 > 放行**；本地清晰度预检只做软提示（重拍 / 仍然使用）；重拍页无“继续解题”，只重拍/换图/手动输入，不进历史。
- 图例净化：图元/文字带 `source: printed | handwritten | uncertain`，只有 `printed` 进 FigureSpec 与纯白矢量重绘；手写进 `ignoredInk[]`，`possiblyCondition` 可“设为条件”；净化视图作为第二张图送模型；确认页主展示重绘图、原图折叠。
- 三系统自动路由：角度 / 线段 / 数理；数理系统**禁止一切画图指令**（校验器 `E_SYSTEM_FORBIDDEN_TOOL` + 禁词表）。
- 不超纲：基准 2020-09 入学，初一上（2026-12-20）；`kb.ts` 六册知识带 `learnedFrom`/`verified`，`allowedKnowledge()` 按日期过滤；提示词、解析/校验、复核、修复回灌多层防线。当前开放 47 条（2026-12-23 起 48 条）。
- MathScript-MD：`#`、`@meta`、`## 思路`、`@ghost`、`## 步骤`、`### S1`、`∵` / `@ref`、`@focus`、`∴`、`@fig`、`@check`、`@qed`；解析器带行号报错；独立校验器（`src/script/verify.ts`）含 `@check` 表达式求值（`+ - * / ^ ( ) abs()`）与“数值结论必须复算”。
- 画板：初始只标直接已知；`∵` 同步高亮条件（题干原话 + 图上）与证据；`∴` 推出后累计新增图上标注。**每个角固定一种颜色**（`scene.ts` 的 `angleColorMap` 按“结论角优先、再原图角”的顺序分配并跨解法保持一致）：同一个角的弧、角名、度数标签（含 `@fig label anchor=arc_XYZ`）与脉冲同色，不同角颜色不同；实线 = 题目已知、虚线 = 本步新推出，琥珀色 = 本步聚焦。图框高 450px（手机 ≤340px），SVG `viewBox` 按点的范围自动收紧（最小 520×480），字体放大（点名 34、数值 28 视图单位），不再“大框里一小团”。播放前先播 `@ghost` 灰色思路层（校验器禁止真实数字/结论）；支持脉冲、聚焦、揭示、拆分等图元操作。角名一律用 `∠BON / ∠CON / ∠MON` 或 α、β（示例与提示词均已改）。
- 播放页参考手绘草稿重做（“一页纸”）：**题目在最上 → 图在中间 → 推导过程在最下**，三块仍在一个 `.solve-sheet.paper` 容器里（`.solve .card` 只有 1 个），但视觉上**去掉卡片框、阴影、标签堆叠、大按钮**，与首页一起收成 780px 纸面宽。顶部只有「系统名 + 文字解法切换（`.sol-btn`：整体法 / 设元法，当前项下划线）」；题干黄底荧光笔高亮当前条件（`.hl-given.on`），用过的留浅黄下划线；图直接画在纸面（无边框/无标题栏），SVG 按点范围自动收紧（最小 520×480），桌面图高 430px、手机 ≤350px，点名 34 / 数值 28 视图单位；`.fig-tools` 只留很小的文字链接「看原图 / 从头再看」。推导步骤**不再是一张张卡片**：每个已显示步骤 = 左侧圆圈编号 `.step-num` + 右侧 `∵`/`∴` 行；空白 `.step-stage.pending` 提前占位（桌面 142px），当前步分片渐显（`.rv` = `stepReveal` 0.18s / 间隔 45ms）；`∵` 的原题条件用黄色高亮 `.cond-ref`，引用前面步骤用浅蓝色 `.step-ref`，被引用的已完成步骤其 `∴` 结论铺浅蓝底并标「本步依据」（`.linked`）；默认隐藏 `@check` 与校验信息（工程模式下才显示「✓ 复算通过」及算式/结果）；`答` 用黄底荧光笔。**翻页改为左右两个圆形按钮 `.pager-btn.prev/.next`（← / →）+ 底部圆点进度 `.pager-dot`（看过 `.solid` 实心，没看过 `.hollow` 空心，当前带浅环，可点击跳步），`.pager` 吸在视口底部；键盘 ← / → 仍可用；自动播放、倍速、滑块、成排按钮全部移除**。`exportLongImage` 仍导出完整终态长图，不受影响。
- 首页极简（最新）：删除 hero 大标题/副标题、状态胶囊、示例区标题与说明段落、底部三条 note，以及顶栏品牌副标题；只保留：入口卡片（每张有标题 + ≤27 字说明：打开相机拍下题目 / 从相册里选一张题图 / 从文件夹里找题目照片 / 直接打字输入题目）、一行 ≤27 字拖拽提示「也可拖入图片，或按 Ctrl+V 粘贴」（手机不显示）、三个示例按钮（看示例题 / 看动态演示 / 看非数学题拦截）、未配置时的短提示「点这里选厂商并填自己的 Key」+「去选厂商」。`.home .capture-card small` 改为电脑/平板/手机都显示说明。首页现在没有任何与点击操作无关的文字。
- 首页早期简化（已被上一条取代）：收成 780px 宽；hero 标题缩小；四个入口并成一排无边框的文字+图标格（手机 2×2）；示例区、提示文字改为细线分隔的轻量文字，不再是独立大卡片；状态胶囊去掉具体日期（只留「已学至 初一上」）。
- **AI 响应解析与空内容诊断（`client.ts`）**：针对“识别失败：厂商返回了空内容”——`chat()` 先 `res.text()` 再 `JSON.parse`（非 JSON 时提示检查 Base URL 并 `console.warn` 响应片段）；HTTP 200 响应体带 `error` 也按厂商报错；兼容 `choices[0].text` / `output_text` / 数组 content / Anthropic thinking 长度；空内容时 `console.warn('[math-agent] 模型返回空内容', {provider, model, url, finishReason, usage, reasoningLen, messageKeys, responseKeys, choiceKeys, snippet})`，并按原因给出不同提示：只有 `reasoning_content`（思考模型/输出 token 用尽）、`finish_reason=length`、`content_filter/refusal`、无 `choices`（接口/模型不支持）、其他附带 finish_reason 与模型名；`console.info('[math-agent] AI 请求', {provider, model, url})` 与 HTTP 失败日志便于排查；`recognize` 的 `maxTokens` 4096→8192 并在 OCR 非 JSON 时打印响应片段；自测新增 `[9]` 8 项（总数 100）。
- **新定义题题首『读懂定义』（图 + 文字 + 新公式）**：`src/definition.ts` 自动识别「给出如下定义 / 定义： / 将…称为（称作、叫做）… / 若…则称…」并提取新公式，生成拆解（half-sum / half-angle / generic 三类）、关键词、最小例子；`src/ui/DefinitionView.tsx` 现画 SVG 图示（半和型画 AB=6、CD=12、MN=9 的线段关系并逐个生长），`SolveView` 进入新定义题先停在 `读懂定义` 页签（初始 `defView=true`，隐藏推导圆点；「读懂定义」可随时切回），`读懂定义` 之外才是 4 个小问页签；`buildProblem` 自动写入 `problem.definition`，旧历史记录用 `detectDefinition` 兜底。提示词新增新定义题必读段（每个小问 S1 先把定义公式翻译成本问的关系、不许写「没有思路」），`verify.ts` 新增 `E_GIVE_UP` 校验放弃性文字；示例 4 个解法 S1 全部先重述定义公式；自测 244、E2E 83（新增读懂定义页首屏、公式/图示/拆解/关键词/最小例子/题干高亮、点「看懂啦」进入第(1)问并可切回）。
- **动态示例「数轴上的半生线段」**：`DEMO_NL_PROBLEM` + `DEMO_NL_MD_1..4`（4 个页签：第(1)问 / 第(2)①问 / 第(2)②问-m=4 / 第(2)②问-m=16），`onDemoMotion` 切换到数轴动态示例；`NumberLine` 单位长度用 axis.unit、高度 420；校验器允许带 t= 的思路卡写关键时刻；自测 234，E2E 81。
- **数轴系统 + 翻页实时动画**：新增 `numberline` 系统与 `## 数轴`（@axis/@time/@param/@point/@seg）解析、`NumberLine.tsx` 实时渲染；路由识别 原点/正方向/单位长度/刻度 等并让新定义数理题默认走数轴；去掉进度条/播放，改为 `@ghost t=`/`@anim t=` 翻页触发的 rAF 实时动画，思路动画使用当前 t 的动点位置；校验器增加数轴与 @anim 校验；自测 `[17]` 13 项（总数 234），E2E 81。
- **数据文件/备份合并保留历史与 Key**：`mergeHistories`（id 去重 + ts 倒序 + ≤50）、`mergeCfgKeepLocal`（keys/baseUrls/models 并集、补当前厂商 Key）；`applyDataPayload` 合并本机历史与配置不再覆盖；打开/重新授权后由自动写入 effect 写回合并结果；自测新增 4 项（总数 234），E2E 81。
- **逐图重绘计划 `layout.figures`**：`relayoutByPlans()` 按每张图的「基线点 + 顶点 + 从右到左射线」重新排布（忽略估读坐标），支持角度/直角/平分线/比例约束、重名点内部 id 去重、hidden 辅助点、多图槽位与图名位置；P1 提示词新增 figures 规范；实测三图照片重绘正确；自测 `[16]` 10 项（总数 234），E2E 81。
- **Ollama 真机联调**：`OLLAMA_ORIGINS=*` 重启后放行 `file://`；Ollama 改走原生 `/api/chat`（`num_ctx=32768`、`think=false`、`images` base64、预载带 `num_ctx`）；本机识图超时 300s；`recommendModels` 排除 coder；`relayoutFigureSpec` 按 `rayOrders` 补全缺失端点/射线；`verify.ts` 宽容裸 id、`let a=1, b=2`、`expect BOC=算式`；`solvePrompt` 多小问必须全部作答；自测 244 通过，E2E 81。
- **依据翻译 + 文字颜色高亮 + 本机数据文件**：`ghostEvidenceChips` 翻译角/线段名并过滤 `label_/pt_`；题干与依据条件高亮改为蓝色字体无背景；`src/persist.ts`（数据文件 `{app,version,savedAt,cfg,history}`、File System Access API + IndexedDB 句柄、自动写入、权限重新授权、导出/导入备份）；设置「本机数据文件」区块；自测 `[15]` 11 项（总数 234），E2E 81。
- **Ollama `file://` 跨域修复**：确认 Ollama 默认拒绝 `Origin: null`；`OLLAMA_ORIGINS=*` 重启后放行。`pullErrorText` 对 Ollama 改用专用 hint；`localHint` 给出 Windows/macOS/Linux 设置步骤与「重新连接本机」；向导/设置提示补充；E2E 新增 1 项（总 81）。
- **动态多图例防重叠**：`src/render/panels.ts` 计算含运动轨迹（72 采样，覆盖平角等极端位置）的图例占地，冲突时横向拉开（空隙 ≥36px）；`Figure.tsx` 对图例内所有静态元素、思路动画、动态层、图名统一平移并自动取景；非动态/单图例不动；自测 `[14]` 10 项（总数 234），E2E 81。
- **图纸证据亮/暗两态 + 思路动画证据联动 + 图元公式**：`src/render/evidence.ts`；`Figure.tsx` 所有角/线段/射线/点/记号两态（关联蓝色高亮或固定角色光晕加粗，其余变暗）；`@ghost` 支持 `fig=`/`cond=` 并在播放思路卡时联动图纸与题干+「依据」标签；`enrichFigureLayout()` 从题干/条件文字补图例构型、`figureFormulaLines()` 列出图元公式（工程模式）；`solvePrompt` 与验证器同步更新；自测 `[13]` 18 项（总数 234），E2E 81。
- **图例重绘 / 图例构型判定分类讨论**：`FigureSpec.layout`（`FigureLayout`）由 P1 识图提示词输出；`src/render/layout.ts` `relayoutFigureSpec()` 按图例构型（rayOrders 逆时针顺序、angles/rightAngles、bisectors、angleRatios、pointOrders、midpoints、lengths、lengthRatios）用 Kaczmarz 迭代投影重算精确坐标，在 `buildProblem()` 中自动执行（不直接粘贴照片估读坐标）；`figureLayoutNotes()` 生成【图例构型】注入 `solveProblem` 的用户消息；`solvePrompt` 新增分类讨论以图例构型为准的硬性要求；`docs/figure-layout.md`；自测 `[12]` 12 项（总数 234）。
- **本机 Ollama 选项**：`src/platform.ts` `isDesktopOS()` 仅在 Windows/Linux/macOS 显示 `ollama` 厂商（`contracts.ts` 的 `ProviderDef` 新增 `desktopOnly/noKey/autoPreload/keepAlive`）；向导与设置选中 Ollama 自动填 `ollama` 占位 Key 与 `http://127.0.0.1:11434/v1` 并自动连接拉取模型；`client.ts` `preloadModel()` 调 `POST /api/generate {model, keep_alive:"10m"}` 预载 GPU，`recognize/solveProblem/probeText` 调用前自动预载；`ollama` 不在随缘池、不带 Authorization 时省略该头、保留 temperature；连不上本机给专用提示（启动 Ollama / `ollama pull` / `OLLAMA_ORIGINS=*`）；`modelFit.ts` 补充 gemma3/4、llama4、llama3.2-vision、llava、moondream 等本地视觉模型；自测 `[11]` 15 项（总数 234），E2E 81。
- **思考模型讲解输出额度**：`ProviderDef.solveMaxTokens`（缺省 8192）写入 `providers.json`：DeepSeek=65536（`max_tokens` 同含思维链，官方思考默认 64K）、MiMo=32768、OpenAI=16384；`solveProblem` 首轮与修复回灌使用 `maxTokens: solveMaxTokens`，避免 MiMo 思考模型 `max_completion_tokens=8192` 被思考过程耗光（`finish_reason=length`、无最终回答）；自测 `[10]` 新增 1 项（总数 234）。
- **讲解失败“不是合法 JSON”误报修复**：`chat()` 的 `res.text()` 读取异常（超时/用户取消/连接中断）不再被 `catch { /* ignore */ }` 吞掉后误报 PARSE，分别返回 TIMEOUT/ABORT/网络中断提示；非 JSON 响应体的错误 hint 与控制台日志带 HTTP 状态、Content-Type、字节数、开头 160 字片段；新增 `parseSseBody` 兼容无视 `stream:false` 返回 SSE 的厂商/网关；`solveProblem` 首轮与修复超时 180000→300000；讲解返回非约定 JSON 时带字数与开头片段；自测 `[9]` 新增 5 项（总数 125）。
- **多图（图1 / 图2）区分**：`sceneFromSpec` 对印刷点/图元/记号做并查集连通块划分；射线与直线改为按「所在连通块包围盒 + 96 像素外扩」裁剪（`clipRayToRect/clipLineToRect`），不再统一裁到整张画布——图1的射线 OC 不会一路画进图2；原 `图1/图2` 文本从 `scene.texts` 提取并去重，`scene.panels` 记录各图区域与图名，`Figure.tsx` 用 `.fig-panel-caption` 统一画在各图下方；P1 识图提示词新增多图规则（各图独立、不要把图1的点连到图2、图名写进 texts）。
- **思考档位（low / default）**：`ProviderDef.thinking`（`low/default/rules`）写入 `providers.json`；`chat({thinking})` 通过 `thinkingFields()` 合并字段。`low`（讲解/修复回灌）= 按厂商文档开最低档思考；`default`（识图/探测）= **尽量不思考**：能关的显式关闭（Seed/DeepSeek/MiMo/混元 `thinking:{type:"disabled"}`、GLM 一般模型 disabled、千问 `enable_thinking:false`、Kimi K2.6 disabled、MiniMax M3 disabled），无法关闭的始终思考模型取最低档或 `{}`（GLM-5.3/5.4、Kimi K3/K2.7、MiniMax M4/M3.1-Flash、Grok 4.5+、OpenAI 推理模型、Gemini minimal）；预设厂商不再发送 `temperature`；`maxTokensField` 让 MiMo/MiniMax/OpenAI 使用 `max_completion_tokens`；`modelFit.ts` 把 MiMo V2.6、Kimi K3、Qwen3.5+/4、Seed 2.x、MiniMax M4、DeepSeek V4 等全模态思考模型归为「识图 + 推理」；规则覆盖 Kimi、xAI、OpenAI、Anthropic、GLM 各代模型；请求日志新增 `thinking` 与 `thinkFields`；完整参数表与来源见 `docs/thinking-config.md`；自测 `[10]` 17 项（总数 117）。
- **界面大小调整**：`AppConfig.uiScale`（默认 1，范围 0.85–1.25，持久化在 `mathagent.cfg.v1`）。设置最上方新增「界面大小」四档（小 90% / 标准 100% / 大 110% / 特大 120%，`button[data-ui-scale]`，`.seg-ui` 窄屏自动换行）；`App` 用 `useEffect` 写 `document.documentElement.style.zoom` 与 `data-ui-scale`，整页（题目、图、推导、按钮、设置）一起缩放并立即生效；显示当前百分比。E2E 验证 120%→`zoom=1.2` 且无横向溢出、90%→`zoom=0.9`、恢复 100%→`zoom=1`，配置同步写入。
- **三大类设备适配（手机 / 平板 / 电脑）**：`src/ui/App.tsx` 新增 `detectDevice/useDeviceKind`（`pointer: coarse` 或 `hover: none` 时短边 <600 → phone，否则 tablet；非触屏宽 ≤600 phone、≤1024 tablet、其余 desktop；监听 resize / orientationchange / media change，实时写 `html[data-device]` 与 `body[data-device]`）。`SolveView` 新增 `device`、纸面左右滑动翻页（单指、起点离屏幕边缘 >28px、|dx|>56 且 |dx|>1.5|dy|、忽略 input/button/a/.pager/.motion-bar 上的触摸）、提示文案按设备变化、平板两侧悬浮箭头 `.side-arrows`。`styles.css` 文末新增三端样式：手机（安全区、顶栏 52px、首页 3 入口 2 列大卡片、底部 52px 箭头+18px 圆点、全屏设置/历史、KeySheet 底部弹出、输入框 16px 防 iOS 缩放、≥44px 触控目标）；平板（首页 4 入口大卡片、题干 20px/推导 18px、图高 `min(460px,56vh)`、两侧 58px 悬浮箭头+底部只留圆点、`.solve` 左右留 62px 给箭头、540px 侧边设置抽屉、KeySheet 640px、3 列厂商卡片）；电脑（沿用 780px 纸面、底部按钮+键盘 ←/→、拖拽/Ctrl+V 提示）；保留旧 `@media` 规则但主样式由 `data-device` 驱动，手机横屏也能命中手机布局。
- **工程数据/工程反馈默认全部隐藏，收进设置开关**：`AppConfig.engineering`（默认 `false`）持久化在 `mathagent.cfg.v1`。默认解题页**不渲染** `.check-line`（复算通过）、`.eng-block`（Markdown 原文）、`.sys-notes`（知识点/已学范围）、`.paper-note`（校验状态）——只剩题目、图、推导、翻页、导出/换题。设置里新增「工程数据（默认隐藏）」勾选框（`input[data-eng]`）：打开后每题显示 `.sys-notes`（今天、学段、已学范围条数、knowledge id + 名称）、每步显示 `@check` 算式 / `lhs=… rhs=…` 结果、`Markdown 原文 · Sx`（`.eng-pre`，来自 `Step.raw`）以及底部 `paper-note`（工程模式 · 日期 · 已学条数 · 校验通过/未通过 · @check 数与提示数）；关闭后立刻恢复干净。`src/script/md.ts` 解析时把每步原文（从 `### S#` 到下一步/下一个 `##` 之前）写入 `Step.raw`。
- **渲染引擎精度**（`src/render/geometry.ts` + `scene.ts` + `store.ts`）：新增角平分线方向（两边单位方向之和）、角平分线上取点、中点、两直线交点（解线性方程）、射线/直线到画布盒的解析裁剪（slab/Liang-Barsky）；`sceneFromSpec` 的射线/直线端点改由解析裁剪得到。内置示例 `DEMO_OCR` 按 1000×760 画布重新精确标定：O=(300,600)、A=(880,600)、B=(300,100)、OC 沿 52°、OM 沿 26°、ON 沿 71°，因此屏幕上 ∠AOB=90°、∠MOC=½∠AOC、∠CON=∠NOB=½∠BOC 严格成立（自测误差 <1e-3°；坐标用三角式直接写入 `store.ts`，不再手写四舍五入小数）。
- **动态几何与动画（`## 运动`）**：MathScript-MD 新增 `## 运动` 块（`@time 0..12 step=0.05 unit=s`、`@param v=6`、`@move point C x="300 + 420*cos(v*t)" y="600 - 420*sin(v*t)"`、`@move segment OC from="O" to="C"`、`@move angle AOC at="O" from="A" to="C"`）；坐标与画布 viewBox 一致（x∈[0,1000]，y∈[0,760]）。`src/render/motion.ts` 实现完整公式求值（变量 t / @param / pi / e；`+ - * / ^ ( )` 与 `sin cos tan`（角度制）、`asin acos atan sqrt abs min max pow floor ceil round log ln exp`）；`evalMotion` 给出任意 t 下每个动点坐标、线段端点、角的度数（0°~180° 均可，含 0° 重合情形）与弧；`motionTrail` 采样 24 段用于画板自动取景不跑出画；`validateMotion` 在 `verifyScript` 里检查公式可求值/无未知变量/不跑出画布太远/线段与角引用的点存在，错误码 `E_MOTION_BAD`；数理系统写 `## 运动` 报 `E_SYSTEM_FORBIDDEN_TOOL`；parser 对 `@time/@param/@move` 语法、缺 `@time`、缺字段、无任何 `@move` 报 `E_SYNTAX`。`Figure.tsx` 新增 `motion/motionT`：叠加蓝色动态线段、蓝色动点、橙红动态角弧与实时度数标签（`∠AOC = 48.0°`），静态点被同名动点覆盖时隐藏原静态点/标签；viewBox 同时包含运动轨迹。`SolveView` 只有存在 `## 运动` 才显示紧凑时间条（`▶ 动态演示` / `⏸ 暂停` + 时间滑块 + `t = 8.00 s`），播放用 `requestAnimationFrame` 按公式连续推进并循环（全段约 `span×600ms`，限制 3–12s），拖滑块立即求值；切换解法重置到 `t=min`；导出长图按当前 t 渲染。`prompts.ts` 明确要求动态题写 `## 运动` 公式（含语法示例）且几何坐标按真实比例算准。首页新增「看动态演示」（`DEMO_MOTION_OCR/MD/PROBLEM`：OC 从 OA 以 6°/s 旋转，`x=300+420cos(6t), y=600−420sin(6t)`），不耗 AI 额度。
- 多解法页签：切换、`易懂 ★`、多情况（动角/动点）分类；校验失败的解法不展示；修复回灌 ≤2 轮后仍失败则不展示。
- 导出长图：纯 Canvas 2D + 冻结终态 SVG（无第三方截图库）→ PNG 下载，文件名 `数学解题-YYYY-MM-DD-解法名.png`，含题目、图、全部步骤（∵/∴ 徽章）、答案、页脚；**默认导出同样不含工程数据**（不画「图上新增 arc/label」、不画复算通过、不写日期/已学范围/知识点；只在设置里打开「工程数据」后才附带 `@check` 与工程标记）；另有 `@media print` 简化打印样式（隐藏翻页条、页脚操作等）。
- 历史：本机最近 50 条 + 抽屉列表 + 点击恢复 + 清空；**无错题本**。
- 设置：运行模式（随缘 / 自选）、各厂商 Key / Base URL / 模型（识图、推理分开）、仅本次会话保存（sessionStorage）、入学年份与开发者模拟日期、本机用量与粗估费用、清除全部本机数据、重新看向导。
- 随缘模式：`freeQuota.pool` 洗牌 → 有 Key 才 probe（1.5 s）→ 失败换下一家并缓存 24 h → `lastGoodProvider` 优先 → 有 Key 的都失败而池里仍有没 Key 的厂商时只弹一次 `KeySheet`（三步领 Key + 测试后自动续跑刚才那张图）；**任何情况下无 Key 不发请求**。
- **厂商选择只写厂商名称（不再显示任何本机环境实测数据）**：首次向导的厂商卡片只显示 `displayName`，去掉了「可直连 / 直连受限 / 有免费额度 / 支持识图」标签和 `hint` 小字；`providers.json` 删除了 `browserCorsFile/browserCorsHttps/freeTierHint/hint/vision` 字段，`ProviderDef` 同步精简；`freeQuota.pool` 恢复为 `["seed","glm","qwen","gemini"]`，`DEFAULT_CFG.providerId` 恢复为 `seed`（不再按某台机器的探测结果限制或排序）。`docs/providers-matrix.md` 仅作为历史记录保留。
- **拉取模型后的诊断与分类**（首次向导、随缘 `KeySheet`、设置三处共用 `PullState` + `ModelPullReport`，分类在 `src/ai/modelFit.ts`）：
  - 成功且有模型：按模型名分三组展示——「识图 + 推理 · 支持本 Agent 全流程」（视觉/多模态，可点「设为识图 / 设为推理」）、「仅文字推理 · 部分支持」（只能当推理模型，不能识图）、「不支持当前 Agent」（向量/语音/画图/视频/审核等）；自动用 `recommendModels` 预选识图与推理模型；没有视觉模型时明确提示拍照识别会失败。`KeySheet` 拉取成功后自动收起领 Key 引导，让报告露出来。
  - 成功但列表为空：提示厂商不提供 `/models` 或 Key 无列出权限，请手填模型名。
  - 失败：`pullErrorText` 按错误类型说明这一次遇到的问题（跨域/网络/Base URL、401/403 Key、404 路径、429 限速、超时）并给排查办法，强调不代表别家或别的网络也不行；仍可手填模型名。`client.ts` 的 CORS 提示也改为中性表述，不再写“当前是文件打开方式被拒绝”等环境断语。
  - 分类是模型名启发式（`classifyModel`），最终以厂商文档和「测试连接」为准。

---

## 三、验证记录（2026-12-20，本机）

### 1. 类型检查、构建、打包

- `npm run typecheck`：通过（`tsc --noEmit`，无输出）。
- `npm run build`：成功，`dist/index.html` **250.79 kB / gzip 84.37 kB**。
- `npm run pack`：生成 `math-agent.html`（348,715 字节）。
- 产物中不含形如 `sk-…` / `AIza…` 的 Key（正则扫描 0 命中）。

### 2. 本地自测 `npm test`（= `esbuild scripts/selftest.ts` + `node .tmp/selftest.mjs`）

```text
gate-set: 65/65 一致；数学误杀 0；非数学误放行 0
结果：244 通过，0 失败
```

覆盖：学制/日期/知识开放、MathScript-MD 解析、**每步 Markdown 原文保留（`Step.raw` 从 `### S#` 开始、不串步、含 `@check`/`@fig`）**、校验器全部错误码与负例、`@check` 求值、数值结论强制复算、闸门 65 条测试集（数学 25 / 非数学 30 / 边界 10；误放行 0、误杀 0）、OCR→Problem 构建、**拉取模型后的分类 `[7]`（识图+推理 / 仅文字推理 / 不支持 的计数、自动推荐、边界命名、空列表）**、**`[8]` 渲染几何精度 + 动态公式**（示例图 OM/ON 严格平分误差 <1e-3°；角平分线方向=单位方向之和；3-4-5 仍 45°；中点/交点解析精确；射线裁剪到 x=990；`cos/sin` 角度制、优先级、幂右结合、未知变量报错；动态示例解析/校验；`t=8` 时 C=(581.03,287.88)、线段端点同步、∠AOC=48.0°；`t=5/12` 得 30°/72°；轨迹 25 点；未知变量 `E_MOTION_BAD`；数理 `## 运动` → `E_SYSTEM_FORBIDDEN_TOOL`；缺 `@time` 报错）、**`[9]` AI 响应解析与空内容诊断（mock fetch 8 项：正常 content；空 content 提示含 finish_reason 与模型名；只有 reasoning_content+length → 思考模型/输出用完；content_filter → 安全审核；HTTP 200 响应体带 error → 厂商报错；`choices[0].text` 旧格式；无 choices → 核对模型/Base URL；非 JSON → 检查 Base URL）**、**`[10]` 思考档位（mock fetch 12 项：各厂商 low/default、Kimi/OpenAI/xAI/Anthropic 模型特例、不传 temperature、自定义厂商不注入）**。

### 3. 真实浏览器端到端 `npm run e2e`（`scripts/e2e-edge.mjs`）

自动启动 headless Edge、临时 profile、自已起停、连 CDP，打开 `file:///…/dist/index.html`：

```text
SUMMARY {"pass":47,"fail":0}
```

69 项覆盖：应用加载 → 首次向导（**厂商卡片只写名称、不出现实测/直连/跨域等环境结论**）→「免费额度厂商」零填写进首页 → 本机配置无 Key → 刷新持久化 → **三大类设备适配（手机 390×844：phone、3 入口 2 列大卡片、底部 52px 大箭头、无两侧箭头、滑动提示、TouchEvent 左滑 S1→S2 / 右滑 S2→S1、设置满宽 390 且输入框 16px；平板 820×1180：tablet、4 入口 4 列、两侧 58px 悬浮箭头可见且底部按钮隐藏、5 圆点、两侧箭头 S1→S2→S1、设置抽屉 540px；电脑 1280×900：desktop、4 入口 4 列、无悬浮箭头、保留 Ctrl+V 提示）** → **动态演示（看动态演示 → 时间条出现 → t=0 时动点 C、线段 OC、∠AOC=0.0°；滑块设 t=8 得 C(581.03,287.88)、∠AOC=48.0°、线段端点同步；点「动态演示」t 连续递增、暂停后停住；换一道题回首页）** → 示例 `@ghost` 思路动画（无真实数字）→ 步骤（∵/∴；**默认界面不出现复算/校验/知识点/已学范围/Markdown 原文等任何工程数据与反馈**）→ **题目/图/推导同一张连续页且从上到下（`.solve .card` 只有 1 个）** → **无 `.cond-mini`、题干里本步条件直接高亮、`∵` 条件显示原话而非 C1/C2** → **5 个步骤位置提前占好（4 个空白占位 ≥ 130px）** → **本步分片渐显（`.rv` = `stepReveal` 0.18s）** → **∵ 原题条件黄底高亮** → **底部圆点：第 1 步 1 实心 4 空心** → **键盘 → 下一步 / ← 上一步（S2↔S1，圆点 2 实 3 空 ↔ 1 实 4 空）** → 上一按钮回退思路动画 → **再前进时旧步骤保留、新步骤在原占位渐显（不吞步骤）** → **点最后一个圆点直达末步：5 步全保留（无占位）、黄色高亮「答」、圆点全实心** → **∵ 引用第 1、4 步高亮且对应已完成步骤标「本步依据」并铺浅蓝底，引用区不出现 C 编号** → 画板累计 `@fig`（新增弧 + 45°）→ **∠MON 的弧、角名、45° 与脉冲同为绿色，其他角颜色互不相同；虚线 = 新推出；viewBox 收紧、图框 430px** → **左右两个翻页按钮（aria-label 上一步/下一步，末步右按钮禁用）+ 5 个圆点** → 切换解法二（`.sol-btn` 设元法）→ **解法二思路标签与思路行用 ∠AOC / ∠BOC / ∠MOC / ∠CON，不出现“一块/一半/整体”** → **解法二 ∠MOC、∠CON 各有颜色且弧与度数同色，45° 仍为绿色** → 导出长图 PNG（解法二·设元法）→ 设置面板（界面大小 / 运行模式 / 厂商 / 工程数据 / 日期 / 用量）→ **界面大小 120%：zoom=1.2、uiScale=1.2、无横向溢出；90%：zoom=0.9；恢复 100%：zoom=1** → 模拟日期 2026-12-23 使已学知识 47→48 并持久化 → **打开「工程数据」：当前解题页每步出现 `.eng-pre` Markdown 原文（含 `### S1`、`@check`）、`@check` 明细（复算通过 + `lhs=`）、底部工程模式/校验通过/已学范围、知识点 id；关闭后全部消失、配置持久化** → 关闭 → 非数学题拒绝页 → 历史种子注入 → 列表显示 → 点击恢复并重新通过本地校验（默认仍不显示工程数据）→ 清空历史空态 → 上传图片预览（本地清晰度提示）→ 点“开始识别与判断”在随缘池无 Key 时弹 `KeySheet`（随缘到池里任一厂商、三步引导、测试并继续）→ **零外部网络请求** → **填入假 Key + 页面内假 fetch：拉取模型成功 → 三类分组（识图+推理 / 仅文字推理 / 不支持）+ 自动预选识图与推理模型；拉取失败 → 说明跨域/网络/Base URL 排查且写明“不代表别家”** → **全程未访问真实厂商** → 全程 0 异常/控制台错误。

补充实测（一次性 CDP 脚本，结果已并入上文/下表）：

- 移动端视口 390×844 @2x（`Emulation.setDeviceMetricsOverride`）：首次向导、首页、播放器、设置面板均无横向溢出（`scrollWidth === innerWidth === 390`）；修复后可见按钮最小触控高度 ≥ 44 px（之前 `.text-btn` 倍速 26×24 偏小，已加 `min-width/height`）。
- 导出长图目视检查：终态图、步骤、`∵/∴` 徽章、“复算通过”、答、页脚均正常（此前修过徽章文字被覆盖不可见的问题）。

---

## 四、未验证 / 已知限制（续做时优先看这里）

| 项 | 状态 | 说明 / 怎么补 |
|---|---|---|
| 真实模型调用（识别 → 核对 → 解题 → 复核 → 修复循环） | **未实测** | 没有真实 API Key。拿到任意一家自己的 Key 后，先点「拉取模型列表」看分类、再点「测试连接」当场验证；识图模型需选支持图片输入的模型（如 `glm-4v-*` / `qwen-vl-*` 等，具体以你拉取到的列表、厂商文档和控制台为准）。 |
| 模型分类规则（`modelFit.ts`） | 按名称启发式 | 页面已写明“按模型名判断，最终以厂商文档和「测试连接」为准”；新模型命名可能被分错类，拿到真实列表后如有误分，在 `src/ai/modelFit.ts` 补充规则与 `selftest` 第 [7] 节样例。 |
| 重拍页（`retake`） | **未在浏览器实测** | 只有真实模型返回 `gate().verdict === 'retake'` 才可达；`selftest` 已覆盖闸门逻辑。拿到 Key 后用一张故意拍糊的数学题照片验证：重拍页无“继续解题”、不进历史、重拍只重跑 P1。 |
| `KeySheet` 保存 Key → 测试 → 自动续跑 | 只测到弹出、零请求、假 fetch 拉取成功/失败 | 有真实 Key 后验证：粘贴 Key → 拉取模型（看报告）→ 测试并继续是否自动重跑刚才的图。 |
| 真实模型的净化视图 / 手写“设为条件” | 未实测 | 需要模型输出 `source: handwritten` 且 `possiblyCondition` 的图。 |
| 各厂商/各模型实际连通性与识图能力 | 因人、因时、因网络而异 | 界面不再显示开发机的实测结论，也不按它限制随缘池；由用户填 Key 后当场拉取模型与「测试连接」验证。`docs/providers-matrix.md` 只是 2026-12-20 的历史记录。 |
| 厂商接口变化 | 时效性 | `providers.json` 的 Base URL 均为 2026-12-20 参考值；接口路径或模型命名变化时以厂商控制台为准，必要时更新 `providers.json` 与 `modelFit.ts`。 |
| 文件夹选择弹层（`webkitdirectory`） | 未真机点选 | 逻辑与 DOM 已在代码中，但自动化未驱动系统文件选择框；普通文件 input 上传已实测。拖拽 / 粘贴同理为代码路径，未单独自动化。 |
| 手机真机 | 未测 | 仅用 CDP 模拟 390×844 视口与触控；iOS Safari / Android 浏览器的 `file://` 行为可能不同，建议手机用系统浏览器“打开文件”或本地预览。 |
| 许可 | — | 依赖均为构建期（Preact/Vite/vite-plugin-singlefile/TypeScript/esbuild，MIT/Apache-2.0），无运行时第三方资源。 |

> 说明：Windows 下 `npm test` / `npm run e2e` 会在 `.tmp/` 生成中间文件（`selftest.mjs`、`e2e-seed.mjs`、`seed-history.json`、`e2e-dl/`）；可随时删除，下次运行会重建。E2E 会自行结束它启动的 Edge 并清理临时 profile。

---

## 五、文件地图（按用途找入口）

- **界面与流程**：`src/ui/App.tsx`（`App()` 状态机；`SolveView` 播放器；`Onboard`、`KeySheet`、`Settings`、`HistoryDrawer`、文件夹弹层等）
- **画板与图元**：`src/render/scene.ts`（FigureSpec→场景）、`src/ui/Figure.tsx`（SVG、给定/推导/`@ghost` 三层）
- **长图导出**：`src/ui/exportLongImage.ts`（`freezeSvg` + Canvas 2D 两遍布局）
- **数学排版**：`src/ui/mathText.tsx`（`MathText` 轻量 `$…$`）
- **脚本语言与校验**：`src/script/md.ts`、`src/script/verify.ts`
- **AI 层**：`src/ai/client.ts`（附带 `classifyError` 错误归因）、`src/ai/freePool.ts`、`src/ai/modelFit.ts`（拉取模型后的分类与推荐）、`src/ai/prompts.ts`、`src/ai/pipeline.ts`（闸门/路由/识别/解题/修复）
- **几何/动态**：`src/render/geometry.ts`（角平分线/中点/交点/裁剪）、`src/render/motion.ts`（`## 运动` 公式引擎与校验）、`src/ui/Figure.tsx`（画板 + 动态层）
- **图片输入**：`src/input/image.ts`（压缩、清晰度预检、图例净化）
- **数据**：`src/data/kb.ts`、`src/data/providers.json`、`src/data/gate-rules.json`、`src/data/gate-set.json`
- **时间/学制**：`src/time.ts`；**存储**：`src/store.ts`（含内置示例 `DEMO_OCR/DEMO_MD/DEMO_MD_2`）
- **契约**：`src/contracts.ts`；**样式**：`src/styles.css`（tokens 在顶部，响应式在底部）
- **脚本**：`scripts/selftest.ts`、`scripts/e2e-edge.mjs`、`scripts/e2e-seed.ts`、`scripts/pack.mjs`

---

## 六、怎么续做（建议顺序）

1. `npm install`（若未装依赖）→ `npm run typecheck && npm test && npm run build && npm run pack`，确认基线全绿。
2. 拿到一个真实 Key（任意一家；先拉取模型列表看三组分类并预选）→ 打开 `math-agent.html` → 设置里填 Key → 测试连接并进入 → 用一张清晰数学题照片走完整流程，重点看：
   - 模型返回的 OCR JSON 是否与 `contracts.ts` 的 `OcrPayload` 一致（`legibility`、`figureLegibility`、`missingParts`、`elements[].source`、`possiblyCondition`、`figureSpec`、`mathText`）；
   - 生成的 MathScript-MD 是否通过 `verifyScript`；修复回灌是否在 2 轮内收敛；
   - 角度/线段画板高亮与 `@fig` 累计是否正确；数理系统是否没有任何画图指令；
   - 多选题/多情况是否按情况分别列出；动角/动点是否给多解分类。
3. 用模糊照片、纯手写题、含手写草稿的印刷题、语文/英语题、贴近当前日期的“超纲”题（例如要求用余补角，日期在 2026-12-20）各测一遍。
4. 若某厂商接口或模型命名变化：改 `src/data/providers.json` 的 Base URL / 协议等（不要在界面或数据里写“某台机器实测可/不可直连”的结论）、按需更新 `src/ai/modelFit.ts`，然后 `npm test && npm run build && npm run pack && npm run e2e`。
5. 改动提示词或契约后，同步补 `scripts/selftest.ts`（负例）与 `src/data/gate-set.json`（若涉及闸门）。

## 七、明确不做（勿再引入）

- 任何中继/Worker/云函数/后端/公开链接/托管/共享 Key/RPA；任何“免 Key”调用。
- 错题本、账号系统、统计埋点、第三方 CDN 或运行时外部资源。
- 超出当前已学范围的知识点（包括未到 `learnedFrom` 日期的已校对条目）。
