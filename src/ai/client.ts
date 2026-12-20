import type { ProviderDef, ProviderThinkingRule } from '../contracts';

export type ContentPart = { type: 'text'; text: string } | { type: 'image'; dataUrl: string };
export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string | ContentPart[]; }
export interface ChatResult { ok: boolean; text: string; usage?: { input?: number; output?: number }; error?: AiError; }
export interface AiError { code: 'CORS' | 'HTTP' | 'TIMEOUT' | 'ABORT' | 'PARSE' | 'EMPTY'; status?: number; message: string; hint: string; }

const ERROR_HINT: Record<string, string> = {
  CORS: '浏览器没能连上该厂商的接口（可能是厂商不允许网页跨域、当前网络不通，或 Base URL 写错）。请核对 Base URL 后重试、换网络或换一家厂商。',
  TIMEOUT: '请求超时。网络可能不稳定，或该厂商响应太慢，请重试或换一家。',
  ABORT: '已取消本次请求。',
};

export function classifyError(e: unknown): AiError {
  const err = e as { name?: string; message?: string };
  if (err?.name === 'AbortError') return { code: 'ABORT', message: 'aborted', hint: ERROR_HINT.ABORT };
  if (err?.name === 'TimeoutError') return { code: 'TIMEOUT', message: 'timeout', hint: ERROR_HINT.TIMEOUT };
  if (e instanceof TypeError) return { code: 'CORS', message: err?.message || 'Failed to fetch', hint: ERROR_HINT.CORS };
  return { code: 'HTTP', message: err?.message || String(e), hint: '请求失败，请重试。' };
}

export function httpError(status: number): AiError {
  if (status === 401 || status === 403) return { code: 'HTTP', status, message: `HTTP ${status}`, hint: 'API Key 无效或没有权限：请到设置里检查/更换 Key，或到厂商控制台确认该 Key 已启用。' };
  if (status === 402) return { code: 'HTTP', status, message: `HTTP ${status}`, hint: '余额/免费额度已用完：请到厂商控制台看剩余额度，或换一家有免费额度的厂商。' };
  if (status === 429) return { code: 'HTTP', status, message: `HTTP ${status}`, hint: '请求太频繁或免费额度今日用完（限速）：请稍后再试，或换一家厂商。' };
  if (status === 404) return { code: 'HTTP', status, message: `HTTP ${status}`, hint: '模型名或接入点不存在：请到设置里刷新模型列表或核对模型名。' };
  return { code: 'HTTP', status, message: `HTTP ${status}`, hint: '厂商返回错误，请稍后重试。' };
}

function headersFor(p: ProviderDef, apiKey: string): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json', ...(p.extraHeaders ?? {}) };
  if (p.protocol === 'anthropic') {
    h['x-api-key'] = apiKey;
    h['anthropic-version'] = h['anthropic-version'] ?? '2023-06-01';
    h['anthropic-dangerous-direct-browser-access'] = 'true';
  } else if (apiKey) {
    h['Authorization'] = `Bearer ${apiKey}`;
  }
  return h;
}

/** 本机 Ollama 连不上时的专用提示（不经过任何服务器，浏览器直接访问本机端口）。 */
function localHint(provider: ProviderDef, base: string, e: AiError): AiError {
  if (!provider.noKey) return e;
  if (e.code === 'CORS' || e.code === 'TIMEOUT') {
    return {
      ...e,
      hint: `连不上本机 Ollama（${base}）。请按顺序检查：① 已安装并启动 Ollama（托盘有图标，或命令行运行 ollama serve），且已拉取模型（ollama pull 模型名）；② 直接双击打开的 HTML 页面（file://）要让 Ollama 放行本机跨域：先设置环境变量 OLLAMA_ORIGINS=* 再完全退出并重新打开 Ollama（Windows 在 PowerShell 运行：[Environment]::SetEnvironmentVariable("OLLAMA_ORIGINS","*","User") 然后从托盘退出 Ollama 再打开；macOS 运行 launchctl setenv OLLAMA_ORIGINS "*" 后重启 Ollama；Linux 用 OLLAMA_ORIGINS=* ollama serve 或在 systemd 服务里加 Environment="OLLAMA_ORIGINS=*" 后重启服务）；③ 回到这里点「重新连接本机」或「测试连接」。`,
    };
  }
  return e;
}

