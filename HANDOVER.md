# 数学解题 Agent · 交接文档（HANDOVER）

> 交接日期：2026-12-20 ｜ 最初方案：`01-开发方案与可行性评估.md`（v2.3，仅本地保留、不入库）
> 一句话：**源码已完成，单文件 HTML 已构建并通过全部离线验证（自测 244/244、真实 Edge `file://` E2E 83/83）；唯一没实测的是“拿真实 API Key 调真实大模型”的完整链路。**

---

## 1. 三十秒接手

| 你要做的事 | 怎么做 |
|---|---|
| 直接体验成品 | 双击 `math-agent.html`（用 Edge / Chrome）→ 首次向导点「免费额度厂商」零填写进首页 → 点「看示例题」（静态题）或「看动态演示」（动角题，可拖 t / 播放动画），都不耗任何 AI 额度 |
| 改代码后重新出包 | `npm install` → `npm run typecheck` → `npm test` → `npm run build` → `npm run pack` → `npm run e2e` |
| 交到同学手里 | 只发根目录的 **`math-agent.html`**（约 340 kB，单文件、无 Key、无运行时 CDN） |
| 接真实模型 | 打开 `math-agent.html` → 设置（或首次向导）→ 选厂商 → 粘贴**你自己的** Key → 点「拉取模型列表」看三组模型分类并自动预选 → 「测试连接」→ 开始用 |
| 看工程细节 | 设置 → 「工程数据（默认隐藏）」打开，解题页才显示每步 Markdown 原文、`@check` 结果、知识点与日期；默认界面完全干净 |

**关键数字（2026-12-20 最后一次构建）**

- `math-agent.html`：348,715 字节；`dist/index.html`：348.72 kB（gzip 118.80 kB），两者哈希一致。
- `npm run typecheck`：通过。
- `npm test`：**244 通过，0 失败**；闸门测试集 65/65 一致，数学误杀 0，非数学误放行 0；含几何精度与动态公式动画 25 项。
- `npm run e2e`（真实 Edge headless + CDP，`file://`）：**83 通过，0 失败**，全程 0 未捕获异常 / 控制台错误。
- 产物正则扫描 `sk-…` / `AIza…`：0 命中；仓库与 HTML 中没有任何 API Key。

---

## 2. 交付物与目录

```text
数学解题Agent/
├─ math-agent.html                  # ★ 交付成品：发给同学/双击打开的单文件 HTML（由 npm run pack 生成）
├─ dist/index.html                  # vite 构建产物（与 math-agent.html 内容一致）
├─ 01-开发方案与可行性评估.md        # 最初立项方案（仅本地保留、不入库，已列入 .gitignore）
├─ HANDOVER.md                      # 本文件
├─ README.md                        # 面向学生/家长的使用说明 + 开发者命令/目录
├─ PROGRESS.md                      # 更细的进度/验证记录/已知限制/续做顺序（与本文件互补）
├─ docs/providers-matrix.md         # 2026-12-20 开发机历史探测记录（界面不显示、不用于限制厂商）
├─ docs/thinking-config.md          # 思考档位（low/default）各厂商参数表、模型特例、文档来源
├─ package.json / package-lock.json # 脚本：dev / build / preview / typecheck / test / pack / e2e
├─ index.html / vite.config.ts / tsconfig.json
├─ scripts/
│  ├─ selftest.ts                   # Node 本地自测（126 项；esbuild 打包后跑）
│  ├─ e2e-edge.mjs                  # 真实 Edge headless + CDP 端到端冒烟（69 项，自行启动/关闭浏览器）
│  ├─ e2e-seed.ts                   # E2E 用的历史记录种子生成
│  └─ pack.mjs                      # dist/index.html → math-agent.html
└─ src/
   ├─ main.tsx / styles.css         # 入口、设计系统与全部页面样式
   ├─ contracts.ts                  # 全部契约：OCR / Problem / 图元 / 脚本 AST / 厂商 / 配置
   ├─ time.ts                       # 学制、日期、已学知识过滤（allowedKnowledge 等）
   ├─ store.ts                      # localStorage 持久化 + 内置示例脚本 DEMO_MD / DEMO_MD_2
   ├─ ai/
   │  ├─ client.ts                  # fetch 直连：OpenAI 兼容 + Anthropic Messages、错误归因、listModels、probeText
   │  ├─ freePool.ts                # 随缘选厂：洗牌 → 有 Key 才 probe → 失败换家 → 24h 缓存 → lastGoodProvider
   │  ├─ modelFit.ts                # 拉取模型后的分类（识图+推理 / 仅文字推理 / 不支持）与推荐
   │  ├─ prompts.ts                 # 识别 / 规划 / 讲解 / 复核 / 修复 提示词（解题提示词含命名与配色要求）
   │  └─ pipeline.ts                # gate 准入闸门、路由、识别、解题、修复循环
   ├─ script/
   │  ├─ md.ts                      # MathScript-MD 解析器（带行号错误；每步原文写入 Step.raw）
   │  └─ verify.ts                  # 独立校验器 + @check 表达式求值 + 数值结论强制复算
   ├─ input/image.ts                # 读图、等比压缩、本地清晰度预检、净化视图
   ├─ render/
   │  ├─ scene.ts                   # FigureSpec→场景（解析裁剪射线/直线）；每角固定颜色 angleColorMap
   │  ├─ geometry.ts                # 角平分线方向、角平分线上取点、中点、两直线交点、射线/直线画布裁剪
   │  └─ motion.ts                  # ## 运动 公式引擎：evalFormula/evalMotion/motionTrail/validateMotion
   ├─ data/
   │  ├─ kb.ts                      # 知识库（learnedFrom / verified / 定义 / 前备）
   │  ├─ providers.json             # 厂商名称/协议/Base URL/免费额度池（不含任何实测或直连标记）
   │  ├─ gate-rules.json            # 本地闸门规则
   │  └─ gate-set.json              # 65 条闸门测试集（数学 25 / 非数学 30 / 边界 10）
   └─ ui/
      ├─ App.tsx                    # 全部界面与流程（首页/预览/重拍/拒绝/确认/播放/向导/KeySheet/设置/历史/文件夹）
      ├─ Figure.tsx                 # 画板 SVG（给定/推导/@ghost 层、按内容收紧 viewBox、按角着色）
      ├─ mathText.tsx               # 轻量 $…$ 排版（\frac、上下标、常用符号；无 KaTeX）
      └─ exportLongImage.ts         # 导出步骤长图：SVG 冻结 + Canvas 2D 重排 → PNG
```

> `.tmp/` 是测试/截图的临时目录（`selftest.mjs`、E2E 下载的 PNG、Edge 临时 profile 等），可随时删；E2E 结束会自行清理它启动的 Edge。

---

## 3. 需求口径（按用户最终确认，优先于旧版方案）

### 3.1 产品形态与边界

- 纯静态**单个 HTML**，同学互传、`file://` 双击打开；**没有服务器、中继、Worker、云函数、托管、公开链接、统计脚本、第三方运行时 CDN**。
- **没有共享 Key / 免费免 Key**：每个用户自己选厂商、填自己的 Key；Key 只存在本机浏览器；`math-agent.html` 与源码里不含任何 Key。
- **不做错题本**；本机历史最多 50 条，可清空。
- 用户明确否决且不得再引入：中继 / 共享 Key / RPA / 公开链接 / 托管；以及任何“免 Key 调模型”的做法。

### 3.2 首页与厂商/模型选择

