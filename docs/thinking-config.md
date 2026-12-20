# 思考档位（Thinking）配置说明

> 查阅日期：2026-12-20（以各厂商当日文档为准；模型/接口更新时请修改 `src/data/providers.json` 的 `thinking`）
> 配置文件：`src/data/providers.json` 每个厂商的 `thinking`；请求合并：`src/ai/client.ts` 的 `thinkingFields()`；调用点：`src/ai/pipeline.ts`。

## 1. 两个档位怎么用

| 档位 | 含义 | 用在哪些请求 |
|---|---|---|
| `low` | **按厂商文档显式开启最低档思考**：把该厂商 `thinking.low` 里的字段合并进请求体（如 `thinking:{type:"enabled"} + reasoning_effort:"low"`） | 讲解脚本生成 `solveProblem`（首次生成 + 校验失败后的修复回灌） |
| `default` | **不该思考时的档位**：按厂商配置尽量关闭思考（`thinking:{type:"disabled"}` / `enable_thinking:false` / `reasoning_effort:"minimal"` 或 `none`）；对无法关闭的始终思考模型取该厂商最低档；Anthropic 一般模型为 `{}`（不传思考字段） | 最开始的识图 `recognize`、连通性探测 `probeText` |

- `chat()` 的 `thinking` 缺省是 `default`。
- 预设厂商只要在 `providers.json` 里配置了 `thinking`，请求就**不再发送 `temperature`**（不少思考模型固定 `temperature=1`，传入其他值可能报错或被忽略；自定义厂商未配 `thinking`，仍按原逻辑传 `temperature`）。
- 请求日志会打印 `[math-agent] AI 请求 { provider, model, url, thinking, thinkFields }`，可在浏览器控制台核对实际合并了哪些字段。

## 2. 各厂商配置（写进 `providers.json`）

