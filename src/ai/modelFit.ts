// 根据模型名判断它能不能用于本 Agent 的两步：
//   识图（读题、读图，必须支持图片输入） + 推理（按已学知识分步讲解，纯文字即可）
// 只是名称启发式，最终以厂商文档和界面上的「测试连接」为准；拉取模型列表后在页面里展示分类结果。

export type ModelFitKind = 'both' | 'text' | 'unsupported';

export interface ModelFit {
  id: string;
  kind: ModelFitKind;
  vision: boolean;
  note: string;
}

export interface ModelReport {
  total: number;
  both: ModelFit[];
  text: ModelFit[];
  unsupported: ModelFit[];
}

// 向量 / 重排 / 语音 / 画图 / 视频 / 音乐 / 审核 / 旧版补全模型等：不是对话模型，本 Agent 用不了
const UNSUPPORTED_RE = /(embed|embedding|rerank|re-?rank|tts|whisper|speech|transcribe|transcription|audio|realtime|moderation|guard|safety|dall-?e|imagen|flux|stable-?diffusion|midjourney|seedream|seededit|cogview|wanx|video|veo|sora|kling|hailuo|music|suno|davinci|babbage|curie|ada\b|codex|search-|ocr-only|voice|asr\b|cosyvoice|fish-?speech|paraformer|sensevoice|minilm|^bge[-_]|snowflake-arctic)/i;

// 支持图片输入（视觉/多模态）的常见命名
const VISION_RE = /(^|[-_/.])(vl|vision|vlm|qvq|llava|pixtral|internvl)([-_/.]|$)|vision|(^|[-_/.])vl[-_/.]|qwen.*(vl|omni)|qwen(3\.[5-9]|4)|glm-4(\.\d+)?v|glm-4v|glm-5(\.\d+)?v|gpt-4o|gpt-4\.1|gpt-4\.5|gpt-5|chatgpt-4o|gemini|claude|omni|doubao.*(vision|vl|seed-[12])|seed-[12][.-]?\d|kimi.*(vision|vl)|kimi-k3|grok.*vision|grok-4|step-1v|yi.*vision|hunyuan.*vision|ernie.*vl|minicpm-v|minimax.*(vision|vl|m[34])|mimo-v2\.6|mimo.*(vision|vl|omni)|deepseek.*(v4|flash|vl|vision)|gemma3|gemma4|llama4|llama3\.2-vision|moondream|llava|bakllava|smolvlm|granite.*vision|mistral-small3/i;

export function classifyModel(id: string): ModelFit {
  const s = id.trim();
  const lower = s.toLowerCase();
  if (!s) return { id, kind: 'unsupported', vision: false, note: '空模型名' };
  if (UNSUPPORTED_RE.test(lower)) {
    return { id: s, kind: 'unsupported', vision: false, note: '向量 / 语音 / 画图 / 视频 / 审核等非对话模型，不能用来识别题目或讲解' };
  }
  if (VISION_RE.test(lower)) {
    return { id: s, kind: 'both', vision: true, note: '支持图片输入：既能当识图模型，也能当推理模型' };
  }
  return { id: s, kind: 'text', vision: false, note: '纯文字对话模型：可以当推理模型讲解，但不能读照片（不能当识图模型）' };
}

export function buildModelReport(ids: string[]): ModelReport {
  const fits = ids.map(classifyModel);
  return {
    total: fits.length,
    both: fits.filter(f => f.kind === 'both'),
    text: fits.filter(f => f.kind === 'text'),
    unsupported: fits.filter(f => f.kind === 'unsupported'),
  };
}

/** 从模型列表里推荐「识图模型」和「推理模型」：识图优先选视觉模型；推理优先选通用文字对话/推理模型。 */
export function recommendModels(ids: string[]): { vision: string; reasoning: string } {
  const fits = ids.map(classifyModel);
  const both = fits.filter(f => f.kind === 'both').map(f => f.id);
  const text = fits.filter(f => f.kind === 'text').map(f => f.id);
  const prefer = /(chat|reason|thinking|pro\b|max\b|plus\b|sonnet|opus|gpt|glm-4|qwen-(max|plus|turbo)|qwen\d|deepseek|flash|turbo)/i;
  const vision = both[0] ?? '';
  // 文字模型里有明显偏“对话/推理”的优先（排除 coder/embedding 这类专用模型）；否则（如只有 coder）优先复用视觉对话模型
  const goodText = text.filter(m => !/(coder|code|embed)/i.test(m));
  const reasoning = goodText.find(m => prefer.test(m)) ?? both[0] ?? goodText[0] ?? text[0] ?? '';
  return { vision, reasoning };
}