- 首页极简：只保留可点入口和每个入口不超过 27 字的说明——四个入口（拍照 / 相册 / 文件夹 / 手动输入，手机不显示文件夹；每张卡片标题+≤27 字说明）＋一行 ≤27 字拖拽/粘贴提示（`Ctrl+V`，手机不显示）＋「看示例题 / 看动态演示 / 看非数学题拦截」三个按钮。已删除 hero 标题/副标题、状态胶囊、示例区标题与段落、底部三条说明；顶栏品牌副标题也去掉。
- 首次向导：
  - 首卡「免费额度厂商 · 不用填任何东西」→ 零填写直接进首页（首页胶囊「免费额度 · 随缘」）。
  - 厂商卡片**只显示厂商名称**，不写任何“实测可/不可直连、跨域、推荐”等本机环境结论；`providers.json` 也没有 `browserCorsFile / hint / freeTierHint / vision` 字段。
  - 填 Key → 点「拉取模型列表」后：
    - 成功：显示三组——「识图 + 推理 · 支持本 Agent 全流程」「仅文字推理 · 部分支持」「不支持当前 Agent」，自动预选识图/推理模型，可点「设为识图 / 设为推理」；没有视觉模型时明确提示拍照识别会失败。
    - 失败：按错误类型说明这一次遇到的问题（CORS/网络/Base URL、401/403、404、429、超时、空列表）并给排查办法，明确“不代表别家或别的网络也不行”；仍可手填模型名。
    - 分类是 `modelFit.ts` 的名称启发式，界面已注明以厂商文档和「测试连接」为准。
  - `KeySheet`（随缘模式点到没 Key 的厂商时弹出）与设置面板共用同一套拉取诊断。
- 随缘模式：`freeQuota.pool = ["seed","glm","qwen","gemini"]`，洗牌、有 Key 才 probe（1.5s）、失败换下一家并缓存 24h、`lastGoodProvider` 优先；**无 Key 不发任何请求**。
- 设置里仍保留：**界面大小**（`AppConfig.uiScale`，小 90% / 标准 100% / 大 110% / 特大 120%，默认 1；`App` 用 `document.documentElement.style.zoom` 整体缩放并写 `data-ui-scale`，立即生效并存入 `mathagent.cfg.v1`；设置里 `.seg-ui` 选项在窄屏自动换行）、**思考档位**（`chat({thinking})`：`solveProblem` 首轮与修复回灌 `low`；`recognize`、`probeText` `default`；合并 `providers.json` 的 `thinking.low/default/rules`，预设厂商不发送 `temperature`；`docs/thinking-config.md`）、运行模式、厂商/Key/Base URL/模型、仅本次会话保存、**工程数据开关（默认关）**、学习进度与日期（入学年份 + 开发者模拟日期）、本机用量、清除本机数据、重新看向导。

### 3.3 输入、闸门、重拍、净化

- 入口：`<input type="file" accept="image/*" capture="environment">`、普通选图、`webkitdirectory` 文件夹列表弹层、拖拽、粘贴、手动输入。`getUserMedia` / `showDirectoryPicker` 可用时才启用，否则回退。
- 本地清晰度预检：软提示 `[重拍] [仍然使用]`，可坚持使用。
- 模型返回后 `gate()` 优先级：**非数学拒绝 > 看不清重拍 > 放行**；重拍页没有“继续解题”，不进历史；非数学题拒绝页不展示解题内容。
- 图例净化：模型输出 `source: printed | handwritten | uncertain`；只有 `printed` 进 `FigureSpec` 与纯白矢量重绘；手写进 `ignoredInk[]`，`possiblyCondition` 可在确认页“设为条件”；净化视图作为第二张图送模型；确认页主展示重绘图、原图折叠。
- 学制/知识范围：`enrollYear=2020`，`PRIMARY_YEARS=6`，2026-12-20 为初一上；知识带 `learnedFrom`/`verified`；当前开放 47 条（模拟 2026-12-23 → 48 条，余补角开放）。

### 3.4 数学脚本与校验（MathScript-MD）

- 语法：`#` 标题、`@meta`、`## 思路`、`@ghost`、`## 步骤`、`### S1` 起递增、`∵ refs | 理由`、`@focus cond=… fig=…`、`∴ 结论`、`@fig …`、`@check ID | let …; expect …`、`@qed`。
- 校验器错误码：`E_SYNTAX / E_REF_MISSING / E_REF_BAD / E_REF_ORDER / E_FIG_MISSING / E_UNKNOWN_KNOWLEDGE / E_OUT_OF_SCOPE_KNOWLEDGE / E_FOCUS_MISSING(warn) / E_FOCUS_INCOMPLETE / E_SYSTEM_FORBIDDEN_TOOL / E_FORBIDDEN_TERM / E_FIG_BAD_OP / E_GIVEN_UNTRACEABLE / E_CHECK_MISSING / E_CHECK_FAILED / E_GHOST_DATA / E_STEP_EMPTY(warn) / E_GHOST_OP(warn)`（以 `src/script/verify.ts` 为准）。
- 数值结论强制 `@check`；`evalExpr` 支持 `+ - * / ^ ( ) abs()` 与已赋值变量。
- 数理系统禁止任何 `@fig` / `@ghost` 画图工具（`E_SYSTEM_FORBIDDEN_TOOL`）。
- `Step.raw`：解析器保存每步 Markdown 原文（`### S#` 到下一步/下一个 `##` 之前），供工程模式显示。
- **`## 运动`（动态几何）**：写在 `## 步骤` 之前：
  ```text
  ## 运动
  @time 0..12 step=0.05 unit=s
  @param v=6
  @move point C x="300 + 420*cos(v*t)" y="600 - 420*sin(v*t)" label="C"
  @move segment OC from="O" to="C"
  @move angle AOC at="O" from="A" to="C"
  ```
  坐标与画布 viewBox 同一套单位（x∈[0,1000] 向右、y∈[0,760] 向下）；公式变量为 `t` 与 `@param`，函数支持 `+ - * / ^ ( )`、`sin cos tan`（角度制）、`asin acos atan sqrt abs min max pow floor ceil round log ln exp`、`pi/e`。`@move point` 是动点坐标公式；`@move segment` / `@move angle` 引用动点或原图静态点名字，角在任意 t 的度数由坐标自动算出。校验器：`E_MOTION_BAD`（公式错/未知变量/引用不存在的点/跑出画布太远）、数理系统写 `## 运动` → `E_SYSTEM_FORBIDDEN_TOOL`；parser 对缺 `@time`、缺字段、未知指令报 `E_SYNTAX`。**只有动态题（存在 `## 运动`）才显示图下的「▶ 动态演示 + 时间滑块 + t 值」。**

### 3.5 解题页 UI（参考用户手绘草稿，当前最终形态）