/** 解析 Ollama 的根地址：去掉末尾的 /v1（OpenAI 兼容前缀）。 */
export function ollamaRoot(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '').replace(/\/v1$/i, '');
}

/**
 * 把本机 Ollama 模型预载进显存（GPU/内存）：POST /api/generate，只带 model + keep_alive、不带 prompt。
 * Ollama 收到后会加载模型并驻留 keep_alive 指定的时间；失败不抛出（后续 chat 请求会给出具体错误）。
 */
export async function preloadModel(o: { provider: ProviderDef; apiKey?: string; baseUrl?: string; model: string; signal?: AbortSignal }): Promise<{ ok: boolean; ms: number; error?: string }> {
  if (!o.provider.autoPreload || !o.model) return { ok: false, ms: 0, error: 'skip' };
  const root = ollamaRoot(o.baseUrl || o.provider.baseUrl);
  const url = `${root}/api/generate`;
  const keepAlive = o.provider.keepAlive || '10m';
  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(new DOMException('timeout', 'TimeoutError')), 300000);
  const onAbort = () => ctrl.abort();
  o.signal?.addEventListener('abort', onAbort);
  const t0 = performance.now();
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(o.apiKey ? { Authorization: `Bearer ${o.apiKey}` } : {}) },
      body: JSON.stringify({ model: o.model, keep_alive: keepAlive, options: { num_ctx: o.provider.ollamaContext ?? 32768 } }),
      signal: ctrl.signal,
    });
    const ms = Math.round(performance.now() - t0);
    if (!res.ok) {
      let detail = '';
      try { detail = (await res.text()).slice(0, 200); } catch { /* ignore */ }
      console.warn('[math-agent] Ollama 预载失败', { url, model: o.model, status: res.status, detail });
      return { ok: false, ms, error: `HTTP ${res.status} ${detail}`.trim() };
    }
    try { await res.text(); } catch { /* ignore */ }
    console.info('[math-agent] Ollama 模型已预载到 GPU', { url, model: o.model, keepAlive, ms });
    return { ok: true, ms };
  } catch (e) {
    const ms = Math.round(performance.now() - t0);
    console.warn('[math-agent] Ollama 预载失败', { url, model: o.model, ms, message: (e as { message?: string })?.message || String(e) });
    return { ok: false, ms, error: (e as { message?: string })?.message || String(e) };
  } finally {
    clearTimeout(timeout);
    o.signal?.removeEventListener('abort', onAbort);
  }
}

function toOpenAIContent(content: string | ContentPart[]) {
  if (typeof content === 'string') return content;
  return content.map(part => part.type === 'text'
    ? { type: 'text', text: part.text }
    : { type: 'image_url', image_url: { url: part.dataUrl } });
}

/** Ollama 原生 /api/chat 消息格式：图片放 images: [base64]，文本拼成 content。 */
function toOllamaMessages(messages: ChatMessage[]) {
  return messages.map(m => {
    if (typeof m.content === 'string') return { role: m.role, content: m.content };
    const texts: string[] = []; const images: string[] = [];
    for (const p of m.content) {
      if (p.type === 'text') texts.push(p.text);
      else { const mm = /^data:[^;]+;base64,(.*)$/.exec(p.dataUrl); if (mm) images.push(mm[1]); }
    }
    return { role: m.role, content: texts.join('\n'), ...(images.length ? { images } : {}) };
  });
}