| 厂商 id | `low`（该开思考时 → 最低档） | `default`（不该开思考/识图时） | 依据/备注 |
|---|---|---|---|
| `seed`（豆包/火山方舟） | `thinking:{type:"enabled"}` + `reasoning_effort:"low"` | `thinking:{type:"disabled"}` | 方舟 Chat API：`thinking.type` 控制开关，`reasoning_effort` 支持 low 等；默认思考开启，识图时显式关闭 |
| `deepseek` | `thinking:{type:"enabled"}` + `reasoning_effort:"low"` | `thinking:{type:"disabled"}` | 默认思考开启、effort 默认 high；识图时关闭 |
| `glm`（智谱） | `thinking:{type:"enabled"}` + `reasoning_effort:"low"` | 一般模型 `thinking:{type:"disabled"}`；`glm-5.3 / glm-5.4` 规则 → `thinking:{type:"enabled"}+reasoning_effort:"low"` | GLM-5.3/5.4 只能开启思考（`disabled` 会 400），支持 `low/high/max`；其他模型识图时关闭 |
| `qwen`（阿里百炼） | `enable_thinking:true` + `thinking_budget:1024` | `enable_thinking:false` | 百炼 OpenAI 兼容：`enable_thinking` 开关；`thinking_budget` 1–4096 映射 low 档；识图不思考 |
| `gemini` | `reasoning_effort:"low"` | `reasoning_effort:"minimal"` | OpenAI 兼容层映射 `thinking_level`；Gemini 不能彻底关闭思考，minimal 为最低 |
| `kimi`（月之暗面） | 默认 `reasoning_effort:"low"`；规则：`kimi-k3*` → `reasoning_effort:"low"`；`kimi-k2.7*` → `{}`；`kimi-k2*` → `thinking:{type:"enabled"}` | 默认 `thinking:{type:"disabled"}`；规则：`kimi-k3*` → `reasoning_effort:"low"`（无法关闭，取最低）；`kimi-k2.7*` → `{}`；`kimi-k2*` → `thinking:{type:"disabled"}` | K3 始终思考并支持 `reasoning_effort: low/high/max`（默认 max）；K2.6 用 `thinking.type` 开关；K2.7-code 两者都不支持 |
| `minimax` | `thinking:{type:"adaptive"}` + `reasoning_effort:"low"`；`MiniMax-M3` 规则 → `thinking:{type:"adaptive"}` | 默认 `thinking:{type:"adaptive"}` + `reasoning_effort:"low"`（M4/M3.1-Flash 无法关闭，取最低）；`MiniMax-M3` 规则 → `thinking:{type:"disabled"}` | M4 / M3.1-Flash 始终思考、`reasoning_effort` 最低 low（disabled 会 400）；M3 可关闭思考；请求字段用 `max_completion_tokens` |
| `mimo`（小米） | `thinking:{type:"enabled"}` + `reasoning_effort:"low"` | `thinking:{type:"disabled"}` | MiMo V2.6 原生全模态（支持图片输入）；深度思考默认开启，识图时必须 `disabled` 才不会把输出额度耗在思考上；请求字段用 `max_completion_tokens` |
| `xai`（Grok） | 默认 `reasoning_effort:"low"`；`grok-4.3*` → `low`；`grok-3*/grok-2*` → `{}` | 默认 `reasoning_effort:"low"`（Grok 4.5+ 无法关闭，取最低）；`grok-4.3*` → `reasoning_effort:"none"`；`grok-3*/grok-2*` → `{}` | Grok 4.5/4.6/4.7 支持 `reasoning_effort: low/medium/high/xhigh`（默认 high），不可彻底关闭 |
| `openai` | 默认 `reasoning_effort:"low"`；`gpt-4o / gpt-4.1 / gpt-4.5 / chatgpt-4o / o1-mini` 规则 → `{}` | 默认 `reasoning_effort:"low"`（推理模型最低档）；非推理模型规则 → `{}` | GPT-5 等推理模型支持 `reasoning_effort: low/medium/high`；请求字段用 `max_completion_tokens` |
| `anthropic`（Claude） | 默认 `thinking:{type:"adaptive"}` + `output_config:{effort:"low"}`；规则 `claude-3*` 与 `claude-*-4-0~4-5` → `thinking:{type:"enabled",budget_tokens:1024}` | `{}`（不传思考字段；Anthropic 默认不主动开启扩展思考） | 4.6+ 用 adaptive thinking + `output_config.effort`；旧模型用 `budget_tokens`（必须小于 `max_tokens`，本项目 4096/8192 足够） |
| `hunyuan`（腾讯混元） | `thinking:{type:"enabled"}` + `reasoning_effort:"low"` | `thinking:{type:"disabled"}` | 混元深度思考：`thinking.type` 开关 + `reasoning_effort` 档位 |
| `custom` | 不注入任何字段 | 不注入任何字段 | 自定义端点参数未知，避免因多余字段报错；仍发送 `temperature` |
| `ollama`（本机，仅桌面显示） | 不注入任何字段 | 不注入任何字段 | 走 Ollama 原生 `/api/chat`：`options.num_ctx=32768`、`think=false`（`ollamaThink`）、`options.num_predict=maxTokens`、`options.temperature`；识图图片转 `messages[].images` base64；调用前先 `POST /api/generate {model, keep_alive:"10m", options:{num_ctx:32768}}` 预载进 GPU/显存；`solveMaxTokens=16384` |

> 说明：`default` 档的目标是「识图/探测时尽量不思考」——支持关闭思考的厂商（Seed、DeepSeek、GLM 一般模型、千问、MiMo、混元、Kimi K2.6、MiniMax M3 等）直接 `disabled/false`；不能彻底关闭的始终思考模型（GLM-5.3/5.4、Kimi K3/K2.7、MiniMax M4/M3.1-Flash、Grok 4.5+、OpenAI 推理模型）取该厂商可用的最低档（`low`/`minimal`）或 `{}`，避免默认高档位在识图阶段把输出 token 耗光。`low` 档用于讲解与修复回灌，取最低思考档位。模型名特例写在 `thinking.rules`（正则 `match`）。另外 MiMo V2.6、Kimi K3、Qwen3.5+/Qwen4、Seed 2.x、MiniMax M4、DeepSeek V4 等全模态思考模型在 `modelFit.ts` 中归为「识图 + 推理」，不再误判成仅文字。