- 一页纸，780px 宽，**从上到下：题目 → 图 → 推导过程**；无卡片框、无阴影、无标签堆叠、无大按钮。
- 顶部只有：左边系统名（角度系统 / 线段系统 / 数理系统），右边文字解法切换（如「整体法 / 设元法」，当前项下划线 `.sol-btn`）。
- 题目：不列 C1/C2/C3；当前步骤用到的条件在题干原话上用黄色荧光笔高亮，之前用过的留浅黄下划线。`∵` 里的条件直接抄原题（`quote || text`）并用黄色高亮。
- 图：直接画在纸面上，无边框/标题栏；SVG `viewBox` 按点的范围收紧（最小 520×480），桌面高 430px、手机 ≤350px；点名 34、数值 28 视图单位。**几何精度**：射线/直线用解析裁剪（`clipRayToBox/clipLineToBox`）落到画布边界；角平分线方向 = 两边单位方向之和（与边长比例无关）；中点/两直线交点解析求解；`DEMO_OCR` 按 1000×760 画布精确标定（∠AOB=90°，OC=52°，OM=26°，ON=71°），OM/ON 严格平分。**每个角固定一种颜色**（`angleColorMap`：先给会被 `@fig` 新画/标注的结论角，再给原图已知角；跨解法一致，同一角的弧/角名/度数/脉冲同色）；实线弧 = 已知、虚线弧 = 推导新增；琥珀色 = 本步聚焦条件或图形。图下只有很小的文字链接「看原图 / 从头再看」。
- **动态题**：`## 运动` 的公式由 `render/motion.ts` 在 `motionT` 时刻求值；`Figure` 叠加蓝色动点/动态线段、橙红动态角弧和实时度数标签（如 `∠AOC = 48.0°`），同 id 的静态点/标签会被动点覆盖；viewBox 包含 24 段运动轨迹采样。`SolveView` 在有动态时于图下显示紧凑时间条：`▶ 动态演示 / ⏸ 暂停` + 时间滑块 + `t = 8.00 s`；播放用 `requestAnimationFrame` 连续推进并循环（全段约 `span×600ms`，限制 3–12s），拖动滑块停止播放并按该 t 立即求值；切换解法重置到 `t = min`；导出长图按当前 t 渲染。首页「看动态演示」使用 `DEMO_MOTION_OCR/MD/PROBLEM`（OC 从 OA 以 6°/s 旋转，`x=300+420cos(6t)`、`y=600−420sin(6t)`，答 t=8 时 48°）。
- 思路阶段：灰色虚线层（只表达方向关系，校验器禁止真实数字/结论）＋一行思路旁白（没有 `code` 操作标签）。
- 推导：**不是卡片**，每步 = 左侧圆圈编号 `.step-num` + 右侧 `∵` / `∴` 行；未走到的步骤是纯空白占位（桌面 142px / 手机 126px），不会一块一块往下冒；当前步分片渐显（`.rv`，`stepReveal` 0.18s / 间隔 45ms；`prefers-reduced-motion` 下自动极短）。
- 引用与证据：`∵` 里的条件黄底 `.cond-ref`（当前 `.on` 加深）；引用前面步骤 `第 N 步` 浅蓝 `.step-ref`（当前 `.on` 加深），同时被引用的已完成步骤结论铺浅蓝底、标「本步依据」（`.linked`）。**证据高亮统一用蓝色，不用红色/橙红（避免像“错误”）。**
- 角命名：`∠BON / ∠CON / ∠MON` 或 α、β；示例、提示词里不再拿“一块 / 另一块 / 一半+一半 / 整体一块”当名字。
- 翻页：左右两个圆形按钮 `.pager-btn.prev/.next`（← / →）＋底部圆点进度 `.pager-dot`（看过 `.solid` 实心、没看过 `.hollow` 空心、当前带浅环、可点击跳步）；`.pager` 吸在视口底部；键盘 ← / → 同步可用（输入框 / 抽屉 / 设置 / 向导内不拦截）。自动播放、倍速、滑块、成排按钮已全部移除。
- **默认不显示任何工程数据和反馈**：没有复算通过、校验状态、知识点清单、日期/已学范围、@check、图上新增 ops。
- 设置 → 「工程数据（默认隐藏）」勾选（`AppConfig.engineering`，持久化在 `mathagent.cfg.v1`）后，解题页才出现：
  - 知识点与知识范围（`今天 / 学段 / 已学 N 条 / meta.knowledge id 与名称`）；
  - 每个 `@check` 的算式、通过/失败、`lhs=… rhs=…`；
  - 每步 `Markdown 原文 · Sx` 代码块（`Step.raw`）；
  - 底部「工程模式 · 日期 · 已学 N 条 · 校验通过/未通过（X 处 @check，Y 条提示）」。
- 导出长图（`exportLongImage.ts`）：纯 Canvas 2D + 冻结终态 SVG，无第三方库；默认只含题目、图、步骤、答、简洁页脚，**不含**复算、图上新增 ops、日期、已学范围；仅工程模式打开时附带 `@check` 与工程标记。文件名 `数学解题-YYYY-MM-DD-解法人名.png`。另有 `@media print` 样式（隐藏翻页条、操作链接等）。
- 历史：本机最近 50 条，抽屉可恢复、可清空。

### 3.5.1 三大类设备适配（`useDeviceKind` + `html[data-device]` CSS）

- **识别规则**（`App.tsx` 的 `detectDevice` / `useDeviceKind`，监听 resize / orientationchange / `(pointer: coarse)`，实时写 `document.documentElement.dataset.device` 与 `body.dataset.device`）：
  - 触屏（`pointer: coarse` 或 `hover: none`）：短边 < 600 → **phone**（含 iPhone/Android 横竖屏）；否则 → **tablet**（iPad / Android 平板，含横屏 1180×820）。
  - 非触屏：宽 ≤ 600 → phone；宽 ≤ 1024 → tablet；否则 → **desktop**（1280×900 等）。
- **手机（phone）**：首页只渲染 3 个入口（拍照讲题 / 从相册选图 / 手动输入，**不显示文件夹**），2 列大卡片（≥112px 高、图标上文字下、显示说明），手动输入跨两列；提示文案改为「也可以从相册选图；题目文字可以直接打字输入」；解题页底部箭头 52px、圆点 18px，`.pager` 计入 `env(safe-area-inset-bottom)`；**纸面左右滑动翻页**（`SolveView` `onTouchStart/onTouchEnd`：单指、起点离屏幕左右边缘 >28px 避开系统返回手势、水平位移 >56px 且 |dx|>1.5|dy|、忽略从 `input/textarea/select/button/a/.pager/.motion-bar` 开始的触摸）；设置/历史全屏抽屉、KeySheet 贴底弹出（圆角顶部 18px、max-height 92dvh）；顶栏与页面适配刘海/底部安全区；输入框统一 16px 防 iOS 聚焦缩放；触控目标 ≥44px。
- **平板（tablet）**：首页 4 个入口卡片（图标在上、标题+说明，≥108px 高，含文件夹）；解题页 `.solve` 宽度 `calc(100% - 124px)`（≤860px）给两侧让位；**两侧悬浮 58px 圆形箭头 `.side-arrows`（fixed，竖屏/横屏都在左右拇指位置）+ 底部只留圆点**（隐藏 `.pager-btn`），同样支持左右滑动；题干 20px、推导 18px、图高 `min(460px, 56vh)`；设置/历史侧边抽屉 540px、KeySheet 640px；首屏 3 列厂商卡片；输入框 16px；触控目标 ≥44px。
- **电脑（desktop）**：沿用 780px 纸面、四入口并排、拖拽/`Ctrl+V` 提示、底部左右按钮+圆点、键盘 ←/→；`side-arrows` 不渲染/不显示。
- 提示文案随设备变化：desktop「← / → 翻页」、tablet「左右滑动，或点两侧的箭头翻页」、phone「左右滑动，或点底部箭头翻页」。
- 兼容旧 `@media (max-width: 640px)` 规则，但三端主样式都由 `html[data-device="…"]` 驱动，因此手机横屏（宽度 >640）也能命中手机布局。

### 3.6 数据与 localStorage

| Key | 内容 |
|---|---|
| `mathagent.cfg.v1` | `AppConfig`：`onboarded / mode / providerId / apiKey / baseUrl / visionModel / reasoningModel / sessionOnly / engineering / freePool / lastGoodProvider / triedProviders / keys / baseUrls / models` |
| `mathagent.progress.v1` | `{ enrollYear, dateOverride, geometryAllLearned }` |
| `mathagent.usage.v1` | `{ input, output, calls, byProvider }`（本机粗估用量） |
| `mathagent.history.v1` | 最多 50 条 `HistoryItem`（含 `problem` 与未通过校验的解法会被剔除后的 `solutions`） |
| `mathagent.sessionkeys.v1` | 仅 sessionStorage：勾「仅本次会话保存」时的 Key |