function toAnthropicContent(content: string | ContentPart[]) {
  if (typeof content === 'string') return content;
  return content.map(part => {
    if (part.type === 'text') return { type: 'text', text: part.text };
    const m = /^data:([^;]+);base64,(.*)$/.exec(part.dataUrl);
    return m
      ? { type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } }
      : { type: 'text', text: '[图片无法解析]' };
  });
}

export interface ChatOpts {
  provider: ProviderDef; apiKey: string; baseUrl?: string; model: string;
  messages: ChatMessage[]; maxTokens?: number; temperature?: number;
  timeoutMs?: number; signal?: AbortSignal;
  /** 思考档位：'low'=按厂商配置显式开最低档思考（讲解/修复用）；'default'=不传思考参数，沿用模型默认（识图/探测用）。缺省为 'default'。 */
  thinking?: ThinkingLevel;
}
export type ThinkingLevel = 'low' | 'default';

/** 按厂商配置 + 模型名特例，取出该档位要合并进请求体的字段。 */
export function thinkingFields(provider: ProviderDef, model: string, level: ThinkingLevel): Record<string, unknown> {
  const t = provider.thinking;
  if (!t) return {};
  let rule: ProviderThinkingRule | undefined;
  for (const r of t.rules ?? []) {
    try { if (new RegExp(r.match, 'i').test(model)) { rule = r; break; } } catch { /* 忽略坏正则 */ }
  }
  if (rule) {
    if (level === 'low') return rule.low ?? t.low ?? {};
    return rule.default ?? t.default ?? {};
  }
  return level === 'low' ? (t.low ?? {}) : (t.default ?? {});
}

function shortJson(v: unknown, max = 300): string {
  try { return JSON.stringify(v).slice(0, max); } catch { return String(v).slice(0, max); }
}

/** 少数厂商/网关无视 stream:false，仍以 SSE（data: {...}）返回；把分片拼成与普通响应相同的结构。 */
function parseSseBody(raw: string): any | null {
  let content = '', reasoning = '', finish: string | undefined, usage: any, seen = false;
  for (const line of raw.split(/\r?\n/)) {
    const m = /^data:\s?(.*)$/.exec(line.trim());
    if (!m) continue;
    const payload = m[1].trim();
    if (!payload || payload === '[DONE]') continue;
    try {
      const j = JSON.parse(payload);
      if (j?.error) return { error: j.error };
      seen = true;
      const c = j.choices?.[0];
      const d = c?.delta ?? c?.message ?? {};
      if (typeof d.content === 'string') content += d.content;
      else if (Array.isArray(d.content)) content += d.content.map((p: { text?: string } | string) => typeof p === 'string' ? p : (p?.text ?? '')).join('');
      if (typeof d.reasoning_content === 'string') reasoning += d.reasoning_content;
      if (c?.finish_reason) finish = c.finish_reason;
      if (j.usage) usage = j.usage;
    } catch { /* 跳过坏分片 */ }
  }
  if (!seen) return null;
  return { choices: [{ message: { role: 'assistant', content, reasoning_content: reasoning }, finish_reason: finish }], usage };
}

