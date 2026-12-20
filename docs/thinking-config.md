# 思考档位（Thinking）配置说明

> 查阅日期：2026-12-20（以各厂商当日文档为准；模型/接口更新时请修改 `src/data/providers.json` 的 `thinking`）
> 配置文件：`src/data/providers.json` 每个厂商的 `thinking`；请求合并：`src/ai/client.ts` 的 `thinkingFields()`；调用点：`src/ai/pipeline.ts`。

## 1. 两个档位怎么用

| 档位 | 含义 | 用在哪些请求 |
|---|---|---|
| `low` | **按厂商文档显式开启最低档思考**：把该厂商 `thinking.low` 里的字段合并进请求体（如 `thinking:{type:"enabled"} + reasoning_effort:"low"`） | 讲解脚本生成 `solveProblem`（首次生成 + 校验失败后的修复回灌） |
| `default` | **不传任何思考/推理档位字段**，沿用厂商与模型的默认行为（`thinking.default` 通常为 `{}`） | 最开始的识图 `recognize`、连通性探测 `probeText` |

- `chat()` 的 `thinking` 缺省是 `default`。
- 预设厂商只要在 `providers.json` 里配置了 `thinking`，请求就**不再发送 `temperature`**（不少思考模型固定 `temperature=1`，传入其他值可能报错或被忽略；自定义厂商未配 `thinking`，仍按原逻辑传 `temperature`）。
- 请求日志会打印 `[math-agent] AI 请求 { provider, model, url, thinking, thinkFields }`，可在浏览器控制台核对实际合并了哪些字段。

## 2. 各厂商配置（写进 `providers.json`）

| 厂商 id | `low`（该开思考时 → 最低档） | `default`（识图时 → 默认档） | 依据/备注 |
|---|---|---|---|
| `seed`（豆包/火山方舟） | `thinking:{type:"enabled"}` + `reasoning_effort:"low"` | `{}` | 方舟 Chat API：`thinking.type` 控制开关，`reasoning_effort` 支持 `none/minimal/low/medium/high/...`（默认 high） |
| `deepseek` | `thinking:{type:"enabled"}` + `reasoning_effort:"low"` | `{}` | DeepSeek 思考模式：默认开启、effort 默认 high；`minimal/low → low` 档 |
| `glm`（智谱） | `thinking:{type:"enabled"}` + `reasoning_effort:"low"` | `{}` | GLM-5.3/5.4 只能开启思考（`disabled` 会 400），支持 `low/high/max`（默认 max） |
| `qwen`（阿里百炼） | `enable_thinking:true` + `thinking_budget:1024` | `{}` | 百炼 OpenAI 兼容：`enable_thinking` 开关；`thinking_budget` 1–4096 映射为 low 档 |
| `gemini` | `reasoning_effort:"low"` | `{}` | Gemini OpenAI 兼容层：`reasoning_effort` 映射到 `thinking_level`（low） |
| `kimi`（月之暗面） | 默认：`reasoning_effort:"low"`；规则：`kimi-k2.7*` → `{}`；`kimi-k2*` → `thinking:{type:"enabled"}` | `{}` | K3 系列不支持 `thinking` 字段、用 `reasoning_effort: low/high/max`（默认 max）；K2.6 用 `thinking.type` 开关；K2.7-code 始终思考、不支持这两个参数 |
| `minimax` | `thinking:{type:"adaptive"}` + `reasoning_effort:"low"` | `{}` | M4 / M3.1-Flash 始终思考，`reasoning_effort` 支持 `low/medium/high/xhigh/max`（默认 max）；M3 忽略 effort |
| `mimo`（小米） | `thinking:{type:"enabled"}` + `reasoning_effort:"low"` | `{}` | MiMo V2.6：`thinking.type` 开关；新版支持顶层 `reasoning_effort: none/low/medium/high`；思考时 temperature 会被强制为 1 |
| `xai`（Grok） | 默认：`reasoning_effort:"low"`；规则：`grok-3* / grok-2*` → `{}` | `{}` | Grok 4.5/4.6/4.7 支持 `reasoning_effort: low/medium/high/xhigh`（默认 high），不可彻底关闭 |
| `openai` | 默认：`reasoning_effort:"low"`；规则：`gpt-4o / gpt-4.1 / gpt-4.5 / chatgpt-4o / o1-mini` → `{}` | `{}` | GPT-5 等推理模型支持 `reasoning_effort: low/medium/high`；非推理模型不支持该参数 |
| `anthropic`（Claude） | 默认：`thinking:{type:"adaptive"}` + `output_config:{effort:"low"}`；规则：`claude-3*` 与 `claude-*-4-0~4-5` → `thinking:{type:"enabled",budget_tokens:1024}` | `{}` | 4.6+ 用 adaptive thinking + `output_config.effort`；旧模型用 `budget_tokens`（`budget_tokens` 必须小于 `max_tokens`，本项目 4096/8192 足够） |
| `hunyuan`（腾讯混元） | `thinking:{type:"enabled"}` + `reasoning_effort:"low"` | `{}` | 混元深度思考：`thinking.type` 开关 + `reasoning_effort` 档位 |
| `custom` | 不注入任何字段 | 不注入任何字段 | 自定义端点参数未知，避免因多余字段报错；仍发送 `temperature` |

> 说明：`default` 档不是「强制关闭思考」——对于始终思考的模型（如 GLM-5.3、Kimi K3、MiniMax M4），不传思考参数时厂商仍会按自己的默认档位思考；如果需要显式关闭/降低，可在对应厂商的 `thinking.default` 里改成文档支持的字段。`low` 档只对支持该档位参数的模型有意义，模型名特例写在 `thinking.rules`（正则 `match`）。

## 3. 请求体合并示例

- 识图（`recognize` → `thinking:'default'`）：
  ```json
  { "model": "glm-4.6v", "stream": false, "max_tokens": 8192, "messages": [...] }
  ```
  （无 `thinking`、无 `reasoning_effort`、无 `temperature`）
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