> 目前会话级 Key 实现是“整个 `keys` 对象与 `apiKey` 一起进 sessionStorage”，`sessionOnly` 字段也会持久化；若以后改 Key 存储，注意同步 `loadCfg/saveCfg`。

---

## 4. 已验证 vs 未验证

### 4.1 已验证（离线可复现）

- **自测 126 项**：知识日期/学制、示例脚本解析与校验、每步 Markdown 原文保留、表达式求值、校验器负例全部错误码、闸门逻辑、65 条闸门测试集、OCR→Problem、模型分类/推荐（含 `deepseek-v3` 纯文字、`qwen-vl-ocr` 识图、`gpt-4o-realtime-preview` 不支持、空列表等）；**`[8]` 几何精度与动态公式**：示例图 OM/ON 严格平分（误差 <1e-3°）、角平分线方向=单位方向之和且不受边长影响、中点/两直线交点解析精确、射线裁剪到边界、公式求值（角度制三角/优先级/幂右结合/未知量报错）、动态示例解析/校验、`t=8` 时 C=(581.03,287.88)、线段 OC 端点同步、∠AOC=48.0°、`t=5/12` 得 30°/72°、轨迹采样 25 点、未知变量 `E_MOTION_BAD`、数理 `## 运动` → `E_SYSTEM_FORBIDDEN_TOOL`、缺 `@time` 报错；**`[9]` AI 响应解析与空内容诊断（mock fetch 8 项）**：正常 content、空 content 含 finish_reason/模型名、只有 reasoning_content 且 length → 思考模型提示、content_filter → 安全审核、HTTP 200 响应体带 error → 厂商报错、`choices[0].text` 旧格式、无 choices → 核对模型/Base URL、非 JSON → 检查 Base URL。
- **真实 Edge E2E 83 项**（`scripts/e2e-edge.mjs`，headless + CDP，`file://` 打开 `dist/index.html`，使用临时 profile）：
  - **首页极简**：电脑 1280×900 下无 `.hero/.pill-row/.notes/.demo-card b/.demo-card p`，4 张入口卡片各带说明且最长 10 字、拖拽提示 19 字（均 ≤27）；手机首页无拖拽提示、卡片说明可见。
  - **三大类设备适配**：手机 390×844（`data-device=phone`；首页 3 入口、2 列大卡片；解题页 52px 底部箭头、无两侧箭头、滑动提示；派发 TouchEvent 验证左滑 S1→S2、右滑 S2→S1；设置抽屉满宽 390 且输入框 16px）；平板 820×1180（`tablet`；首页 4 入口 4 列；两侧 58px 悬浮箭头可见、底部 `.pager-btn` 隐藏、5 个圆点；点两侧箭头 S1→S2→S1；设置抽屉 540px）；电脑 1280×900（`desktop`；4 入口 4 列、无悬浮箭头、保留 Ctrl+V 提示）；
  - 首次向导厂商卡片只写名称（无“实测/直连/跨域/本机”等字样）→ 免费额度零填写进首页 → 配置写入 → 刷新持久化；
  - **动态演示**：`看动态演示` → 出现 `.motion-bar` 与时间条；`t=0` 时动点 C、线段 OC、`∠AOC = 0.0°`；把滑块设为 t=8 后 C 坐标 `(581.03, 287.88)`、`∠AOC = 48.0°`、线段 OC 端点与 C 同步；点「动态演示」后 t 连续递增、暂停后停住；返回首页；
  - 示例：`@ghost` 只有方向无真实数字；默认界面无任何工程数据/校验反馈；5 个步骤空位预占位；分片渐显动画（`stepReveal` 0.18s）；`∵` 原题条件高亮；圆点 1 实 4 空 → 键盘 →/← → 按钮翻页 → 点最后圆点直达末步；证据引用高亮与「本步依据」；图框 430、viewBox 收紧；∠MON 弧/角名/45°/脉冲同为绿色且各角颜色互异；左右翻页按钮 + 末步禁用；切换解法二（`.sol-btn`）与解法二配色/命名；导出 PNG；
  - 设置：模拟日期改知识范围 47→48；**界面大小：点 120% → `html` 的 CSS `zoom=1.2`、配置写入 `uiScale=1.2`、无横向溢出；点 90% → `zoom=0.9`；恢复 100% → `zoom=1`**；**工程数据开关打开 → 出现 `.eng-pre`（`### S1`、`@check`）、`@check` 明细（复算通过 + `lhs=`）、工程模式/校验通过/已学范围；关闭后全部消失且配置持久化**；
  - 非数学题拒绝页；历史注入→恢复→清空；上传图片预览（清晰度提示）；无 Key 弹 `KeySheet` 且零外部请求；用页面内假 `fetch` 模拟拉取模型成功（三组分类 + 自动预选 `glm-4v-plus` / `glm-4-plus`）与失败（跨域/网络/Base URL 排查 + “不代表别家”）；全程未访问真实厂商、0 控制台异常。
- 截图目视：桌面 1280×900 与手机 390×844 下解题页、工程模式、首页、设置均无横向溢出；默认导出长图为 900×1548 PNG，无工程字样。

### 4.2 未验证 / 已知限制

| 项 | 状态 | 说明 |
|---|---|---|
| 真实模型完整链路（识别→核对→解题→复核→修复循环） | **未实测** | 没有真实 API Key。接 Key 后建议先用清晰数学题走一遍全流程。 |
| 重拍页（`retake`） | 未在浏览器实测 | 只有真实模型返回 `legibility/figureLegibility=unreadable` 或 `partial + 缺关键项` 才可达；`gate()` 已由自测覆盖。用故意拍糊的照片验证：无“继续解题”、不进历史、重拍只重跑 P1。 |
| `KeySheet` 真实“保存 Key → 测试 → 自动续跑刚才那张图” | 只测到弹出、零请求、假 fetch | 有真实 Key 后验证最终 `doRecognize/doSolve` 恢复。 |
| 真实模型的净化视图 / 手写“设为条件” | 未实测 | 需要模型输出 `source: handwritten` 且 `possiblyCondition` 的输入。 |
| 各厂商/各模型连通性与识图能力 | 因人因时因网络而异 | 界面不写死；由用户拉取模型 +「测试连接」当场验证。`docs/providers-matrix.md` 仅历史记录。 |
| 模型分类规则 `modelFit.ts` | 名称启发式 | 新模型命名可能误分；在 `src/ai/modelFit.ts` 补充规则并同步 `selftest.ts` 第 [7] 节。 |
| 文件夹选择弹层（系统文件框）/ 拖拽 / 粘贴 | 代码路径已有，未自动化真机点选 | 普通 `<input type=file>` 上传已实测；建议手动点一遍文件夹与粘贴截图。 |
| 手机真机 | 未测 | 仅 CDP 模拟 390×844 视口与触控；iOS Safari / Android 对 `file://` 行为可能不同。 |
| 自动播放 | 已按用户要求移除 | 现在只有手动翻页（按钮 / 键盘 / 点圆点）。 |
| 真实 Edge 之外的浏览器 | 未测 | 目标 Chrome / Edge；其他 Chromium 内核应接近。 |
| 导出长图字体 | 依赖本机字体 | 使用 `Microsoft YaHei / PingFang SC / Noto Sans SC` 等，缺字体时回退到默认无衬线。 |

---

## 5. 拿到真实 API Key 后的验收清单（按顺序）