export async function chat(o: ChatOpts): Promise<ChatResult> {
  const base = (o.baseUrl || o.provider.baseUrl).replace(/\/+$/, '');
  const useOllamaNative = o.provider.nativeApi === 'ollama';
  const url = useOllamaNative ? `${ollamaRoot(base)}/api/chat` : o.provider.protocol === 'anthropic' ? `${base}/messages` : `${base}/chat/completions`;
  const thinkingLevel: ThinkingLevel = o.thinking ?? 'default';
  const thinkFields = thinkingFields(o.provider, o.model, thinkingLevel);
  // 预设厂商的思考模型很多固定/不支持 temperature（传入可能 400）；厂商配置了 thinking 时默认不发送 temperature
  const omitTemp = !!o.provider.thinking;
  console.info('[math-agent] AI 请求', { provider: o.provider.id, model: o.model, url, thinking: thinkingLevel, thinkFields });
  let body: Record<string, unknown>;
  if (useOllamaNative) {
    // 走 Ollama 原生接口：可指定 options.num_ctx（大上下文，避免长讲解被截断）与 think（关闭思考模型的思考过程）
    body = {
      model: o.model, stream: false,
      messages: toOllamaMessages(o.messages),
      ...(o.provider.ollamaThink !== undefined ? { think: o.provider.ollamaThink } : {}),
      options: {
        num_ctx: o.provider.ollamaContext ?? 32768,
        ...(omitTemp ? {} : { temperature: o.temperature ?? 0.2 }),
        num_predict: o.maxTokens ?? 4096,
      },
    };
  } else if (o.provider.protocol === 'anthropic') {
    const sys = o.messages.filter(m => m.role === 'system').map(m => typeof m.content === 'string' ? m.content : '').join('\n\n');
    body = {
      model: o.model, max_tokens: o.maxTokens ?? 4096,
      ...(omitTemp ? {} : { temperature: o.temperature ?? 0.2 }),
      system: sys || undefined,
      messages: o.messages.filter(m => m.role !== 'system').map(m => ({ role: m.role, content: toAnthropicContent(m.content) })),
      ...thinkFields,
    };
  } else {
    const maxField = o.provider.maxTokensField ?? 'max_tokens';
    body = {
      model: o.model, stream: false,
      ...(omitTemp ? {} : { temperature: o.temperature ?? 0.2 }),
      [maxField]: o.maxTokens ?? 4096,
      messages: o.messages.map(m => ({ role: m.role, content: toOpenAIContent(m.content) })),
      ...thinkFields,
    };
  }

  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(new DOMException('timeout', 'TimeoutError')), o.timeoutMs ?? 120000);
  const onAbort = () => ctrl.abort();
  o.signal?.addEventListener('abort', onAbort);
  try {
    const res = await fetch(url, { method: 'POST', headers: headersFor(o.provider, o.apiKey), body: JSON.stringify(body), signal: ctrl.signal });
    if (!res.ok) {
      let detail = '';
      try { detail = (await res.text()).slice(0, 300); } catch { /* ignore */ }
      const e = httpError(res.status);
      if (detail) e.message += ` — ${detail}`;
      console.warn('[math-agent] AI 请求失败', { provider: o.provider.id, model: o.model, status: res.status, detail: detail.slice(0, 200) });
      return { ok: false, text: '', error: e };
    }
    const t0 = performance.now();
    const contentType = res.headers.get('content-type') ?? '';
    let rawBody = '';
    try { rawBody = await res.text(); }
    catch (e) {
      // 读取响应体时失败（超时/被取消/连接中断）：不能吞掉，否则会被误报成“不是合法 JSON”
      const ce = classifyError(e);
      if (ce.code === 'CORS') ce.hint = '读取厂商响应时网络中断（可能响应过大、连接超时或不稳定）。请重试或换一家厂商。';
      console.warn('[math-agent] 读取响应体失败', { provider: o.provider.id, model: o.model, status: res.status, code: ce.code, message: ce.message });
      return { ok: false, text: '', error: ce };
    }
    const cleanedBody = rawBody.replace(/^\uFEFF/, '');
    let data: any;
    try { data = JSON.parse(cleanedBody); }
    catch {
      // 有的网关/厂商无视 stream:false 仍返回 SSE，先尝试按 SSE 组装
      const sse = (/text\/event-stream/i.test(contentType) || /^\s*data:/.test(cleanedBody)) ? parseSseBody(cleanedBody) : null;
      if (sse) {
        data = sse;
        console.info('[math-agent] 厂商返回了 SSE 流，已自动组装为完整响应', { provider: o.provider.id, model: o.model, bytes: rawBody.length, ms: Math.round(performance.now() - t0) });
      } else {
        const snippet = cleanedBody.replace(/\s+/g, ' ').trim().slice(0, 160) || '(空响应体)';
        console.warn('[math-agent] 厂商返回的不是 JSON', { provider: o.provider.id, model: o.model, url, status: res.status, contentType, bytes: rawBody.length, ms: Math.round(performance.now() - t0), snippet: cleanedBody.slice(0, 400) });
        return {
          ok: false, text: '',
          error: {
            code: 'PARSE',
            message: `response is not json (HTTP ${res.status}${contentType ? ', ' + contentType : ''}, ${rawBody.length} bytes)`,
            hint: `厂商返回的不是合法 JSON（HTTP ${res.status}，${contentType || '无 Content-Type'}，${rawBody.length} 字节）：${snippet}。可能 Base URL 写错、被网关/代理拦截，或接口不兼容；请检查 Base URL 或换一家厂商。`,
          },
        };
      }
    }
    // 少数厂商/中转会在 HTTP 200 的响应体里放 error 字段，这里也当成失败处理
    if (data?.error) {
      const em = data.error?.message || data.error?.code || shortJson(data.error, 180);
      const status = Number(data.error?.code ?? data.error?.status) || undefined;
      const he = httpError(status ?? 500);
      he.message = `HTTP 200（响应体内报错） — ${shortJson(data.error, 220)}`;
      he.hint = `厂商报错：${String(em).slice(0, 160)}。请检查 API Key / 模型名 / Base URL，或换一个模型。`;
      console.warn('[math-agent] 厂商响应体内报错', { provider: o.provider.id, model: o.model, error: data.error });
      return { ok: false, text: '', error: he };
    }
    let text = '';
    let usage: ChatResult['usage'];
    let finishReason: string | undefined;
    let reasoningLen = 0;
    let messageKeys: string[] = [];
    if (useOllamaNative) {
      const msg = data.message ?? {};
      text = typeof msg.content === 'string' ? msg.content : '';
      reasoningLen = typeof msg.thinking === 'string' ? msg.thinking.length : 0;
      finishReason = data.done_reason ?? (data.done ? 'stop' : undefined);
      usage = { input: data.prompt_eval_count, output: data.eval_count };
    } else if (o.provider.protocol === 'anthropic') {
      text = (data.content ?? []).filter((b: { type: string }) => b.type === 'text').map((b: { text: string }) => b.text).join('');
      usage = { input: data.usage?.input_tokens, output: data.usage?.output_tokens };
      finishReason = data.stop_reason;
      reasoningLen = (data.content ?? []).filter((b: { type: string }) => b.type === 'thinking').map((b: { thinking?: string }) => b.thinking ?? '').join('').length;
    } else {
      const choice = data.choices?.[0];
      const msg = choice?.message;
      messageKeys = msg && typeof msg === 'object' ? Object.keys(msg) : [];
      finishReason = choice?.finish_reason;
      if (typeof msg?.content === 'string') text = msg.content;
      else if (Array.isArray(msg?.content)) text = msg.content.map((p: { text?: string; content?: string } | string) => typeof p === 'string' ? p : (p?.text ?? p?.content ?? '')).join('');
      else if (typeof choice?.text === 'string') text = choice.text; // 兼容旧版 completions 返回格式
      else if (typeof data.output_text === 'string') text = data.output_text;
      const reasoning = typeof msg?.reasoning_content === 'string' ? msg.reasoning_content : (typeof msg?.reasoning === 'string' ? msg.reasoning : '');
      reasoningLen = reasoning.length;
      usage = { input: data.usage?.prompt_tokens, output: data.usage?.completion_tokens };
    }
    if (text.trim()) return { ok: true, text, usage };

    // 空内容：把响应结构写入控制台，并在提示里区分常见原因
    console.warn('[math-agent] 模型返回空内容', {
      provider: o.provider.id, model: o.model, url, finishReason, usage,
      reasoningLen, messageKeys,
      responseKeys: data && typeof data === 'object' ? Object.keys(data) : [],
      choiceKeys: data?.choices?.[0] && typeof data.choices[0] === 'object' ? Object.keys(data.choices[0]) : [],
      snippet: shortJson(data, 400),
    });
    let hint = '厂商返回了空内容，请重试或换一个模型。';
    if (reasoningLen > 0) {
      hint = `模型只返回了思考过程，没有给出最终回答${finishReason === 'length' ? '（输出 token 已用完）' : ''}。这是思考模型的常见问题：输出上限同时限制“思考过程 + 最终回答”（如 DeepSeek 的 max_tokens、MiMo 的 max_completion_tokens），思考太长就会把额度耗光。请重试、换一个非思考模型，或调大该厂商的输出上限。`;
    } else if (finishReason === 'length' || finishReason === 'max_tokens') {
      hint = '厂商返回了空内容：输出 token 达到上限（finish_reason=length）。请重试或换一个模型。';
    } else if (finishReason === 'content_filter' || finishReason === 'refusal') {
      hint = `厂商返回了空内容：被厂商的安全审核/拒答拦截（finish_reason=${finishReason}）。请换一张更清晰规范的题图，或换一个模型。`;
    } else if (!data?.choices?.length && o.provider.protocol !== 'anthropic') {
      hint = '厂商返回了空内容：响应里没有 choices（该模型可能不支持当前接口或图片输入，或 Base URL 指向了不兼容的端点）。请核对模型与 Base URL。';
    } else {
      hint += `（finish_reason=${finishReason ?? 'null'}，模型 ${o.model}；详细响应已打印到浏览器控制台）`;
    }
    return { ok: false, text: '', error: { code: 'EMPTY', message: 'empty response', hint } };
  } catch (e) {
    return { ok: false, text: '', error: localHint(o.provider, base, classifyError(e)) };
  } finally {
    clearTimeout(timeout);
    o.signal?.removeEventListener('abort', onAbort);
  }
}

