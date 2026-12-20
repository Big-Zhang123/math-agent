# 厂商浏览器直连实测矩阵（2026-12-20 开发机历史记录）

> **注意：这份记录只说明 2026-12-20 在开发机（单网络、单浏览器）上的探测结果，界面不显示、也不用于限制随缘池、默认厂商或任何厂商。**
> 不同人的网络 / 浏览器 / 代理环境结果可能不同；现在 App 的厂商选择只写厂商名称，连通性与模型是否可用由用户填完 Key 后当场「拉取模型列表」或「测试连接」验证。

> 实测日期：2026-12-20 ｜ 浏览器：Microsoft Edge 159.0.4402.55（headless=new，Windows）
> 页面来源：`file:///…/dist/index.html`（`Origin: null`，`window.isSecureContext === true`）｜ 网络：本机所在网络（中国大陆）
> 工具：`scripts/e2e-edge.mjs` 同款 CDP 驱动；探测脚本见下文「复测方法」。

## 测了什么、没测什么

- **测了（CORS / 网络层）**：在 `file://` 页面里用 `fetch` 以 **CORS 模式** 请求各厂商 `GET {baseUrl}/models`，带一个**明显无效的测试 Key**，只观察浏览器能否读到响应（能读到 `401` 就说明跨域放行 + 网络可达）。同时用 `mode: 'no-cors'` 的 GET 区分「网络不通」和「网络通但跨域被拦」。
- **没测（需要真实 Key 与额度）**：`POST /chat/completions`（Anthropic 为 `/messages`）的真实调用、识图模型能力、流式、限速与免费额度大小。`vision` 一栏因此全部保持 `unknown`。
- `browserCorsHttps` 未单独实测（需要 HTTPS 页面环境），仍为 `unknown`。按浏览器同源策略，CORS 结果通常与页面是 `file://` 还是 `https://` 无关，但未验证。

请求头（与 `src/ai/client.ts` 中 `headersFor` 一致）：

- OpenAI 兼容：`Authorization: Bearer sk-invalid-probe-key`
- Anthropic：`x-api-key: sk-ant-invalid-probe`、`anthropic-version: 2023-06-01`、`anthropic-dangerous-direct-browser-access: true`

## 结果

| 厂商 id | 显示名 | no-cors 可达 | CORS 读取 `/models` | `browserCorsFile` | 说明 |
|---|---|---|---|---|---|
| `glm` | 智谱 GLM | ✅ | ✅ `401` JSON | true | 当时可直连 |
| `qwen` | 阿里千问（百炼） | ✅ | ✅ `401` JSON | true | 当时可直连 |
| `deepseek` | DeepSeek | ✅ | ✅ `401` JSON | **true** | 可直连 |
| `kimi` | Kimi（月之暗面） | ✅ | ✅ `401` JSON | **true** | 可直连 |
| `minimax` | MiniMax | ✅ | ✅ `401` JSON | **true** | 可直连 |
| `mimo` | 小米 MiMo | ✅ | ✅ `401` JSON | **true** | 可直连 |
| `seed` | 豆包 / Seed（火山方舟） | ✅（18 ms） | ❌ `TypeError: Failed to fetch`（16 ms） | false | 当时网络通但跨域被拦 |
| `anthropic` | Anthropic（Claude） | ✅ | ❌ `TypeError`（`/models`；带 dangerous 头） | **false** | `/messages` 未验证，可能单独放行；不要当成必然可用 |
| `hunyuan` | 腾讯混元 | ✅（约 1 s） | ❌ `TypeError: Failed to fetch` | **false** | 跨域被拦 |
| `gemini` | Google Gemini | ❌ 超时（7–9 s） | ❌ 超时 | unknown | 本机网络连不通，无法判断跨域 |
| `openai` | OpenAI（ChatGPT） | ❌ 超时 | ❌ 超时 | unknown | 本机网络连不通，无法判断跨域 |
| `xai` | xAI Grok | ❌ 超时 | ❌ 超时 | unknown | 本机网络连不通，无法判断跨域 |
| `custom` | 自定义厂商 | — | — | unknown | 取决于用户填写的端点 |

当时的临时改动（**已撤回**）：曾把 `freeQuota.pool` 改为 `["glm","qwen"]`、默认厂商改为 `glm`、在厂商卡片上显示「可直连 / 直连受限」标签并把 `browserCorsFile` 回填到 `providers.json`。

现在的口径（2026-12-20 更新）：

- 厂商选择界面**只写厂商名称**，不显示本机实测 / 可直连 / 直连受限 / 网络结论；`providers.json` 已删除 `browserCorsFile`、`browserCorsHttps`、`freeTierHint`、`hint`、`vision` 字段。
- `freeQuota.pool` 恢复为 `["seed","glm","qwen","gemini"]`，默认厂商恢复为 `seed`；随缘选厂逻辑不变（洗牌、有 Key 才 probe、失败换下一家并缓存 24h、`lastGoodProvider` 优先）。
- 这张表只是 **2026-12-20 单网络、单浏览器** 的历史记录，不是厂商永久承诺；用户填完 Key 后点「拉取模型列表」或「测试连接」会当场验证，并能看到哪些模型支持本 Agent、哪些不支持。
- 复测只用于个人排查，不需要把结果写回界面或 `providers.json`。

## 复测方法

1. 启动带调试端口的 Edge（headless 即可）：

   ```powershell
   & "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --headless=new --disable-gpu --no-first-run `
     --remote-debugging-port=9333 --remote-allow-origins=* --user-data-dir="D:\AI工作区\数学解题Agent\.tmp\edge-cors" about:blank
   ```

2. 在 Node 里连 `http://127.0.0.1:9333`：新建标签打开 `file:///…/dist/index.html`，在页面里 `Runtime.evaluate` 执行（要点）：

   ```js
   // 对每个厂商的 {baseUrl}/models 各发一次：
   await fetch(url, { method: 'GET', mode: 'cors', headers: { Authorization: 'Bearer sk-invalid-probe-key' } })
     .then(async r => ({ kind: 'http', status: r.status, body: (await r.text()).slice(0, 120) }))
     .catch(e => ({ kind: 'fail', name: e.name }));           // TypeError = 跨域被拦或网络层失败
   await fetch(url, { method: 'no-cors', cache: 'no-store' })
     .then(() => ({ reachable: true })).catch(() => ({ reachable: false })); // opaque 成功 = 网络可达
   ```

   Anthropic 换成 `x-api-key` + `anthropic-version` + `anthropic-dangerous-direct-browser-access` 三个头。
   `http` 且状态为 `401/403` → 跨域放行；`TypeError` 且 `no-cors` 成功 → 跨域被拦；两者都超时/失败 → 网络不通，无法判断。

3. 复测结果只供个人参考；不要写回界面或 `src/data/providers.json`（界面只写厂商名称，模型是否可用由用户拉取模型和测试连接当场验证）。