1. 打开 `math-agent.html` → 设置 → 厂商选一家（或首次向导直接选）→ 粘贴 Key。
2. 点「拉取模型列表」：
   - 若失败：看报告里的具体原因（Key 权限 / Base URL / 跨域与网络），换网络或换一家再试；也可直接手填模型名。
   - 若成功：确认三组分类符合预期；识图模型必须从「识图 + 推理」组选（或手填控制台确认支持图片的模型）；推理模型可同可异。
3. 点「测试连接」→ 成功再开始。
4. 用一张清晰印刷数学题照片走完：识别 → 若有手写涂画看净化 → 核对 → 解题 → 翻页。
   - 控制台（F12）应无异常；检查 `OcrPayload` 字段是否齐全（`legibility`、`figureLegibility`、`missingParts`、`elements[].source`、`possiblyCondition`、`figureSpec`、`mathText`）。
   - 看生成的 MathScript-MD 是否通过 `verifyScript`；修复回灌是否在 2 轮内收敛；校验失败解法是否被隐藏。
   - 看角度/线段画板颜色是否按角区分、度数标签同色；数理系统不应有任何画图指令。
5. 异常样本：故意拍糊的数学题（重拍页）、纯手写题、带草稿的印刷题、语文/英语题（拒绝页）、要求用余补角的题（当前日期 2026-12-20 应被范围层拦，模拟日期改到 2026-12-23 才开放）。
6. 回到设置：打开「工程数据」确认每步 Markdown 原文、`@check` 结果、知识点范围显示正常；关闭后界面恢复干净；导出长图默认与工程模式各看一次。

---

## 6. 二次开发入口

- **改知识 / 开放日期**：`src/data/kb.ts`（`learnedFrom`、`verified`、`enabled`）；改后看 `selftest` 对条数/日期的断言（当前 2026-12-20 → 47 条，2026-12-23 → 48 条）。
- **改厂商 / Base URL / 随缘池**：`src/data/providers.json` 与 `contracts.ts` 的 `ProviderDef`。**不要把某台机器的“实测可/不可直连”写回界面或数据**；界面只显示 `displayName`。默认可直连/不可直连由用户当场拉取和测试决定。
- **改模型分类规则**：`src/ai/modelFit.ts`（`classifyModel` / `recommendModels` / 正则）+ `scripts/selftest.ts` 第 [7] 节。
- **改提示词**：`src/ai/prompts.ts`（命名/配色要求、MathScript-MD 硬性要求）；改完跑 `npm test` 与真实 Key 样例。
- **改脚本语法/校验**：`src/script/md.ts`（解析、`Step.raw`）、`src/script/verify.ts`（错误码、`@check`）；`src/data/gate-set.json` 只管准入闸门。
- **改界面/流程**：`src/ui/App.tsx`（`Onboarding`、`KeySheet`、`Settings`、`SolveView`）；样式集中在 `src/styles.css`（文末“阅读页重做”一节覆盖了早期卡片式规则；早期未用规则可以后续清理但当前无功能影响）。
- **改长图导出**：`src/ui/exportLongImage.ts`（`freezeSvg` + Canvas 两遍布局；`engineering` 控制是否带 `@check` / 工程标记）。
- **改画板**：`src/render/scene.ts`（场景、`angleColorMap`）、`src/render/geometry.ts`（角平分线/中点/交点/裁剪）、`src/ui/Figure.tsx`（SVG 渲染、viewBox 收紧、动态层；`--fig-h` 控制高度）。
- **改动态几何 / 动画**：`src/script/md.ts`（`## 运动` 解析 `@time/@param/@move`）、`src/render/motion.ts`（公式求值、`evalMotion`、`motionTrail`、`validateMotion`）、`src/script/verify.ts`（`E_MOTION_BAD` / 数理禁用）、`SolveView` 的 `motionT/motionPlaying` 与 `.motion-bar`、`DEMO_MOTION_*`；修改语法时同步 `prompts.ts` 的示例与 `selftest.ts` `[8]`。
- **改工程模式展示**：`SolveView` 中的 `engineering` 条件渲染、设置里的 `input[data-eng]` 开关、`Step.raw`。

---

## 7. 必须坚守的约束（勿回退）

1. **不做**中继 / Worker / 云函数 / 后端 / 托管 / 公开链接 / 共享 Key / RPA / 免 Key 调用。
2. **不做**错题本、账号系统、埋点统计、第三方运行时 CDN。
3. **UI 里不写开发机环境实测结论**（不写“某厂商可直连 / 直连受限 / 实测 2026-12-20”等）；只写厂商名称；连通性与模型可用性由用户当场拉取与测试。
4. **默认界面不出现工程数据与工程反馈**（复算通过、校验状态、知识点、日期/已学范围、Markdown、`@fig` ops 等）；只能藏在设置 →「工程数据」开关之后。导出长图默认同样干净。
5. **不超纲**：只能用 `allowedKnowledge(today, enrollYear)` 里的知识；未到 `learnedFrom` 日期或未校对条目不开放。
6. **无 Key 不发任何请求**；免费额度不能免 Key。
7. **数理系统禁止任何画图工具**；有原图必须按原图构型重绘。
8. **每步 `∵` 的条件要抄原题原话（不出现 C1/C2 给用户看），引用前一步时要高亮证据**；答案角命名用 ∠XYZ / α β，不用“一块/一半/整体”当名字。

---

## 8. 常见问题排查

| 现象 | 处理 |
|---|---|
| `npm test` 找不到 esbuild / `.tmp` 写入失败 | 先 `npm install`；`test` 脚本会把 `scripts/selftest.ts` 用 esbuild 打包到 `.tmp/selftest.mjs`。 |
| `npm run e2e` 报 CDP 未就绪 | 端口 9333 被占用时设 `E2E_PORT`；找不到浏览器设 `EDGE_PATH` 指向 `msedge.exe` / `chrome.exe`；脚本会自行启动和结束 headless Edge。 |
| 真实浏览器里 `file://` 下没有相机/文件夹选择 | 正常，自动回退到 `<input capture>` / `<input webkitdirectory>` 列表弹层；`getUserMedia` 与 `showDirectoryPicker` 仅在可用时启用。 |
| 点「拉取模型列表」报跨域/网络 | 看报告里的排查建议；不同网络/浏览器结果不同，换网络或换一家；Base URL 是否少了/多了 `/v1`；也可手填模型名。 |
| 模型拉到了但拍照识别失败 | 「识图模型」必须是支持图片输入的视觉模型（报告里的第一组）；纯文字模型只能当推理模型。 |
| 想验证导出长图但不调 AI | 首页「看示例题」→ 点最后一个圆点 → 导出长图（全程不耗额度）。 |
| 想回到干净界面 | 设置 → 取消「工程数据」；或清除全部本机数据/重新看向导。 |

---

## 9. 本次迭代纪要（按时间）