> 输出长度字段：MiMo、MiniMax、OpenAI 使用 `max_completion_tokens`（`providers.json` 的 `maxTokensField`），其余 OpenAI 兼容厂商与 Anthropic 使用 `max_tokens`。MiMo 的 `max_completion_tokens` 同时限制思考+回答，若设置过小会出现 `finish_reason=length` 且 `content` 为空。
>
> 输出额度：识图（`recognize`）与探测（`probeText`）按各自固定值发送；讲解/修复（`solveProblem`）使用 `ProviderDef.solveMaxTokens`（缺省 8192，**DeepSeek=65536**、MiMo=32768、OpenAI=16384）。**DeepSeek 的 `max_tokens` 同时限制思维链 + 最终回答**（官方默认：非思考 8K、思考 64K）；之前讲解显式传 8192，思考过程把额度吃光，出现 `finish_reason=length` 且 `content` 为空；改为 65536（等于思考默认 64K）。MiMo V2.6 的 `max_completion_tokens` 默认 131072，识图关闭思考时 8192 足够，讲解开启思考时 32768 可容纳思考过程 + 1–3 份解法 JSON；若仍出现 `finish_reason=length` 且无最终回答，可在 `providers.json` 继续调大 `solveMaxTokens`。

## 3. 请求体合并示例

- 识图（`recognize` → `thinking:'default'`，以 MiMo 为例）：
  ```json
  { "model": "mimo-v2.6-flash", "stream": false, "max_completion_tokens": 8192, "thinking": { "type": "disabled" }, "messages": [...] }
  ```
  （Anthropic 一般模型 / 无法关闭的始终思考模型按各自 default 配置；预设厂商均不发送 `temperature`）
- 讲解（`solveProblem` / 修复 → `thinking:'low'`，以智谱 GLM 为例）：
  ```json
  { "model": "glm-5.3", "stream": false, "max_tokens": 8192, "thinking": { "type": "enabled" }, "reasoning_effort": "low", "messages": [...] }
  ```
- 阿里千问 low：
  ```json
  { "model": "qwen4-max", "stream": false, "max_tokens": 8192, "enable_thinking": true, "thinking_budget": 1024, "messages": [...] }
  ```
- Anthropic 新模型 low：`{ "thinking": { "type": "adaptive" }, "output_config": { "effort": "low" } }`（不传 `temperature`）；旧 4.5 模型：`{ "thinking": { "type": "enabled", "budget_tokens": 1024 } }`。

## 4. 文档来源（2026-12-20 查阅）

- 火山方舟：<https://docs.volcengine.com/docs/ark/deep-thinking>、<https://docs.volcengine.com/docs/82379/2662855>
- DeepSeek：<https://api-docs.deepseek.com/zh-cn/guides/thinking_mode>
- 智谱 GLM-5.3：<https://docs.bigmodel.cn/cn/guide/models/text/glm-5.3>
- 阿里云百炼深度思考：<https://help.aliyun.com/zh/model-studio/deep-thinking>、<https://help.aliyun.com/zh/model-studio/qwen-api-via-openai-chat-completions>
- Google Gemini OpenAI 兼容：<https://ai.google.dev/gemini-api/docs/openai>
- Kimi 模型参数参考：<https://platform.kimi.com/docs/api/models-overview>
- MiniMax OpenAI SDK：<https://platform.minimax.cn/docs/api-reference/text-openai-api>
- 小米 MiMo Deep Thinking：<https://mimo.mi.com/docs/en-US/quick-start/usage-guide/text-generation/deep-thinking>
- xAI Reasoning：<https://docs.x.ai/developers/model-capabilities/text/reasoning>
- OpenAI Reasoning：<https://platform.openai.com/docs/guides/reasoning>
- Anthropic Extended thinking / Effort：<https://platform.claude.com/docs/en/build-with-claude/extended-thinking>、<https://platform.claude.com/docs/en/build-with-claude/effort>
- 腾讯混元（TokenHub 深度思考）：<https://intl.cloud.tencent.com/zh/document/product/1300/80637>

> 这些厂商文档与模型代际变化很快；如果某个模型报「不支持的参数」或行为与上表不符，优先在 `providers.json` 对应厂商的 `thinking.rules` 加一条模型特例，并补 `scripts/selftest.ts` 的 `[10]`。