export async function listModels(provider: ProviderDef, apiKey: string, baseUrl?: string): Promise<{ ok: boolean; models: string[]; error?: AiError }> {
  const base = (baseUrl || provider.baseUrl).replace(/\/+$/, '');
  const path = provider.modelsEndpoint ?? '/models';
  const url = `${base}${path.startsWith('/') ? path : '/' + path}`;
  try {
    const res = await fetch(url, { method: 'GET', headers: headersFor(provider, apiKey) });
    if (!res.ok) return { ok: false, models: [], error: httpError(res.status) };
    const data = await res.json();
    const arr: Array<{ id?: string; name?: string }> = data.data ?? data.models ?? [];
    const models = arr.map(x => x.id ?? x.name ?? '').filter(Boolean);
    return { ok: true, models };
  } catch (e) {
    return { ok: false, models: [], error: localHint(provider, base, classifyError(e)) };
  }
}

export async function probeText(provider: ProviderDef, apiKey: string, model: string, baseUrl?: string, timeoutMs = 15000): Promise<{ ok: true; ms: number } | { ok: false; error: AiError }> {
  const t0 = performance.now();
  // 本机 Ollama：测试连接前先预载模型（冷启动可能要几十秒），超时放宽到 5 分钟
  if (provider.autoPreload) {
    await preloadModel({ provider, apiKey, baseUrl, model });
    timeoutMs = Math.max(timeoutMs, 300000);
  }
  const r = await chat({
    provider, apiKey, baseUrl, model, timeoutMs, maxTokens: provider.noKey ? 64 : 8, thinking: 'default', messages: [
      { role: 'system', content: '你是连通性测试助手。' },
      { role: 'user', content: '只回复两个字：正常' },
    ],
  });
  const ms = Math.round(performance.now() - t0);
  if (r.ok) return { ok: true, ms };
  return { ok: false, error: r.error! };
}