1. 按方案 v2.3 完成全部源码、导出长图、自测 54 项与真实 Edge 冒烟 30 项。
2. 厂商 CORS 实测后一度把随缘池缩到 GLM/千问并给卡片加“可直连/受限”标签——**后来按用户要求已撤回**（界面只写厂商名称、池恢复四项、数据字段删除）。
3. 布局：三块竖排 → 合并成一张连续页；去掉 C1/C2 清单，题干内联高亮。
4. 图放大 + 按内容收紧 viewBox；每个角固定一色，弧/角名/度数同色；示例命名改为 ∠AOC / ∠BOC / ∠MOC / ∠CON / ∠MON。
5. 键盘 ←/→、步骤预占位 + 分片渐显、`∵` 抄原题并高亮、引用前步高亮并标「本步依据」。
6. 拉取模型后的诊断报告与三组分类；`modelFit.ts`。
7. **整页按手绘草稿重做**：一页纸、无卡片框、黄底高亮与彩色线、左右圆形翻页按钮、底部圆点进度（实心=看过/空心=没看过）；移除自动播放/倍速/滑块/大按钮；首页同步收简。
8. **工程数据和工程反馈默认隐藏**，设置新增「工程数据」开关（每步 Markdown 原文 + `@check` 明细 + 校验/知识点/日期）；导出长图默认同步去工程内容；`Step.raw`。
9. **渲染几何精度 + 动态公式动画**：`geometry.ts`（解析裁剪、角平分线单位向量和、交点/中点）与示例坐标精确标定；`## 运动`（`@time/@param/@move point|segment|angle`）公式引擎 `motion.ts`、校验器运动检查、`Figure` 动态层与实时角度标签、`SolveView` 时间条（动态演示/滑块/t）、首页「看动态演示」、prompts 增补动态题与比例要求；自测 92、E2E 56。
10. **三大类设备适配**：`useDeviceKind`（phone / tablet / desktop，实时写 `data-device`）；手机 3 入口大卡片、底部 52px 箭头+滑动翻页、全屏抽屉与底部 KeySheet、安全区；平板两侧悬浮 58px 箭头、底部圆点、540px 侧边抽屉、4 入口大卡片；电脑保留键盘与拖拽；自测 100、E2E 81。
11. **设置 → 界面大小**：四档（90% / 100% / 110% / 120%）整体 CSS `zoom` 缩放，写入 `AppConfig.uiScale`，`.seg-ui` 自适应换行；E2E 81。
12. **Git 版本控制**：初始化本地仓库、`origin` 指向 `https://github.com/Big-Zhang123/math-agent.git`；`01-开发方案与可行性评估.md` 仅本地保留、已列入 `.gitignore` 不入库；每次改动 `commit + push` 同步。
13. **初始页极简**：删除首页 hero 标题/副标题、状态胶囊、示例区标题与段落、底部说明和顶栏副标题；只留入口卡片（每条说明 ≤27 字）、≤27 字拖拽提示和三个示例按钮；副标题隐藏后卡片说明在电脑/平板/手机都显示；E2E 81。
14. **AI 响应诊断增强**（针对“厂商返回了空内容”）：`chat()` 先读文本再解析 JSON，识别 HTTP 200 响应体内的 `error` 字段、`choices[0].text` 旧格式；空内容时向浏览器控制台 `console.warn('[math-agent] 模型返回空内容', {...})` 打印 finish_reason / usage / reasoningLen / messageKeys / 响应片段，并按“只有思考内容（reasoning_content）/ finish_reason=length / content_filter / 没有 choices / 其他”区分提示；异常非 JSON、HTTP 失败、OCR 非 JSON 也写入控制台日志；识别阶段 maxTokens 由 4096 提升到 8192；自测新增 `[9]` 8 项。
15. **思考档位（thinking low/default）**：按各厂商 2026-12-20 API 文档给 `providers.json` 所有预设厂商（custom 除外）写 `thinking.low/default/rules`；`solveProblem` 与修复回灌使用 `low`，`recognize` 与 `probeText` 使用 `default`；**`default` = 识图尽量不思考**（能关的显式 `disabled/false`，如 MiMo → `thinking:{type:"disabled"}`；不能关的始终思考模型取最低档或 `{}`）；预设厂商不再发送 `temperature`；新增 `docs/thinking-config.md` 与自测 `[10]` 17 项（共 126 项）；E2E 81。
16. **MiMo 识图失败修复 + 全模态模型识别**：用户截图显示 MiMo 默认思考开启，识图请求把输出额度耗在 `reasoning_content` 上（`finish_reason=length`，`content` 为空）；改为 MiMo 识图 `default: thinking.disabled`、输出长度字段用 `max_completion_tokens`（MiMo / MiniMax / OpenAI）；`modelFit.ts` 将 MiMo V2.6、Kimi K3、Qwen3.5+/4、Seed 2.x、MiniMax M4、DeepSeek V4 等归为「识图 + 推理」，MiMo ASR/TTS 仍为不支持。
17. **多图（图1 / 图2）渲染区分**：按连通块把射线/直线裁剪到各自图块（+96 外扩），图1的射线不会横穿到图2；`schema.panels` + `.fig-panel-caption` 将「图1/图2」统一画在各自图形下方并移除重复旧图名文本；`clipRayToRect/clipLineToRect` 新增；P1 提示词新增多图规则；自测 `[8]` 新增 4 项（总 125），E2E 81。
18. **“讲解失败：不是合法 JSON”误报修复**：`chat()` 读取响应体失败（超时/取消/断网）不再被吞掉后误报成“不是合法 JSON”，改为按 TIMEOUT/ABORT/网络中断分别报错；HTTP 200 但响应体非 JSON 时，错误提示与控制台日志带 HTTP 状态、Content-Type、字节数与返回开头 160 字片段；兼容无视 `stream:false` 仍返回 SSE（`data: {...}`）的网关，自动拼装 `delta.content`；讲解/修复调用超时 180s→300s；讲解返回非约定 JSON 时提示带字数与开头片段；自测 `[9]` 新增 5 项（总 126）。
19. **思考模型讲解输出额度调大（MiMo 只返回思考、无最终回答）**：MiMo 的 `max_completion_tokens` 同时限制思考+回答，讲解 `low` 档 8192 被思考耗光（`finish_reason=length`、`content` 为空）；`ProviderDef.solveMaxTokens` 新增，MiMo=32768、OpenAI=16384，其他默认 8192（**同日补充：用户实际用的是 DeepSeek**，其 `max_tokens` 同样包含思维链，思考默认 64K，设为 **DeepSeek=65536**；答案“只返回思考过程”提示同步改写）；`solveProblem` 首轮与修复回灌均按 `solveMaxTokens` 发送；自测 `[10]` 新增 1 项，E2E 81。
20. **本机 Ollama 选项（仅桌面系统）**：`src/platform.ts` 的 `isDesktopOS()` 识别 Windows / Linux / macOS（排除 Android、iOS/iPadOS、鸿蒙、ChromeOS）；`providers.json` 新增 `ollama` 预设（`baseUrl=http://127.0.0.1:11434/v1`、`desktopOnly/noKey/autoPreload/keepAlive="10m"`、`solveMaxTokens=16384`，不在随缘池）；首次向导与设置里选中 Ollama 后自动填占位 Key `ollama`（只读）与 Base URL 并自动 `GET /v1/models` 拉取模型、自动分类预选；`client.ts` 新增 `preloadModel()`（`POST {root}/api/generate {model, keep_alive}`，不带 prompt，把模型预载进 GPU/显存），`recognize` / `solveProblem` / `probeText` 调用前自动预载；Ollama 请求不带 Authorization 时省略该头、保留 temperature；连不上本机时给专用提示（启动 Ollama、`ollama pull`、`OLLAMA_ORIGINS=*`）；`modelFit.ts` 识别 gemma3/4、llama4、llama3.2-vision、llava、minicpm-v、moondream、smolvlm 等本地视觉模型，向量模型仍不支持；自测新增 `[11]` 15 项，E2E 新增 2 项（总 71）。
21. **图例重绘（按图例构型重新画图 + 判定分类讨论情况）**：`FigureSpec.layout`（`FigureLayout`：notes/rayOrders/angles/rightAngles/bisectors/angleRatios/pointOrders/midpoints/lengths/lengthRatios）由 P1 识图提示词从图例读出；`src/render/layout.ts` 的 `relayoutFigureSpec()` 在 `buildProblem()` 里按构型用 Kaczmarz 线性约束求解重算点的精确坐标（角度间隙/线段间隙，直角、角平分线、角度比例、中点、长度比例都是硬约束；射线顺序以图例逆时针顺序为准，OC 在内 → `A→C→B`，OC 在外 → `A→B→C`），没有任何 layout 时坐标不变、仅从射线元素推断顺序兜底；`figureLayoutNotes()` 生成【图例构型】文字，`solveProblem` 把它与重绘后的 figureSpec 一起发给讲解模型，`solvePrompt` 新增要求：分类讨论以图例构型为准并写明依据；新增 `docs/figure-layout.md`；自测新增 `[12]` 12 项，E2E 81。
22. **图纸证据亮/暗两态 + 思路动画关联图纸/题干 + 图元公式**：`src/render/evidence.ts`（`expandFigureEvidence`、`figIdsForStep`、`ghostFigIds`、`ghostCondIds`、`evidenceLabel`）；`Figure.tsx` 所有图元都有 `is-active` / `is-dim` 两态，关联射线/线段/点蓝色高亮、关联角弧保留固定角颜色并加光晕加粗，其余自动变暗；`ghost` 解析 `fig=` / `cond=` 证据字段（`GhostCard.fig/conds`），思路卡播放时联动高亮图纸与题干并列出「依据」，未写时自动从 op 与旁白推断；`layout.ts` 新增 `enrichFigureLayout()`（从题干/条件文字解析角、直角、平分线、中点、长度、比例、内部/外部补充构型）与 `figureFormulaLines()`（工程模式列出顶点射线方向角、相邻夹角、已知角公式、平分线公式、线段端点与长度公式）；`solvePrompt` 增加高亮规则与 `@ghost fig=/cond=` 要求，DEMO 思路卡补全证据字段；验证器校验 `@ghost fig=/cond=`；自测新增 `[13]` 18 项，E2E 新增 3 项（总 81，覆盖思路卡联动与 S1/S2 图纸亮暗两态）。
23. **动态多图例防重叠**：`src/render/panels.ts`（`expandedPanelBoxes` / `computePanelShifts` / `shiftedBoxes` / `makePanelOfPoint` / `nearestPanel` / `boxesOverlap`）；`Figure.tsx` 在 `motion` 存在且 `scene.panels.length > 1` 时，用 72 个时刻的 `motionTrail` 求运动轨迹包围盒（+120 外扩）并入运动所属图例的占地（原图例点包围盒 +110 外扩），检测到与相邻图例冲突后按原左右顺序横向拉开、间距 ≥36px，并为该图例内每个静态元素（点/射线/弧/记号/刻度/标签/@fig 新增弧与标签/脉冲）、思路动画层、动态层及图名统一加同一 `translate(dx dy)`，画板 viewBox 自动扩到平移后的全部内容；归属判定优先按运动引用的静态点名匹配图例（如绕 P 旋转 → 图2），退化为轨迹中心最近图例；非动态或单图例不移动；自测新增 `[14]` 10 项，E2E 81。
24. **Ollama `file://` 跨域排查（对照 OpenCode）**：实测本机 Ollama 默认对 `Origin: null`（`file://` 页面）返回 403；设置 `OLLAMA_ORIGINS=*` 重启后返回 200 + `Access-Control-Allow-Origin: *`，预检 204。OpenCode 配 Ollama 用 `@ai-sdk/openai-compatible` + `baseURL: http://localhost:11434/v1`（无需真实 Key、手写模型名），请求由本机进程发出，无浏览器 CORS。修复：`pullErrorText(e, local)` 对 `noKey` 厂商优先用 `e.hint`，不再显示通用“换一家厂商”；`localHint` 扩写为分步排查（启动 Ollama / `ollama pull` / `OLLAMA_ORIGINS=*` 的 Windows·macOS·Linux 设置 / 重新连接）；首次向导与设置里 Ollama 提示同步补充。自测 `[11]` 断言更新，E2E 新增 1 项。
25. **依据翻译 + 文字颜色高亮 + 本机数据文件**：① `ghostEvidenceChips()` 把思路卡「依据」里的图上证据翻译成角名（`∠AOB`）或线段名（`AM`、`MB`、`AB`），过滤 `label_*` / `pt_*` 等引擎 id 与散点字母；只给两条共顶点射线时自动合成夹角；② 题干/依据里被标记的文字不再铺背景色块，改为蓝色加粗字体（`.stem .hl-given.on` / `.ref-chip.cond-ref.on` 背景透明、`color:#1d4ed8`；依据图元用青色文字）；③ 新增 `src/persist.ts`：`buildDataPayload/parseDataPayload`（`{app,version,savedAt,cfg,history}`，sessionOnly 不写 Key，历史 ≤50）、File System Access API（`showSaveFilePicker/showOpenFilePicker` + IndexedDB 存句柄 + 权限查询/请求 + 自动写入防抖 500ms）、下载/导入备份 JSON；设置新增「本机数据文件」区块（新建/选择、打开已有、重新授权并读取、导出/导入备份、断开），启动时自动读回、`navigator.storage.persist()`；桌面 Chromium 写文件，手机/Safari/Firefox 退回本地存档 + 导出/导入；自测新增 `[15]` 11 项，E2E 新增 3 项（总 81：依据只显示角名、文字高亮无背景、设置含本机数据文件区块）。
26. **Ollama 真实本机联调（Windows 桌面 + 本机 Ollama 0.40.24 + qwen3-vl:8b-instruct-q4_K_M）**：① 系统环境变量 `OLLAMA_ORIGINS=*` 并重启 Ollama 后 `file://` 可直连；② Ollama 改走原生 `/api/chat`：`options.num_ctx=32768`、`think=false`、`options.num_predict=maxTokens`，识图图片转 `messages[].images` base64，预载 `/api/generate` 带 `options.num_ctx=32768`；`probeText` 本机 maxTokens 64；本机识图超时 300s；`recommendModels` 排除 coder 类纯文字模型、无合适文字模型时复用视觉对话模型；③ 本地 8b 模型容错：`relayoutFigureSpec` 按 `layout.rayOrders` 自动补全漏写的射线端点与 `ray` 元素；校验器接受不带前缀的 `O`/`OM`/`AOB`、端点存在的 `ray_XY/seg_XY`、`@check` 的 `let a=1, b=2` 逗号写法、`expect BOC=AOB-AOC`（结论变量=算式，右边为纯数字仍报错）；④ `solvePrompt` 新增多小问硬性要求（列出所有小问、必须全部作答、answer 写全、绝不能只答第一问）；⑤ 实测流程：Ollama 自动连接拉取 7 个模型 → 预载到 GPU（8s）→ 上传自绘「∠AOB=90°、OC 在内、∠AOC=30° 求 ∠BOC」题图 → 识图 33s → 重绘图含 90° 与 A/B/C → 讲解 18s 通过本地校验 → 3 步推导得出 60° → 思路卡依据仅显示条件原文 + ∠AOB/∠AOC/∠COB，图纸证据蓝色高亮/其余变暗 → 「看原图」原图叠加正常 → 刷新后配置与历史仍在；⑥ 多小问压轴照片（微信图片_20261220161534…）本地 8b 识图/长题仍不稳定（可能漏子问条件或只答第一问），属本地小模型能力边界。自测新增 4 项（Ollama 原生请求/响应/图片格式 + 补全射线 + 逗号/expect 容错），E2E 81（E2E 用 `E2E_PORT=9444` 避开被占用的 9333）。
27. **画图引擎与识图逻辑优化（逐图重绘计划 `layout.figures`）**：原问题——照片里 图1/图2/备用图 三张图被识图估读的坐标/连线带偏（射线横穿、点跑位、图片标题叠在图上、备用图混进图2）。新增 `FigurePanelPlan`（caption/points/vertex/baseline/baselineKind/rays）与 `relayoutByPlans()`：图例构型为「基线点 + 公共顶点射线」时完全忽略估读坐标与旧元素，按图分配槽位、基线水平、射线顺序与角度约束（angles/rightAngles/bisectors/angleRatios）由 Kaczmarz 求间隙后精确摆放（图2：ON 0°、OB 60°、OA 90°、OM 180°，∠AON=90°、∠AOB=30° 自动直角记号；图1：PT 25°、PS 77.5°、PR 130°，PS 精确平分 ∠RPT；备用图仅 M-O-N 线段）；支持不同图例重名点（图2 与 备用图 的 M/O/N 重复，后出现者内部 id 加 `_2` 但标签仍显示原字母）、`FigurePoint.hidden` 辅助定位点（用于只过 P 的无限基线，不画点不标字）、`备用图` 纳入多图标题识别、图名放到字母标签下方 86px；P1 识图提示词新增 `layout.figures` 输出规范（每张印刷图一条、从左到右、baseline 从左到右、rays 从右到左、不编造图上没画的动射线、复杂图不硬套）。实测原三图照片：Ollama 识图 118s 输出 3 条 figures，重绘后 DOM 坐标：line through P (52..387,510) + PT(387,417)/PS(217,300)/PR(10,356)、M(397)-O(500)-N(603) + OA(500,299)/OB(622,299)、备用图 M(709)-O(813)-N(916)，图名 图1/图2/备用图 位于 y=596（标签 y=546 下方 50px）。自测新增 `[16]` 10 项，E2E 81。
28. **数据文件/备份合并保留历史与 Key**：`mergeHistories()`（按 id 去重、本机优先、按 ts 倒序、≤50 条）与 `mergeCfgKeepLocal()`（各厂商 keys/baseUrls/models 取并集；文件里当前厂商没带 apiKey 时自动用合并后的 keys[providerId] 或本机同厂商 Key 补上）；`applyDataPayload()` 改为与本机 loadCfg()/loadHistory() 合并后再保存，不再用文件内容覆盖本机历史；`onPickOpenFile`/`onReconnectFile` 去掉用旧 state 立即写回的 `fsWriteNow`，统一由自动写入 effect 写合并后的结果；设置里「本机数据文件」说明补充「打开/导入会与本机合并，不会覆盖之前的做题记录」；自测新增 4 项，E2E 81。
29. **数轴系统 + 翻页驱动的实时动画（去掉进度条）**：① `SystemKind` 新增 `numberline`（数轴系统），路由 `routeSystem`：题目/图例含 数轴/原点/正方向/单位长度/刻度/表示数/相反数/绝对值/向右为正 等且非角度题 → numberline；其余非角度/非线段的新定义、数理、方程、不等式也默认 numberline（纯文字 number 保留手动）；确认页系统按钮 角度/线段/数轴/数理。② `## 数轴` 块解析：`@axis min max origin step unit`、`@time`、`@param`、`@point id at=数字或公式 label`、`@seg A,B` → `ParsedScript.numberLine`；`NumberLine.tsx` 实时渲染数轴直线、向右正方向箭头、刻度与数字（>26 刻度自动抽稀）、原点加粗 0、单位长度示意、点/动点数值、点间距离、顶部三要素说明与 `t=...`；导出长图与工程数据也支持。③ 删除 `.motion-bar`（播放/暂停、range 滑块、时间条）与循环播放；新增 `@ghost … t=数值` 与步骤 `@anim t=数值` 解析（`GhostCard.t`、`Step.animT`），`SolveView` 用 `prevTRef` + rAF 做翻页触发的 easeInOut 实时动画（0.75–2.4s，无 `t=`/`@anim` 页面保持不动；步骤文字里写了 `t=…` 也可自动推断；兼容 ## 运动 时间与 ## 数轴 @time）；`GhostLayer` 改用当前 t 的动点位置实时绘制弧/等分虚线/箭头；`DEMO_MOTION_MD` 补 `t=8`/`@anim t=8`。④ 校验器：数轴系统/数理系统禁止 `@fig`、`@focus fig=`、`## 运动`；校验数轴点公式（用 evalFormula 代入 t/param）、@seg 引用、@anim 与 @ghost t 在时间范围内（`E_NL_BAD`/`E_ANIM_BAD`）；数轴系统跳过 @ghost fig 检查。⑤ 提示词：solvePrompt 增加数轴系统 ## 数轴 语法规范、动态题每个思路卡 `t=` 与步骤 `@anim t=` 规则、三等分点分类讨论用 `split AOB:3` 虚线示例；`DEMO` 更新。自测 `[17]` 13 项，E2E 新增 4 项（总 81）。
30. **动态示例换成数轴系统「数轴上的半生线段」**：`store.ts` 新增 `DEMO_NL_PROBLEM` 与 4 个解法 `DEMO_NL_MD_1..4`（第(1)问静态数轴检验 OA/OB；第(2)①问 P=t、Q=12-2t、@time 0..4、思路卡 t=1/2、步骤 @anim t=2；第(2)②问 m=4：A=-6-mt、B=12+mt、P=t、Q=12-2t、R=(-6-mt+t)/2、axis -16..22 step=2、@time 0..2、思路卡 t=1/2/2、@anim t=2；第(2)②问 m=16：axis -25..30 step=5、unit=1、@time 0..1、思路卡 t=0.5/1、@anim t=1；2 个 m 解法的页签为 `第(2)②问-m=4` / `第(2)②问-m=16`）；`onDemoMotion()` 改为加载这 4 个解法（不含旧动角演示）；`NumberLine.tsx` 修正单位长度示意用 `axis.unit`（原误用 step）、画布高度 420 支持最多 3 条距离线段；校验器对 `numberline` 或带 `t=` 的思路卡不再套用“旁白不得含数字”的旧规则；自测新增 6 项（总 234：4 个解法全部通过校验、t=2 时 P/Q 数值、m=4 t=2 数值、m=16 t=1 数值、思路卡时刻）；E2E 动态示例块改为验证 4 个页签、无进度条、翻页时 t=1→t=2 的 P/Q 实时运动与距离 8/4/6、m=4 的 A/B/R 与 16/12/14、m=16 的 R=-10.5 与 23/18/20.5（总 81）。

31. **新定义题题首先『读懂定义』（新公式必须用图和文字做出来，再开始小问）**：新增 `src/definition.ts`（`detectDefinition` 自动识别“给出如下定义 / 定义： / 将…称为、称作、叫做 / 若…则称…”，`extractDefinitionFormula` 取新公式，`buildDefinition` 按 half-sum / half-angle / generic 三类生成文字拆解、关键词、最小例子；`HALF_SEGMENT_DEFINITION` 为示例自带内容）；`Problem.definition` 由 `buildProblem` 自动写入、`SolveView` 用 `detectDefinition` 兜底旧历史；新增 `src/ui/DefinitionView.tsx`（`DefinitionBoard`：半和型画 AB=6、CD=12、MN=9 的线段关系图并生长动画；半角型画角与一半；通用画左边=右边；`DefinitionText`：定义原句、新公式、逐句翻译、容易读错的地方、最小例子、「看懂啦，开始做第(1)问 →」按钮）。`SolveView` 对新定义题默认 `defView=true`：题首先显示『读懂定义』页签（隐藏推导圆点与导出），看懂后进入第(1)问，页签可随时切回；题干高亮定义原句。提示词 `solvePrompt(..., hasDefinition)` 增加新定义题必读段：每个小问 S1 必须先把定义公式翻译成本问的关系，严禁“没有思路/无法求解”；`verify.ts` 新增 `E_GIVE_UP`。示例「半生线段」4 个解法的 S1 都先重述定义，G1 旁白补定义。自测新增 10 项（总 244），E2E 新增 2 项并适配 5 个页签与日期模拟（总 83）。

— 完 —
