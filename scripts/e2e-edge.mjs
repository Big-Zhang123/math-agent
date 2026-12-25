// 真实浏览器端到端冒烟（Microsoft Edge headless + CDP，file:// 打开 dist/index.html）
// 用法：npm run build 之后执行 `node scripts/e2e-edge.mjs`（或 npm run e2e）
// 需要本机装有 Edge（或设置环境变量 EDGE_PATH 指向 chrome/msedge 可执行文件）。
// 覆盖：首次向导 → 免费额度随缘 → file:// 持久化 → 示例播放(@ghost / @fig / 复算 / 多解法 / 左右翻页按钮 / 底部圆点进度)
//       → 导出长图 PNG → 设置(模拟日期改变知识范围) → 非数学拒绝页 → 历史恢复/清空
//       → 上传图片预览(本地清晰度提示) → 无 Key 弹 KeySheet 且零外部请求 → 模拟拉取模型的分类与报错 → 无控制台异常。
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = path.join(ROOT, '.tmp');
const PORT = Number(process.env.E2E_PORT || 9333);
const CDP = `http://127.0.0.1:${PORT}`;
const EDGE = process.env.EDGE_PATH || [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
].find((p) => fs.existsSync(p));
if (!EDGE) { console.error('找不到 Edge/Chrome，可用环境变量 EDGE_PATH 指定。'); process.exit(2); }
if (!fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) { console.error('先运行 npm run build'); process.exit(2); }

fs.mkdirSync(TMP, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fileUrl = (rel) => pathToFileURL(path.join(ROOT, rel)).href;

// ---------- 启动 headless 浏览器 ----------
const profile = path.join(TMP, `e2e-profile-${process.pid}`);
fs.rmSync(profile, { recursive: true, force: true });
const proc = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
  `--remote-debugging-port=${PORT}`, '--remote-allow-origins=*', `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore', windowsHide: true });
let browserAlive = true;
proc.on('exit', () => { browserAlive = false; });

async function cleanup() {
  try { spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* */ }
  if (process.platform === 'win32') {
    try {
      spawnSync('powershell', ['-NoProfile', '-Command',
        `Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -like '*${path.basename(profile)}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`], { stdio: 'ignore' });
    } catch { /* */ }
  }
  await sleep(600);
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* 文件仍被占用时忽略，下次再清 */ }
}

// ---------- 迷你 CDP 客户端 ----------
let ws = null;
let msgId = 0;
const pending = new Map();
const listeners = [];
function send(method, params = {}) {
  return new Promise((res) => { const i = ++msgId; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
}
async function raw(method, params) { const r = await send(method, params); if (r.error) throw new Error(`${method}: ${JSON.stringify(r.error)}`); return r.result; }
async function ev(expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.error) throw new Error('CDP: ' + JSON.stringify(r.error).slice(0, 300));
  if (r.result?.exceptionDetails) throw new Error('EVAL: ' + JSON.stringify(r.result.exceptionDetails).slice(0, 500));
  return r.result?.result?.value;
}
async function waitFor(expr, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { if (await ev(expr)) return true; } catch { /* 页面切换中 */ } await sleep(120); }
  return false;
}
async function navigate(url) { await send('Page.navigate', { url }); await waitFor(`document.readyState === 'complete'`); await sleep(300); }
async function pressKey(key, code, vk) {
  await raw('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  await raw('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
}
const clickText = (needle) => `(() => { const els = [...document.querySelectorAll('button, [role=button], a')].filter(e => e.offsetParent !== null && (e.innerText || e.textContent || '').replace(/\\s+/g,' ').includes(${JSON.stringify(needle)})); if (!els.length) return false; els[0].click(); return true; })()`;

const report = [];
const ok = (name, pass, extra = '') => { report.push({ name, pass: !!pass }); console.log((pass ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : '')); };

let exitCode = 1;
try {
  // 等浏览器就绪并连上第一个页面目标
  let ver = null;
  for (let i = 0; i < 60 && !ver; i++) {
    try { ver = await (await fetch(`${CDP}/json/version`)).json(); } catch { await sleep(250); }
  }
  if (!ver) throw new Error('浏览器 CDP 未就绪（端口被占用？可设 E2E_PORT）');
  const targets = await (await fetch(`${CDP}/json/list`)).json();
  const page = targets.find((t) => t.type === 'page');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('CDP WebSocket 连接失败')); });
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    else listeners.forEach((l) => l(m));
  };
  const errors = [];
  listeners.push((m) => {
    if (m.method === 'Runtime.exceptionThrown') errors.push('EXC: ' + (m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text || '').slice(0, 300));
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push('LOG: ' + String(m.params.entry.text).slice(0, 300));
  });
  await raw('Runtime.enable'); await raw('Page.enable'); await raw('Log.enable'); await raw('DOM.enable');

  // 0) 干净的本机数据
  await navigate(fileUrl('dist/index.html'));
  await ev(`localStorage.clear(); sessionStorage.clear(); true`);
  await navigate(fileUrl('dist/index.html'));

  // 1) 首次向导：免费额度厂商首卡 → 零填写进首页 → 写本机配置 → 刷新保持
  ok('应用加载（file:// 打开）', await waitFor(`document.title.includes('数学解题') && document.body.innerText.includes('免费额度厂商')`));
  const env = await ev(`({ origin: location.origin, secure: isSecureContext, hasGUM: !!navigator.mediaDevices?.getUserMedia, hasDirPicker: 'showDirectoryPicker' in window })`);
  console.log('  env:', JSON.stringify(env));
  ok('未配置时弹出首次向导（免费额度厂商首卡）', await ev(`document.body.innerText.includes('免费额度厂商')`));
  const provCards = await ev(`(() => { const cards = [...document.querySelectorAll('.prov-card')]; return { n: cards.length, texts: cards.map(c => (c.innerText || '').trim()), all: document.querySelector('.onboard')?.innerText || '' }; })()`);
  ok('厂商选择只写厂商名称（不写本机实测/直连/跨域等环境结论）', provCards.n >= 12 && provCards.texts.includes('智谱 GLM') && provCards.texts.includes('豆包 / Seed（火山方舟）') && provCards.texts.every(t => t.length > 0 && !/实测|直连|跨域|本机|2026-12-20|拦截|连不通/.test(t)) && !/可直连|直连受限|实测/.test(provCards.all), JSON.stringify(provCards.texts.slice(0, 4)));
  // 1.0) 电脑端显示 Ollama：点选后自动填好 Base URL / 占位 Key，自动连接本机拉取模型并预选
  ok('电脑端厂商选择里有 Ollama 选项（只写厂商名）', provCards.texts.includes('Ollama'));
  await ev(`(() => { const fake = ['qwen3-vl:8b', 'qwen3:8b', 'nomic-embed-text']; window.__realFetch = window.fetch; window.__ollamaCalls = []; window.fetch = async (url, opts) => { if (String(url).includes('/models')) { window.__ollamaCalls.push(String(url)); return new Response(JSON.stringify({ data: fake.map(id => ({ id })) }), { status: 200, headers: { 'Content-Type': 'application/json' } }); } return window.__realFetch(url, opts); }; return true; })()`);
  await ev(clickText('Ollama'));
  const ollamaPulled = await waitFor(`!!document.querySelector('.onboard .pull-report.ok')`, 6000);
  const ol = await ev(`(() => { const card = document.querySelector('.key-card'); const ins = [...card.querySelectorAll('input.input')].map(i => i.value); return { url: window.__ollamaCalls[0] || '', ins, fit: [...document.querySelectorAll('.onboard .fit-group')].map(g => [...g.querySelectorAll('code')].map(c => c.textContent)), keyReadonly: !!card.querySelector('.key-row input')?.readOnly }; })()`);
  ok('Ollama 选中后自动填好 Base URL 与占位 Key、自动连接本机并拉取模型、自动预选识图/推理模型', ollamaPulled && ol.url === 'http://127.0.0.1:11434/v1/models' && ol.ins.includes('http://127.0.0.1:11434/v1') && ol.ins.includes('ollama') && ol.ins.includes('qwen3-vl:8b') && ol.ins.includes('qwen3:8b') && ol.keyReadonly && ol.fit[0]?.includes('qwen3-vl:8b') && ol.fit[1]?.includes('qwen3:8b') && ol.fit[2]?.includes('nomic-embed-text'), JSON.stringify(ol).slice(0, 320));
  // 1.0b) 本机连不上时：给 Ollama 专用排查提示（启动 Ollama / ollama pull / OLLAMA_ORIGINS=* 放行 file://），不是通用“换一家厂商”
  await ev(`(() => { window.fetch = async () => { throw new TypeError('Failed to fetch'); }; return true; })()`);
  await ev(clickText('重新连接本机'));
  const olFail = await waitFor(`!!document.querySelector('.onboard .pull-report.bad')`, 6000);
  const olFailTxt = await ev(`document.querySelector('.onboard .pull-report.bad')?.innerText || ''`);
  ok('Ollama 连不上时给出专用排查提示（启动 Ollama、ollama pull、OLLAMA_ORIGINS=*、重新连接本机）', olFail && olFailTxt.includes('本机 Ollama') && olFailTxt.includes('OLLAMA_ORIGINS=*') && olFailTxt.includes('ollama pull') && olFailTxt.includes('重新连接本机') && olFailTxt.includes('Windows') && !olFailTxt.includes('不代表别家'), olFailTxt.replace(/\n/g, ' | ').slice(0, 180));
  await ev(`(() => { window.fetch = window.__realFetch; return true; })()`);
  await ev(clickText('免费额度厂商'));
  ok('点「免费额度厂商」直接进首页（零填写）', await waitFor(`!document.body.innerText.includes('先选一个 AI 厂商') && document.body.innerText.includes('看示例题')`));
  const cfg = await ev(`JSON.parse(localStorage.getItem('mathagent.cfg.v1') || '{}')`);
  ok('本机配置已写入（onboarded / freeQuota / 无 Key）', cfg.onboarded === true && cfg.mode === 'freeQuota' && !cfg.apiKey && Object.keys(cfg.keys ?? {}).length === 0, JSON.stringify({ freePool: cfg.freePool }));
  await navigate(fileUrl('dist/index.html'));
  ok('刷新后保持已进首页（file:// localStorage 持久化）', await waitFor(`document.body.innerText.includes('看示例题') && !document.body.innerText.includes('先选一个 AI 厂商')`));

  // 1a) 三大类设备适配：手机 / 平板 / 电脑（尺寸 + 操作模式）
  const setDevice = async (w, h, mobile, touch) => {
    await raw('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile });
    await raw('Emulation.setTouchEmulationEnabled', { enabled: touch });
    await navigate(fileUrl('dist/index.html'));
    await waitFor(`document.body.innerText.includes('看示例题')`);
    await sleep(350);
  };
  // 手机竖屏 390×844
  await setDevice(390, 844, true, true);
  const phoneHome = await ev(`(() => { const cards = [...document.querySelectorAll('.home .capture-card')]; const r = cards[0]?.getBoundingClientRect(); return { device: document.documentElement.dataset.device, n: cards.length, gridCols: getComputedStyle(document.querySelector('.home .capture-grid')).gridTemplateColumns.split(' ').length, cardH: r?.height || 0, firstSmall: cards[0]?.querySelector('small')?.innerText || '', dropCount: document.querySelectorAll('.drop-hint').length, sw: document.documentElement.scrollWidth, iw: innerWidth }; })()`);
  ok('手机 390×844：归类 phone；首页 3 个入口（无文件夹）、2 列大卡片、每卡有 ≤27 字说明、无拖拽提示、无横向溢出', phoneHome.device === 'phone' && phoneHome.n === 3 && phoneHome.gridCols === 2 && phoneHome.cardH >= 100 && phoneHome.firstSmall.includes('打开相机') && phoneHome.dropCount === 0 && phoneHome.sw === phoneHome.iw, JSON.stringify(phoneHome).slice(0, 220));
  await ev(clickText('看示例题')); await sleep(650);
  for (let i = 0; i < 3; i++) { await pressKey('ArrowRight', 'ArrowRight', 39); await sleep(320); }
  const phoneSolve = await ev(`(() => { const pb = [...document.querySelectorAll('.pager-btn')]; const r = pb[0]?.getBoundingClientRect(); const vis = (e) => e && e.offsetParent !== null; return { dev: document.documentElement.dataset.device, btnW: r?.width || 0, btnVisible: pb.length === 2 && pb.every(vis), side: [...document.querySelectorAll('.side-arrow')].filter(vis).length, hint: document.querySelector('.key-hint')?.innerText || '', sw: document.documentElement.scrollWidth, iw: innerWidth, cur: document.querySelector('.step-stage.current')?.getAttribute('data-sid') || '' }; })()`);
  ok('手机解题页：底部 52px 大箭头可见、无两侧箭头、滑动提示、无横向溢出', phoneSolve.dev === 'phone' && phoneSolve.btnVisible && phoneSolve.btnW >= 50 && phoneSolve.side === 0 && phoneSolve.hint.includes('左右滑动') && phoneSolve.hint.includes('底部箭头') && phoneSolve.sw === phoneSolve.iw && phoneSolve.cur === 'S1', JSON.stringify(phoneSolve).slice(0, 220));
  // 触摸滑动翻页（在页面内派发标准 TouchEvent，靶点为画板区域；真实浏览器拖拽由同一套 onTouchStart/onTouchEnd 处理）
  await ev(`window.scrollTo(0, 0); true`); await sleep(150);
  const fireSwipe = (x1, x2, y) => `(() => {
    const target = document.querySelector('.board') || document.querySelector('.solve');
    const mk = (type, x) => { const t = new Touch({ identifier: 1, target, clientX: x, clientY: ${y}, pageX: x, pageY: ${y}, screenX: x, screenY: ${y} }); return new TouchEvent(type, { bubbles: true, cancelable: true, touches: type === 'touchend' ? [] : [t], targetTouches: type === 'touchend' ? [] : [t], changedTouches: [t] }); };
    target.dispatchEvent(mk('touchstart', ${x1}));
    target.dispatchEvent(mk('touchmove', ${x2}));
    target.dispatchEvent(mk('touchend', ${x2}));
    return true;
  })()`;
  await ev(fireSwipe(310, 200, 450)); await sleep(350);
  const afterSwipeL = await ev(`document.querySelector('.step-stage.current')?.getAttribute('data-sid') || ''`);
  await ev(fireSwipe(180, 300, 450)); await sleep(350);
  const afterSwipeR = await ev(`document.querySelector('.step-stage.current')?.getAttribute('data-sid') || ''`);
  ok('手机触摸手势：在纸面左滑进入下一步（S2），右滑退回上一步（S1）', afterSwipeL === 'S2' && afterSwipeR === 'S1', JSON.stringify({ afterSwipeL, afterSwipeR }));
  await ev(clickText('换一道题')); await sleep(350);
  await ev(`document.querySelector('button[title="设置"]')?.click(); true`); await sleep(400);
  const phoneSheet = await ev(`(() => { const s = document.querySelector('.settings'); const r = s?.getBoundingClientRect(); const inp = s?.querySelector('input.input'); return { w: Math.round(r?.width || 0), vw: innerWidth, inputFont: inp ? getComputedStyle(inp).fontSize : '' }; })()`);
  ok('手机设置抽屉占满屏宽，输入框 16px（防 iOS 聚焦自动放大）', phoneSheet.w === phoneSheet.vw && phoneSheet.inputFont === '16px', JSON.stringify(phoneSheet));
  await ev(clickText('关闭')); await sleep(300);

  // 平板 820×1180（触屏）
  await setDevice(820, 1180, true, true);
  const tabHome = await ev(`(() => { const cards = [...document.querySelectorAll('.home .capture-card')]; const r = cards[0]?.getBoundingClientRect(); return { device: document.documentElement.dataset.device, n: cards.length, gridCols: getComputedStyle(document.querySelector('.home .capture-grid')).gridTemplateColumns.split(' ').length, cardH: r?.height || 0, firstSmall: cards[0]?.querySelector('small')?.innerText || '', drop: document.querySelector('.drop-hint')?.innerText || '' }; })()`);
  ok('平板 820×1180：归类 tablet；首页 4 个入口（含文件夹）、4 列大卡片、每卡有说明、短拖拽提示', tabHome.device === 'tablet' && tabHome.n === 4 && tabHome.gridCols === 4 && tabHome.cardH >= 100 && tabHome.firstSmall.includes('打开相机') && tabHome.drop.includes('拖入图片') && tabHome.drop.length <= 27, JSON.stringify(tabHome).slice(0, 200));
  await ev(clickText('看示例题')); await sleep(650);
  for (let i = 0; i < 3; i++) { await pressKey('ArrowRight', 'ArrowRight', 39); await sleep(320); }
  const tabSolve = await ev(`(() => { const side = [...document.querySelectorAll('.side-arrow')]; const sr = side[0]?.getBoundingClientRect(); const pb = [...document.querySelectorAll('.pager-btn')]; const vis = (e) => e && e.offsetParent !== null; return { dev: document.documentElement.dataset.device, sideVisible: side.length === 2 && side.every(vis), sideW: sr?.width || 0, pagerBtnsVisible: pb.filter(vis).length, dots: document.querySelectorAll('.pager-dot').length, hint: document.querySelector('.key-hint')?.innerText || '', sw: document.documentElement.scrollWidth, iw: innerWidth, cur: document.querySelector('.step-stage.current')?.getAttribute('data-sid') || '' }; })()`);
  ok('平板解题页：两侧悬浮 58px 箭头可见、底部只留圆点、提示滑动或两侧箭头、无横向溢出', tabSolve.dev === 'tablet' && tabSolve.sideVisible && tabSolve.sideW >= 56 && tabSolve.pagerBtnsVisible === 0 && tabSolve.dots === 5 && tabSolve.hint.includes('两侧') && tabSolve.sw === tabSolve.iw && tabSolve.cur === 'S1', JSON.stringify(tabSolve).slice(0, 220));
  await ev(`document.querySelector('.side-arrow.next')?.click(); true`); await sleep(360);
  const tabNext = await ev(`document.querySelector('.step-stage.current')?.getAttribute('data-sid') || ''`);
  await ev(`document.querySelector('.side-arrow.prev')?.click(); true`); await sleep(360);
  const tabPrev = await ev(`document.querySelector('.step-stage.current')?.getAttribute('data-sid') || ''`);
  ok('平板两侧悬浮箭头可下一步/上一步（S1→S2→S1）', tabNext === 'S2' && tabPrev === 'S1', JSON.stringify({ tabNext, tabPrev }));
  await ev(`document.querySelector('button[title="设置"]')?.click(); true`); await sleep(400);
  const tabSheetW = await ev(`Math.round(document.querySelector('.settings')?.getBoundingClientRect().width || 0)`);
  ok('平板设置抽屉为 540px 侧边抽屉', tabSheetW === 540, String(tabSheetW));
  await ev(clickText('关闭')); await sleep(300);
  await ev(clickText('换一道题')); await sleep(350);

  // 电脑 1280×900
  await setDevice(1280, 900, false, false);
  const deskHome = await ev(`(() => { const cards = [...document.querySelectorAll('.home .capture-card')]; const smalls = [...document.querySelectorAll('.home .capture-card small')].map(e => e.innerText); const drop = document.querySelector('.drop-hint')?.innerText || ''; return { device: document.documentElement.dataset.device, n: cards.length, gridCols: getComputedStyle(document.querySelector('.home .capture-grid')).gridTemplateColumns.split(' ').length, side: [...document.querySelectorAll('.side-arrow')].filter(e => e.offsetParent !== null).length, drop, smalls, maxSmall: Math.max(...smalls.map(s => s.length)), extras: document.querySelectorAll('.home .hero, .home .pill-row, .home .notes, .home .demo-card b, .home .demo-card p').length }; })()`);
  ok('电脑 1280×900：归类 desktop；首页四入口 4 列、无悬浮箭头、保留拖拽/Ctrl+V 提示', deskHome.device === 'desktop' && deskHome.n === 4 && deskHome.gridCols === 4 && deskHome.side === 0 && deskHome.drop.includes('Ctrl+V') && deskHome.drop.length <= 27, JSON.stringify(deskHome).slice(0, 200));
  ok('初始页极简：无标题/状态胶囊/说明段落，只有交互入口；每条交互说明 ≤27 字', deskHome.extras === 0 && deskHome.smalls.length === 4 && deskHome.maxSmall <= 27 && deskHome.drop.length <= 27, JSON.stringify({ extras: deskHome.extras, maxSmall: deskHome.maxSmall, dropLen: deskHome.drop.length }));

  // 1b) 动态示例：数轴系统「数轴上的半生线段」——翻页触发的数轴实时动画（无进度条/播放按钮，不能拖时间）
  await ev(clickText('看动态演示'));
  // 新定义题：题首先展示「读懂定义」页（图 + 文字讲清楚新公式），不会直接开始推导小问
  const defReady = await waitFor(`!!document.querySelector('.board .def-svg') && !!document.querySelector('.def-text') && document.querySelectorAll('.sol-btn').length === 5 && document.querySelectorAll('.pager').length === 0`, 7000);
  const defInfo = await ev(`(() => ({ tabs: [...document.querySelectorAll('.sol-btn')].map(b => b.innerText.trim()), on: document.querySelector('.sol-btn.on')?.innerText.trim() || '', formula: document.querySelector('.def-formula code')?.textContent || '', svgFormula: document.querySelector('.board .def-svg .def-svg-formula')?.textContent || '', bars: document.querySelectorAll('.board .def-svg .def-bar').length, lines: [...document.querySelectorAll('.def-lines li')].map(e => e.innerText), keys: [...document.querySelectorAll('.def-keys li')].map(e => e.innerText), example: document.querySelector('.def-example')?.innerText || '', hl: [...document.querySelectorAll('.q-card .stem .hl-given.on')].map(e => e.textContent).join('') }))()`);
  ok('新定义题（半生线段）进入后第一页是『读懂定义』：图示 .def-svg + 公式 MN = ½(AB + CD) + 3 条拆解 + 关键词 + 最小例子，题干高亮定义原句，暂不显示推导圆点', defReady && defInfo.tabs[0] === '读懂定义' && defInfo.on === '读懂定义' && defInfo.formula.includes('MN = ½(AB + CD)') && defInfo.svgFormula.includes('MN = ½(AB + CD)') && defInfo.bars >= 4 && defInfo.lines.length === 3 && defInfo.lines.join('').includes('½(AB+CD)') && defInfo.keys.length >= 2 && defInfo.keys.join('').includes('分别存在一点') && defInfo.example.includes('AB=6、CD=12') && defInfo.example.includes('MN=9') && defInfo.hl.includes('半生线段'), JSON.stringify(defInfo).slice(0, 420));
  await ev(clickText('看懂啦'));
  const afterDef = await waitFor(`!!document.querySelector('.board .nl-svg') && !!document.querySelector('.pager') && document.querySelector('.sol-btn.on')?.innerText.trim() === '第(1)问'`, 5000);
  ok('点「看懂啦，开始做第(1)问」后进入第(1)问的数轴推导，读懂定义页可随时点回来', afterDef && await ev(`(() => { document.querySelector('.def-tab')?.click(); return true; })()`) && await waitFor(`!!document.querySelector('.board .def-svg') && !!document.querySelector('.def-text')`, 3000));
  const clickSolTab = (needle) => `(() => { const b = [...document.querySelectorAll('.sol-btn')].find(e => e.innerText.replace(/\\s+/g, ' ').includes(${JSON.stringify(needle)})); b?.click(); return !!b; })()`;
  await ev(clickSolTab('第(1)问')); await sleep(400);
  const nlDemoReady = await waitFor(`!!document.querySelector('.board .nl-svg') && document.querySelectorAll('.sol-btn').length === 5 && !document.querySelector('.motion-bar') && !document.querySelector('.solve input[type=range]')`, 7000);
  const nlTabs = await ev(`[...document.querySelectorAll('.sol-btn')].map(b => b.innerText.trim())`);
  ok('动态示例进入数轴播放器：读懂定义 + 4 个解法（第(1)问 /(2)①/(2)② m=4 / m=16），没有进度条/播放按钮', nlDemoReady && nlTabs[0] === '读懂定义' && nlTabs.includes('第(1)问') && nlTabs.some(t => t.includes('(2)①')) && nlTabs.some(t => t.includes('m=4')) && nlTabs.some(t => t.includes('m=16')), JSON.stringify(nlTabs));
  // 第(2)①问：思路卡 G1 t=1 → 翻页 G2 t=2：数轴上 P、Q 实时相向运动，t=2 时 P=2、Q=8，AP=8、BQ=4、PQ=6
  await ev(clickSolTab('(2)①')); await sleep(450);
  const pG1 = await waitFor(`document.querySelector('.board .nl-point[data-point-id="P"]')?.getAttribute('data-value') === '1'`, 4000, 100);
  await ev(`(() => { const b = document.querySelector('.pager-btn.next'); b?.click(); return true; })()`);
  const pG2 = await waitFor(`document.querySelector('.board .nl-point[data-point-id="P"]')?.getAttribute('data-value') === '2' && document.querySelector('.board .nl-point[data-point-id="Q"]')?.getAttribute('data-value') === '8'`, 5000, 120);
  const d2 = await ev(`(() => ({ p: document.querySelector('.board .nl-point[data-point-id="P"]')?.getAttribute('data-value'), q: document.querySelector('.board .nl-point[data-point-id="Q"]')?.getAttribute('data-value'), segs: [...document.querySelectorAll('.board .nl-seg-label')].map(e => e.textContent), idea: document.querySelector('.idea-text')?.innerText || '', time: document.querySelector('.board .nl-time')?.textContent || '', sliders: document.querySelectorAll('.motion-bar, .motion-range, .solve input[type=range], .solve input[type=range]').length }))()`);
  ok('翻页驱动数轴动画（第(2)①问）：G1 t=1（P=1、Q=10）→ G2 t=2（P=2、Q=8），AP=8、BQ=4、PQ=6，旁白提示半生线段', pG1 && pG2 && d2.segs.includes('距离 = 8') && d2.segs.includes('距离 = 4') && d2.segs.includes('距离 = 6') && d2.idea.includes('半生线段') && d2.time.includes('2.00') && d2.sliders === 0, JSON.stringify(d2).slice(0, 320));
  // 第(2)②问 m=4：A、B、P、Q 同时动，R 是 AP 中点；t=2 时 A=-14、B=20、R=-6，AP=16、BQ=12、RQ=14
  await ev(clickSolTab('m=4')); await sleep(450);
  await ev(`(() => { const b = document.querySelector('.pager-btn.next'); b?.click(); return true; })()`);
  const m4Reached = await waitFor(`document.querySelector('.board .nl-point[data-point-id="R"]')?.getAttribute('data-value') === '-6' && document.querySelector('.board .nl-point[data-point-id="A"]')?.getAttribute('data-value') === '-14'`, 6000, 120);
  const dM4 = await ev(`(() => ({ a: document.querySelector('.board .nl-point[data-point-id="A"]')?.getAttribute('data-value'), b: document.querySelector('.board .nl-point[data-point-id="B"]')?.getAttribute('data-value'), r: document.querySelector('.board .nl-point[data-point-id="R"]')?.getAttribute('data-value'), segs: [...document.querySelectorAll('.board .nl-seg-label')].map(e => e.textContent), idea: document.querySelector('.idea-text')?.innerText || '' }))()`);
  ok('m=4 数轴动画：运动到 t=2 时 A=-14、B=20、R=-6，AP=16、BQ=12、RQ=14=½(16+12)，旁白点出半生线段', m4Reached && dM4.a === '-14' && dM4.b === '20' && dM4.r === '-6' && dM4.segs.includes('距离 = 16') && dM4.segs.includes('距离 = 12') && dM4.segs.includes('距离 = 14') && dM4.idea.includes('半生线段'), JSON.stringify(dM4).slice(0, 320));
  // 第(2)②问 m=16：t=1 时 A=-22、B=28、R=-10.5，AP=23、BQ=18、RQ=20.5
  await ev(clickSolTab('m=16')); await sleep(450);
  await ev(`(() => { const b = document.querySelector('.pager-btn.next'); b?.click(); return true; })()`);
  const m16Reached = await waitFor(`document.querySelector('.board .nl-point[data-point-id="R"]')?.getAttribute('data-value') === '-10.5'`, 6000, 120);
  const dM16 = await ev(`(() => ({ r: document.querySelector('.board .nl-point[data-point-id="R"]')?.getAttribute('data-value'), segs: [...document.querySelectorAll('.board .nl-seg-label')].map(e => e.textContent), time: document.querySelector('.board .nl-time')?.textContent || '' }))()`);
  ok('m=16 数轴动画：运动到 t=1 时 R=-10.5，AP=23、BQ=18、RQ=20.5=½(23+18)', m16Reached && dM16.r === '-10.5' && dM16.segs.includes('距离 = 23') && dM16.segs.includes('距离 = 18') && dM16.segs.includes('距离 = 20.5') && dM16.time.includes('1.00'), JSON.stringify(dM16));
  await ev(clickText('换一道题')); await sleep(400);
  ok('动态演示后可返回首页', await waitFor(`document.body.innerText.includes('看示例题') && document.body.innerText.includes('看动态演示')`));

  // 2) 示例播放
  await ev(clickText('看示例题'));
  ok('示例进入播放器（思路动画）', await waitFor(`document.querySelector('.idea-stage')?.innerText.includes('思路动画') && document.querySelectorAll('.ghost-arc, .ghost-arrow, .ghost-ray, .ghost-label').length >= 1`));
  ok('思路层 @ghost 只画方向（图上元素存在、标签不含真实数字 45/90）',
    (await ev(`document.querySelectorAll('.ghost-arc, .ghost-arrow, .ghost-ray, .ghost-label').length`)) >= 1
    && (await ev(`(() => { const t = [...document.querySelectorAll('.ghost-label')].map(e => e.textContent).join(' '); return !/45|90/.test(t); })()`)));
  const ideaLink = await ev(`(() => {
    const on = document.querySelector('.stem .hl-given.on'); const cs = on ? getComputedStyle(on) : null;
    return {
      ev: [...document.querySelectorAll('.ghost-evidence .ev-text')].map(e => e.textContent),
      stemOn: [...document.querySelectorAll('.stem .hl-given.on')].map(e => e.textContent),
      dimArcs: document.querySelectorAll('.angle-arc.is-dim').length,
      activeRays: document.querySelectorAll('.fig-ray.is-active').length,
      dimRays: document.querySelectorAll('.fig-ray.is-dim').length,
      ghostStroke: getComputedStyle(document.querySelector('.ghost-arc')).stroke,
      onBg: cs?.backgroundColor || '', onColor: cs?.color || '',
    };
  })()`);
  ok('思路动画关联图纸与题干证据：思路卡的图上元素高亮/其余变暗，题干高亮对应条件并列出「依据」',
    ideaLink.activeRays >= 3 && ideaLink.dimArcs >= 1 && ideaLink.dimRays >= 1 && ideaLink.ghostStroke === 'rgb(37, 99, 235)'
    && ideaLink.stemOn.some(t => t.includes('∠AOB = 90°')) && ideaLink.stemOn.some(t => t.includes('OC 在 ∠AOB 的内部'))
    && ideaLink.ev.some(t => t.includes('∠AOB = 90°')) && ideaLink.ev.some(t => t.includes('∠AOB')),
    JSON.stringify(ideaLink).slice(0, 300));
  ok('「依据」里的图上证据翻译成角名（∠AOB/∠AOC/∠COB），不暴露 label_/pt_ 等引擎 id 或散点字母', ideaLink.ev.some(t => t === '∠AOB') && ideaLink.ev.some(t => t === '∠AOC') && ideaLink.ev.filter(t => !t.includes('∠AOB = 90°') && !t.includes('OC 在 ∠AOB')).every(t => t.startsWith('∠')) && !ideaLink.ev.some(t => /label_|pt_|^[A-Z]$/.test(t)), JSON.stringify(ideaLink.ev));
  ok('文字高亮不用背景色块：题干被标记的条件改为显眼字体颜色（蓝色加粗、背景透明）', ideaLink.onBg === 'rgba(0, 0, 0, 0)' && ideaLink.onColor === 'rgb(29, 78, 216)', JSON.stringify({ bg: ideaLink.onBg, color: ideaLink.onColor }));
  const next = `(() => { const b = document.querySelector('.pager-btn.next'); if (!b || b.disabled) return false; b.click(); return true; })()`;
  const prevBtn = `(() => { const b = document.querySelector('.pager-btn.prev'); if (!b || b.disabled) return false; b.click(); return true; })()`;
  const lastDot = `(() => { const d = [...document.querySelectorAll('.pager-dot')]; d[d.length - 1]?.click(); return d.length; })()`;
  for (let i = 0; i < 3; i++) { await ev(next); await sleep(420); }
  const stage = await ev(`document.querySelector('.steps-log')?.innerText.slice(0, 600) || ''`);
  ok('步骤出现（∵ / ∴，默认不显示复算等工程反馈）', stage.includes('∴') && stage.includes('∵') && !stage.includes('复算通过') && !stage.includes('@check'));
  const defaultClean = await ev(`({ checks: document.querySelectorAll('.check-line').length, eng: document.querySelectorAll('.eng-block').length, notes: document.querySelectorAll('.sys-notes').length, paperNote: document.querySelectorAll('.paper-note').length, bodyHasCheck: /复算通过|已校验|已学范围/.test(document.querySelector('.solve')?.innerText || '') })`);
  ok('默认界面不出现任何工程数据/校验反馈（无复算、无校验、无知识点、无已学范围）', defaultClean.checks === 0 && defaultClean.eng === 0 && defaultClean.notes === 0 && defaultClean.paperNote === 0 && !defaultClean.bodyHasCheck, JSON.stringify(defaultClean));
  const layout = await ev(`(() => {
    const q = document.querySelector('.solve-sheet .q-card')?.getBoundingClientRect();
    const b = document.querySelector('.solve-sheet .board-card')?.getBoundingClientRect();
    const p = document.querySelector('.solve-sheet .play-card')?.getBoundingClientRect();
    return {
      sheet: !!document.querySelector('.solve-sheet'),
      cards: document.querySelectorAll('.solve .card').length,
      qTop: q?.top ?? -1, bTop: b?.top ?? -1, pTop: p?.top ?? -1,
      condMini: !!document.querySelector('.cond-mini'),
      onMarks: [...document.querySelectorAll('.stem .hl-given.on')].map(e => e.textContent),
      refs: [...document.querySelectorAll('.step-stage.current .ref-chip')].map(e => e.textContent),
    };
  })()`);
  ok('题目 / 图 / 推导竖着拼成一张连续页（同一张卡内，从上到下）', layout.sheet && layout.cards === 1 && layout.qTop < layout.bTop && layout.bTop < layout.pTop, JSON.stringify({ q: layout.qTop, b: layout.bTop, p: layout.pTop }).slice(0, 80) + ` cards=${layout.cards}`);
  ok('题干不单列 C1/C2（无 .cond-mini）；本步用到的条件直接在题干里高亮', !layout.condMini && layout.onMarks.length >= 1 && layout.onMarks.some(t => t.includes('∠AOB = 90°')) && !layout.refs.some(t => /^C\d+$/.test(t)) && layout.refs.some(t => t.includes('∠AOB = 90°')), JSON.stringify({ on: layout.onMarks, refs: layout.refs }).slice(0, 140));
  const slots = await ev(`(() => {
    const all = [...document.querySelectorAll('.step-stage')];
    const pending = all.filter(e => e.classList.contains('pending'));
    const cur = document.querySelector('.step-stage.current');
    const rv = cur?.querySelector('.rv');
    const cs = rv ? getComputedStyle(rv) : null;
    return {
      total: all.length, done: all.filter(e => e.classList.contains('done')).length, cur: all.filter(e => e.classList.contains('current')).length,
      pending: pending.length, minPendingH: pending.length ? Math.min(...pending.map(e => e.getBoundingClientRect().height)) : 0,
      rv: cur ? cur.querySelectorAll('.rv').length : 0, anim: cs?.animationName || '', dur: cs?.animationDuration || '',
      condOn: [...(cur?.querySelectorAll('.ref-chip.cond-ref.on') ?? [])].map(e => e.textContent),
    };
  })()`);
  ok('提前留空：5 个步骤位置一开始就都在（4 个待推导占位 ≥ 130px），不会一块一块往下冒', slots.total === 5 && slots.cur === 1 && slots.pending === 4 && slots.minPendingH >= 130, JSON.stringify({ total: slots.total, cur: slots.cur, pending: slots.pending, h: slots.minPendingH }));
  ok('本步推导分片渐显（.rv 使用 stepReveal，单片 0.18s，不等太久）', slots.rv >= 2 && slots.anim === 'stepReveal' && parseFloat(slots.dur) <= 0.25, JSON.stringify({ rv: slots.rv, anim: slots.anim, dur: slots.dur }));
  ok('∵ 里的原题条件高亮（直接抄原题，不写 C1/C2）', slots.condOn.includes('∠AOB = 90°') && slots.condOn.includes('OC 在 ∠AOB 的内部'), JSON.stringify(slots.condOn));
  const figS1 = await ev(`(() => ({ activeRays: [...document.querySelectorAll('.fig-ray.is-active')].map(e => e.getAttribute('data-id')), dimRays: document.querySelectorAll('.fig-ray.is-dim').length, dimArcs: document.querySelectorAll('.angle-arc.is-dim').length, activeMarks: document.querySelectorAll('.fig-mark.is-active').length, dimPoints: document.querySelectorAll('.fig-point.is-dim').length }))()`);
  ok('第 1 步图纸亮/暗两态：关联的射线 OA/OB/OC 与直角记号高亮，其余射线与角弧（∠AOC、∠BOC）变暗', figS1.activeRays.includes('ray_OA') && figS1.activeRays.includes('ray_OB') && figS1.activeRays.includes('ray_OC') && figS1.dimRays >= 2 && figS1.dimArcs >= 2 && figS1.activeMarks >= 1 && figS1.dimPoints >= 1, JSON.stringify(figS1).slice(0, 260));
  // 键盘 → 下一步 / ← 上一步；底部圆点：看过实心、没看过空心
  const dotsNow = () => ev(`(() => ({ total: document.querySelectorAll('.pager-dot').length, solid: document.querySelectorAll('.pager-dot.solid').length, hollow: document.querySelectorAll('.pager-dot.hollow').length }))()`);
  const d0 = await dotsNow();
  ok('底部圆点进度：共 5 个点，第 1 步看过后 1 实心 4 空心', d0.total === 5 && d0.solid === 1 && d0.hollow === 4, JSON.stringify(d0));
  await pressKey('ArrowRight', 'ArrowRight', 39); await sleep(350);
  const afterRight = await ev(`(() => { const cur = document.querySelector('.step-stage.current'); return { sid: cur?.getAttribute('data-sid') || '', num: cur?.querySelector('.step-num')?.textContent || '', done: document.querySelectorAll('.step-stage.done').length, pending: document.querySelectorAll('.step-stage.pending').length, solid: document.querySelectorAll('.pager-dot.solid').length, hollow: document.querySelectorAll('.pager-dot.hollow').length }; })()`);
  ok('键盘 → 进入下一步（第 2 步高亮，第 1 步保留，后面 3 个空位，圆点 2 实 3 空）', afterRight.sid === 'S2' && afterRight.num === '2' && afterRight.done === 1 && afterRight.pending === 3 && afterRight.solid === 2 && afterRight.hollow === 3, JSON.stringify(afterRight));
  const figS2 = await ev(`(() => ({ activeArcs: [...document.querySelectorAll('.angle-arc.is-active')].map(e => (e.parentElement?.getAttribute('data-angle')) || ''), dimArcs: document.querySelectorAll('.angle-arc.is-dim').length, activeRays: [...document.querySelectorAll('.fig-ray.is-active')].map(e => e.getAttribute('data-id')) }))()`);
  ok('第 2 步图纸亮/暗两态：本步关联的 ∠AOC 角弧高亮（含同色光晕/加粗）及其边 OA、OC 高亮，∠BOC 变暗', figS2.activeArcs.length >= 1 && figS2.activeArcs.some(k => k.includes('A') && k.includes('C')) && figS2.dimArcs >= 1 && figS2.activeRays.includes('ray_OA') && figS2.activeRays.includes('ray_OC'), JSON.stringify(figS2).slice(0, 240));
  await pressKey('ArrowLeft', 'ArrowLeft', 37); await sleep(350);
  const afterLeft = await ev(`(() => { const cur = document.querySelector('.step-stage.current'); return { sid: cur?.getAttribute('data-sid') || '', done: document.querySelectorAll('.step-stage.done').length, pending: document.querySelectorAll('.step-stage.pending').length, solid: document.querySelectorAll('.pager-dot.solid').length, hollow: document.querySelectorAll('.pager-dot.hollow').length }; })()`);
  ok('键盘 ← 退回上一步（回到第 1 步，圆点回到 1 实 4 空）', afterLeft.sid === 'S1' && afterLeft.done === 0 && afterLeft.pending === 4 && afterLeft.solid === 1 && afterLeft.hollow === 4, JSON.stringify(afterLeft));

  await ev(prevBtn); await sleep(300);
  ok('上一步可退回思路动画', await ev(`(document.querySelector('.idea-stage')?.innerText || '').includes('思路动画')`));
  await ev(next); await sleep(300);
  const firstBefore = await ev(`document.querySelector('.step-stage')?.innerText || ''`);
  await ev(next); await sleep(420);
  const afterNext = await ev(`(() => { const cards = [...document.querySelectorAll('.step-stage')]; const shown = cards.filter(c => !c.classList.contains('pending')); return { total: cards.length, shown: shown.length, pending: cards.filter(c => c.classList.contains('pending')).length, first: cards[0]?.innerText || '', firstNum: cards[0]?.querySelector('.step-num')?.textContent || '', cur: cards.filter(c => c.classList.contains('current')).length, firstDone: cards[0]?.classList.contains('done') }; })()`);
  ok('继续下一步：新步骤在上方原占位处渐显，之前的推导仍完整保留（不吞步骤）', afterNext.total === 5 && afterNext.shown === 2 && afterNext.pending === 3 && afterNext.cur === 1 && afterNext.firstDone && afterNext.firstNum === '1' && firstBefore.includes('∵') && afterNext.first.includes('∵'), JSON.stringify({ shown: afterNext.shown, pending: afterNext.pending, cur: afterNext.cur }));
  await ev(lastDot);
  await sleep(500);
  const lastStage = await ev(`document.querySelector('.steps-log')?.innerText || ''`);
  const endInfo = await ev(`(() => ({ shown: document.querySelectorAll('.step-stage.done, .step-stage.current').length, pending: document.querySelectorAll('.step-stage.pending').length, nums: [...document.querySelectorAll('.step-stage.done .step-num, .step-stage.current .step-num')].map(e => e.textContent), solid: document.querySelectorAll('.pager-dot.solid').length, hollow: document.querySelectorAll('.pager-dot.hollow').length, curSid: document.querySelector('.step-stage.current')?.getAttribute('data-sid') || '', ans: document.querySelector('.answer-box')?.innerText || '' }))()`);
  ok('点最后一个圆点直达末步：5 步推导全部保留（无空位）+ 黄色高亮答，圆点全实心', endInfo.shown === 5 && endInfo.pending === 0 && endInfo.nums.join(',') === '1,2,3,4,5' && endInfo.curSid === 'S5' && endInfo.solid === 5 && endInfo.hollow === 0 && lastStage.includes('45°') && endInfo.ans.includes('答') && endInfo.ans.includes('45°'), JSON.stringify(endInfo).slice(0, 180));
  const evidence = await ev(`(() => {
    const cur = document.querySelector('.step-stage.current');
    return {
      stepRefsOn: [...(cur?.querySelectorAll('.ref-chip.step-ref.on') ?? [])].map(e => e.textContent),
      linked: [...document.querySelectorAll('.step-stage.done.linked')].map(e => ({ sid: e.getAttribute('data-sid'), tag: e.querySelector('.step-link-tag')?.textContent || '', txt: e.innerText.replace(/\\s+/g, ' ').slice(0, 60) })),
      condVisible: /\\bC\\d+\\b/.test(cur?.querySelector('.refs')?.innerText || ''),
    };
  })()`);
  ok('∵ 关联前面推导出的证据：第 1、4 步引用高亮，对应已完成卡片标「本步依据」并高亮', evidence.stepRefsOn.includes('第 1 步') && evidence.stepRefsOn.includes('第 4 步') && evidence.linked.length === 2 && evidence.linked.some(l => l.sid === 'S1' && l.tag === '本步依据') && evidence.linked.some(l => l.sid === 'S4' && l.tag === '本步依据') && !evidence.condVisible, JSON.stringify(evidence).slice(0, 220));
  const figInfo = await ev(`(() => { const svg = document.querySelector('.board svg'); return { arcs: svg?.querySelectorAll('.derived-arc').length ?? -1, texts: [...(svg?.querySelectorAll('text') ?? [])].map(t => t.textContent).join(' ') }; })()`);
  ok('画板累计 @fig：新增弧与「45°」标注', figInfo.arcs >= 1 && figInfo.texts.includes('45°'), JSON.stringify(figInfo).slice(0, 120));
  const colorInfo = await ev(`(() => {
    const svg = document.querySelector('.board svg');
    const arcByAngle = {};
    for (const w of svg.querySelectorAll('[data-angle]')) {
      const p = w.querySelector('.angle-arc path:last-child');
      arcByAngle[w.getAttribute('data-angle')] = p?.getAttribute('stroke');
    }
    const fillOf = (t) => [...svg.querySelectorAll('text')].find(e => e.textContent === t)?.getAttribute('fill');
    const derivedPath = svg.querySelector('.derived-arc path:last-child');
    return { arcByAngle, mon: fillOf('∠MON'), deg: fillOf('45°'), derivedStroke: derivedPath?.getAttribute('stroke'), derivedDash: derivedPath?.getAttribute('stroke-dasharray'), wrapH: document.querySelector('.figure-wrap')?.getBoundingClientRect().height };
  })()`);
  ok('每个角一种颜色：∠MON 的弧、角名、45° 与脉冲同为绿色，其他角颜色不同', colorInfo.mon === '#15803d' && colorInfo.deg === '#15803d' && colorInfo.derivedStroke === '#15803d' && !!colorInfo.derivedDash && new Set(Object.values(colorInfo.arcByAngle)).size === Object.keys(colorInfo.arcByAngle).length && Object.keys(colorInfo.arcByAngle).length >= 3, JSON.stringify(colorInfo).slice(0, 180));
  ok('图不再是大框里一小团：图框放大、按内容取景（viewBox 收紧）', colorInfo.wrapH >= 430 && (await ev(`(() => { const vb = document.querySelector('.board svg').getAttribute('viewBox').split(/\\s+/).map(Number); return vb[2] < 1000 && vb[3] < 760; })()`)));
  const pagerInfo = await ev(`(() => { const b = [...document.querySelectorAll('.pager-btn')]; return { n: b.length, prev: b[0]?.getAttribute('aria-label') || '', next: b[1]?.getAttribute('aria-label') || '', dots: document.querySelectorAll('.pager-dot').length, nextDisabledAtEnd: !!b[1]?.disabled }; })()`);
  ok('左右两个翻页按钮 + 底部圆点进度（末步时右按钮禁用）', pagerInfo.n === 2 && pagerInfo.prev === '上一步' && pagerInfo.next === '下一步' && pagerInfo.dots === 5 && pagerInfo.nextDisabledAtEnd, JSON.stringify(pagerInfo));

  // 3) 导出长图（解法二）
  const dl = path.join(TMP, 'e2e-dl');
  fs.rmSync(dl, { recursive: true, force: true }); fs.mkdirSync(dl, { recursive: true });
  await raw('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dl });
  const clickSol = (label) => `(() => { const b = [...document.querySelectorAll('.sol-btn')].find(e => (e.innerText || '').includes(${JSON.stringify(label)})); if (!b) return false; b.click(); return true; })()`;
  await ev(clickSol('设元法')); await sleep(600);
  ok('切换解法二（设元法）', await ev(`(document.querySelector('.idea-line')?.innerText || '').includes('设 ∠AOC = x')`));
  const ghost2 = await ev(`(() => { const t = [...document.querySelectorAll('.ghost-label')].map(e => e.textContent).join(' '); return { t, arc: document.querySelectorAll('.ghost-arc').length, idea: document.querySelector('.idea-line')?.innerText || '' }; })()`);
  ok('解法二思路动画与思路行用角名（∠AOC / ∠BOC / ∠MOC / ∠CON），不用“一块/一半/整体”当名字', ghost2.arc >= 1 && ghost2.t.includes('∠AOC') && ghost2.t.includes('∠BOC') && ghost2.idea.includes('∠MOC') && !/一块|另一块|一半|整体/.test(ghost2.t + ghost2.idea), (ghost2.t + ' | ' + ghost2.idea).slice(0, 80));
  for (let i = 0; i < 4; i++) { await ev(next); await sleep(350); }
  await sleep(300);
  const sol2Info = await ev(`(() => {
    const svg = document.querySelector('.board svg');
    const arcByAngle = {};
    for (const w of svg.querySelectorAll('[data-angle]')) { const p = w.querySelector('.angle-arc path:last-child'); arcByAngle[w.getAttribute('data-angle')] = p?.getAttribute('stroke'); }
    const fillOf = (t) => [...svg.querySelectorAll('text')].find(e => e.textContent === t)?.getAttribute('fill');
    return { step: document.querySelector('.step-stage.current')?.getAttribute('data-sid') || '', arcByAngle, a: fillOf('½x'), b: fillOf('½(90°−x)'), deg: fillOf('45°'), n: document.querySelectorAll('.step-stage').length, pending: document.querySelectorAll('.step-stage.pending').length };
  })()`);
  const sol2Ok = sol2Info.step === 'S3' && sol2Info.n === 3 && sol2Info.pending === 0 && Object.keys(sol2Info.arcByAngle).length === 4
    && new Set(Object.values(sol2Info.arcByAngle)).size === 4
    && sol2Info.a === sol2Info.arcByAngle['CM@O'] && sol2Info.b === sol2Info.arcByAngle['CN@O'] && sol2Info.deg === '#15803d';
  ok('解法二：∠MOC / ∠CON 各有自己的颜色，弧与度数标签同色；∠MON 的 45° 仍为绿色', sol2Ok, JSON.stringify(sol2Info).slice(0, 220));
  await ev(clickText('导出长图'));
  let pngs = [];
  for (let i = 0; i < 20 && !pngs.length; i++) { await sleep(400); pngs = fs.readdirSync(dl).filter((f) => f.endsWith('.png')); }
  ok('导出长图（解法二）生成 PNG 文件', pngs.some((f) => f.includes('设元法')), pngs.join(', '));

  // 4) 设置：模拟日期改变已学范围
  await ev(`document.querySelector('button[title="设置"]')?.click(); true`); await sleep(500);
  const setTxt = await ev(`document.querySelector('.settings')?.innerText.slice(0, 1500) || ''`);
  ok('设置面板打开（界面大小 / 运行模式 / 厂商 / 工程数据 / 日期 / 用量）', setTxt.includes('界面大小') && setTxt.includes('运行模式') && setTxt.includes('工程数据（默认隐藏）') && setTxt.includes('学习进度与日期') && setTxt.includes('本机用量'));
  const fsPanel = await ev(`(() => { const sec = document.querySelector('.settings [data-fs]'); return { txt: sec?.innerText || '', acts: [...document.querySelectorAll('.settings [data-fs-act]')].map(e => e.getAttribute('data-fs-act')), status: document.querySelector('.settings [data-fs-status]')?.getAttribute('data-fs-status') || '', hasInput: !!document.querySelector('.settings input[data-fs-act="import"]') }; })()`);
  ok('设置里有「本机数据文件」：可新建/选择、打开、导出备份、导入备份；未连接时显示本地存档状态', fsPanel.txt.includes('本机数据文件') && fsPanel.acts.includes('save') && fsPanel.acts.includes('open') && fsPanel.acts.includes('export') && fsPanel.acts.includes('import') && fsPanel.hasInput && fsPanel.status === 'off' && fsPanel.txt.includes('自动写进这个文件'), JSON.stringify({ acts: fsPanel.acts, status: fsPanel.status }).slice(0, 200));
  // 界面大小调整：120% / 90% 立即缩放并写入本机配置，最后恢复标准 100%
  const uiBtns = await ev(`document.querySelectorAll('.settings button[data-ui-scale]').length`);
  await ev(`document.querySelector('.settings button[data-ui-scale="1.2"]')?.click(); true`); await sleep(300);
  const zoom12 = await ev(`({ zoom: getComputedStyle(document.documentElement).zoom, cfg: JSON.parse(localStorage.getItem('mathagent.cfg.v1') || '{}').uiScale, sw: document.documentElement.scrollWidth, iw: innerWidth, cur: document.querySelector('.settings .set-sec .fine')?.innerText || '' })`);
  ok('界面大小 120%：整个界面按比例放大（CSS zoom=1.2）并写入本机配置，无横向溢出', uiBtns === 4 && zoom12.zoom === '1.2' && zoom12.cfg === 1.2 && zoom12.sw <= zoom12.iw && zoom12.cur.includes('120%'), JSON.stringify(zoom12));
  await ev(`document.querySelector('.settings button[data-ui-scale="0.9"]')?.click(); true`); await sleep(300);
  const zoom09 = await ev(`({ zoom: getComputedStyle(document.documentElement).zoom, cfg: JSON.parse(localStorage.getItem('mathagent.cfg.v1') || '{}').uiScale })`);
  ok('界面大小 90%：缩小生效并写入本机配置', zoom09.zoom === '0.9' && zoom09.cfg === 0.9, JSON.stringify(zoom09));
  await ev(`document.querySelector('.settings button[data-ui-scale="1"]')?.click(); true`); await sleep(300);
  const zoom1 = await ev(`({ zoom: getComputedStyle(document.documentElement).zoom, cfg: JSON.parse(localStorage.getItem('mathagent.cfg.v1') || '{}').uiScale })`);
  ok('界面大小恢复标准 100%', zoom1.zoom === '1' && zoom1.cfg === 1, JSON.stringify(zoom1));
  // 先把模拟日期拨回 2026-12-20 再比较（真实系统日期可能已经晚于 12-23，否则 48→48 测不出增加）
  await ev(`(() => { const el = document.querySelector('.settings input[type=date]'); el.value = '2026-12-20'; el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await sleep(450);
  const beforeCnt = await ev(`[...document.querySelectorAll('.settings .muted.small')].map(e => e.innerText || '').find(t => /允许 \\d+ 条知识/.test(t)) || ''`);
  await ev(`(() => { const el = document.querySelector('.settings input[type=date]'); el.value = '2026-12-23'; el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await sleep(500);
  const afterTxt = await ev(`[...document.querySelectorAll('.settings p')].map(p => p.innerText).join(' | ')`);
  const m1 = /允许 (\d+) 条知识/.exec(beforeCnt), m2 = /允许 (\d+) 条知识/.exec(afterTxt);
  ok('模拟日期 2026-12-20 → 2026-12-23：已学知识条数增加', !!m1 && !!m2 && Number(m2[1]) > Number(m1[1]), `${m1?.[1]} → ${m2?.[1]}`);
  ok('模拟日期已写入本机 progress', await ev(`JSON.parse(localStorage.getItem('mathagent.progress.v1') || '{}').dateOverride === '2026-12-23'`));
  // 工程数据开关：打开后当前解题页出现每步 Markdown 原文、@check 结果、校验与知识范围
  await ev(`document.querySelector('.settings input[data-eng]')?.click(); true`); await sleep(300);
  await ev(clickText('关闭')); await sleep(300);
  ok('关闭设置面板', await ev(`!document.querySelector('.settings')`));
  const engOn = await ev(`(() => ({ blocks: document.querySelectorAll('.eng-block').length, pre: [...document.querySelectorAll('.eng-pre')].map(e => e.innerText).join('\\n'), checks: [...document.querySelectorAll('.check-line')].map(e => e.innerText), note: document.querySelector('.paper-note')?.innerText || '', sys: document.querySelector('.sys-notes')?.innerText || '', cfg: JSON.parse(localStorage.getItem('mathagent.cfg.v1') || '{}').engineering }))()`);
  ok('设置里打开「工程数据」后：每步显示 Markdown 原文 + @check 详细结果 + 校验/知识范围', engOn.blocks >= 3 && engOn.pre.includes('### S1') && engOn.pre.includes('@check') && engOn.checks.length >= 1 && engOn.checks.some(t => t.includes('复算通过') && t.includes('lhs=')) && engOn.note.includes('工程模式') && engOn.note.includes('校验通过') && engOn.sys.includes('已学范围') && engOn.cfg === true, JSON.stringify({ blocks: engOn.blocks, checks: engOn.checks.length, note: engOn.note.slice(0, 40) }));
  // 再关掉：工程数据和反馈重新隐藏
  await ev(`document.querySelector('button[title="设置"]')?.click(); true`); await sleep(400);
  await ev(`document.querySelector('.settings input[data-eng]')?.click(); true`); await sleep(250);
  await ev(clickText('关闭')); await sleep(300);
  const engOff = await ev(`({ blocks: document.querySelectorAll('.eng-block').length, checks: document.querySelectorAll('.check-line').length, notes: document.querySelectorAll('.sys-notes').length, paperNote: document.querySelectorAll('.paper-note').length, cfg: JSON.parse(localStorage.getItem('mathagent.cfg.v1') || '{}').engineering })`);
  ok('再关掉「工程数据」后：解题页恢复干净（无 Markdown 原文 / 无复算 / 无校验 / 无知识范围）', engOff.blocks === 0 && engOff.checks === 0 && engOff.notes === 0 && engOff.paperNote === 0 && engOff.cfg === false, JSON.stringify(engOff));
  await ev(`localStorage.setItem('mathagent.progress.v1', JSON.stringify({ enrollYear: 2020, dateOverride: '', geometryAllLearned: false })); true`);

  // 5) 非数学题拦截
  await ev(clickText('换一道题')); await sleep(400);
  await ev(clickText('看非数学题拦截'));
  ok('非数学题被拦到拒绝页（无解题内容，有重试入口）', await waitFor(`document.body.innerText.includes('这不是数学题') && document.body.innerText.includes('语文') && document.body.innerText.includes('重新拍照')`));

  // 6) 历史：写入一条与 doSolve 结构一致的记录 → 刷新 → 列表 → 恢复 → 清空
  const seedOut = path.join(TMP, 'e2e-seed.mjs');
  await build({ entryPoints: [path.join(ROOT, 'scripts', 'e2e-seed.ts')], bundle: true, platform: 'node', format: 'esm', outfile: seedOut, logLevel: 'silent' });
  await import(pathToFileURL(seedOut).href + '?t=' + Date.now());
  const seed = fs.readFileSync(path.join(TMP, 'seed-history.json'), 'utf8').trim();
  await ev(`localStorage.setItem('mathagent.history.v1', ${JSON.stringify(JSON.stringify([JSON.parse(seed)]))}); true`);
  await navigate(fileUrl('dist/index.html'));
  await waitFor(`document.body.innerText.includes('看示例题')`);
  await ev(clickText('历史')); await sleep(400);
  const histTxt = await ev(`document.querySelector('.sheet')?.innerText.slice(0, 300) || ''`);
  ok('历史抽屉列出本机记录（系统标签 + 题干 + 时间）', histTxt.includes('角度系统') && histTxt.includes('∠MON') && histTxt.includes('清空本机历史'));
  await ev(`document.querySelector('.hist-main')?.click(); true`);
  ok('点历史记录恢复到播放器', await waitFor(`document.body.innerText.includes('思路动画') && !!document.querySelector('.sol-btn')`));
  await ev(lastDot);
  await sleep(500);
  const restStage = await ev(`document.querySelector('.steps-log')?.innerText || ''`);
  ok('恢复后的脚本重新通过本地校验（答 + 5 步全部展开，默认不显示工程数据）', restStage.includes('45°') && !restStage.includes('复算通过') && await ev(`document.querySelectorAll('.step-stage.done, .step-stage.current').length === 5 && document.querySelectorAll('.step-stage.pending').length === 0 && document.querySelectorAll('.eng-block').length === 0`));
  await ev(clickText('换一道题')); await sleep(300);
  await ev(clickText('历史')); await sleep(300);
  await ev(clickText('清空本机历史')); await sleep(300);
  ok('清空本机历史后显示空态', (await ev(`document.querySelector('.sheet')?.innerText || ''`)).includes('还没有记录') && (await ev(`localStorage.getItem('mathagent.history.v1') === null`)));
  await ev(`document.querySelector('.sheet-backdrop')?.click(); true`); await sleep(300);

  // 6b) 数轴系统：## 数轴 实时渲染（刻度/原点 0/正方向箭头/点与动点），翻页 @anim t=3 动点动画，无进度条
  {
    const nlMdE2E = `# 解法一 · 数轴动点\n@meta group=数轴 ease=1 easeNote="用数轴表示动点" knowledge= case=- answer="3"\n## 数轴\n@axis min=-5 max=5 origin=0 step=1 unit=1\n@time 0..4 step=0.05 unit=s\n@param v=2\n@point A at=-3 label="A"\n@point B at=2 label="B"\n@point P at="-3 + v*t" label="P"\n@seg A,P\n## 步骤\n### S1 :conclude\n∵ C1 | 点P从A出发以每秒2个单位向右运动\n@focus cond=C1\n@anim t=3\n∴ 当 t = 3 时，点 P 表示的数是 3。\n@check K1 | let a=-3; v=2; t=3; expect a+v*t=3\n`;
    const nlItem = { id: 'e2e-nl-1', ts: Date.now(), stem: '数轴上点A表示-3，点P从A出发以每秒2个单位向右运动，当t=3时点P表示什么数？', system: 'numberline', answer: '3',
      problem: { stem: '数轴上点A表示-3，点P从A出发以每秒2个单位向右运动，当t=3时点P表示什么数？', conditions: [{ id: 'C1', text: '点P从A出发以每秒2个单位向右运动', kind: 'given', quote: '', source: 'text' }], subQuestions: [{ id: 'Q1', label: '', text: '当t=3时点P表示什么数？', quote: '', figureMode: 'deriveOwn', usesGivenFigure: false }], system: 'numberline', hasFigure: false, figureSpec: null, figureMode: 'deriveOwn' },
      solutions: [{ name: '解法一 · 数轴动点', group: '数轴', ease: 1, easeNote: '用数轴表示动点', caseName: '-', answer: '3', md: nlMdE2E }] };
    await ev(`localStorage.setItem('mathagent.history.v1', ${JSON.stringify(JSON.stringify([nlItem]))}); true`);
    await navigate(fileUrl('dist/index.html'));
    await waitFor(`document.body.innerText.includes('看示例题')`);
    await ev(clickText('历史')); await sleep(350);
    const histNl = await ev(`document.querySelector('.sheet')?.innerText.slice(0, 260) || ''`);
    ok('历史抽屉显示数轴系统记录', histNl.includes('数轴系统') && histNl.includes('数轴上点A'));
    await ev(`document.querySelector('.hist-main')?.click(); true`);
    const nlShown = await waitFor(`!!document.querySelector('.board .nl-svg')`, 6000);
    const nlInfo = await ev(`(() => ({ svg: !!document.querySelector('.board .nl-svg'), ticks: document.querySelectorAll('.board .nl-tick').length, origin: document.querySelector('.board .nl-tick-label.is-origin')?.textContent || '', arrow: !!document.querySelector('.board #nl-arrow'), meta: document.querySelector('.board .nl-meta')?.textContent || '', segs: document.querySelectorAll('.board .nl-seg').length, pts: [...document.querySelectorAll('.board .nl-point')].map(e => ({ id: e.getAttribute('data-point-id'), v: e.getAttribute('data-value') })), sliders: document.querySelectorAll('.motion-bar, .motion-range, .solve input[type=range]').length }))()`);
    const p0 = nlInfo.pts.find(p => p.id === 'P');
    ok('数轴系统画板：刻度 11 个、原点 0、正方向箭头、单位长度说明、A=-3/B=2/P=-3、距离线段，且没有进度条', nlShown && nlInfo.ticks === 11 && nlInfo.origin === '0' && nlInfo.arrow && nlInfo.meta.includes('原点 0') && nlInfo.meta.includes('正方向向右') && nlInfo.meta.includes('单位长度 1') && nlInfo.segs === 1 && nlInfo.pts.length === 3 && nlInfo.pts.find(p => p.id === 'A')?.v === '-3' && nlInfo.pts.find(p => p.id === 'B')?.v === '2' && p0?.v === '-3' && nlInfo.sliders === 0, JSON.stringify(nlInfo).slice(0, 300));
    // 数轴步页：初始在思路阶段（没有思路卡 → 不动，t=min=0）；点底部圆点翻到 S1（@anim t=3）→ 动点 P 实时运动到 3
    await ev(lastDot); 
    const pMoved = await waitFor(`document.querySelector('.board .nl-point[data-point-id="P"]')?.getAttribute('data-value') === '3'`, 5000, 120);
    const nlAfter = await ev(`(() => ({ cur: document.querySelector('.step-stage.current')?.getAttribute('data-sid') || '', pv: document.querySelector('.board .nl-point[data-point-id="P"]')?.getAttribute('data-value') || '', time: document.querySelector('.board .nl-time')?.textContent || '', seg: document.querySelector('.board .nl-seg-label')?.textContent || '' }))()`);
    ok('翻到步骤页（@anim t=3）：数轴上动点 P 实时运动到 3，距离变成 6，t=3.00，无进度条', pMoved && nlAfter.cur === 'S1' && nlAfter.pv === '3' && nlAfter.time.includes('3.00') && nlAfter.seg.includes('距离 = 6'), JSON.stringify(nlAfter));
    await ev(clickText('换一道题')); await sleep(300);
    await ev(clickText('历史')); await sleep(300);
    await ev(clickText('清空本机历史')); await sleep(250);
    await ev(`document.querySelector('.sheet-backdrop')?.click(); true`); await sleep(250);
  }

  // 7) 上传图片 → 预览（本地清晰度软提示）→ 开始识别：随缘池无 Key → KeySheet，且没有任何外部网络请求
  const netBefore = await ev(`performance.getEntriesByType('resource').map(r => r.name).filter(n => /^https?:/.test(n))`);
  const doc = await raw('DOM.getDocument', { depth: 1 });
  const inputs = await raw('DOM.querySelectorAll', { nodeId: doc.root.nodeId, selector: 'input[type=file][accept="image/*"]:not([capture])' });
  ok('相册文件输入存在（file:// 回退入口）', inputs.nodeIds.length >= 1);
  const upFile = path.join(dl, pngs[0]);
  const resolved = await raw('DOM.resolveNode', { nodeId: inputs.nodeIds[0] });
  await raw('DOM.setFileInputFiles', { objectId: resolved.object.objectId, files: [upFile] });
  ok('选图后进入「确认照片」预览', await waitFor(`document.body.innerText.includes('确认照片')`));
  const pv = await ev(`document.querySelector('.preview-card')?.innerText.slice(0, 300) || ''`);
  console.log('  preview:', pv.replace(/\n/g, ' | ').slice(0, 150));
  ok('预览含本地清晰度提示（重拍 / 仍然使用）与开始识别按钮', pv.includes('重拍') && pv.includes('仍然使用') && pv.includes('开始识别与判断'));
  await ev(clickText('开始识别与判断'));
  const sheet = await waitFor(`!!document.querySelector('.keysheet')`, 7000);
  const ks = await ev(`document.querySelector('.keysheet')?.innerText.slice(0, 300) || ''`);
  ok('随缘池无 Key 时弹出 KeySheet（三步领免费 Key 引导 + 测试并继续）', sheet && ks.includes('三步领免费 Key') && ks.includes('测试并继续'), ks.replace(/\n/g, ' | ').slice(0, 90));
  const netAfter = await ev(`performance.getEntriesByType('resource').map(r => r.name).filter(n => /^https?:/.test(n))`);
  ok('无 Key 时零外部网络请求（仅在用户填 Key 并测试后才发请求）', (netAfter?.length ?? -1) === 0 && (netBefore?.length ?? -1) === 0, JSON.stringify(netAfter));

  // 7b) 填入 Key → 拉取模型（用假 fetch 在页面里模拟，不访问真实厂商）：诊断问题 + 支持/不支持分类
  await ev(`(() => { const inp = document.querySelector('.keysheet .key-row input'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(inp, 'sk-fake-for-e2e'); inp.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await ev(`(() => {
    window.__realFetch = window.fetch;
    const fake = ['glm-4v-plus', 'glm-4-plus', 'text-embedding-3', 'cogview-4', 'glm-4-flash'];
    window.fetch = async (url, opts) => {
      if (String(url).includes('/models')) return new Response(JSON.stringify({ data: fake.map(id => ({ id })) }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      return window.__realFetch(url, opts);
    };
    return true;
  })()`);
  await ev(clickText('拉取模型列表'));
  const pullShown = await waitFor(`!!document.querySelector('.keysheet .pull-report.ok')`, 6000);
  const pr = await ev(`(() => {
    const rep = document.querySelector('.keysheet .pull-report');
    const groups = [...document.querySelectorAll('.keysheet .fit-group')].map(g => ({ title: g.querySelector('.fit-badge')?.textContent || '', items: [...g.querySelectorAll('code')].map(c => c.textContent) }));
    const inputs = [...document.querySelectorAll('.keysheet .grid-2 input')].map(i => i.value);
    return { cls: rep?.className || '', text: rep?.innerText || '', groups, inputs };
  })()`);
  ok('拉取模型后显示三类：识图+推理 / 仅文字推理 / 不支持当前 Agent', pullShown && pr.groups.length === 3 && pr.groups[0].items.includes('glm-4v-plus') && !pr.groups[1].items.includes('glm-4v-plus') && pr.groups[1].items.includes('glm-4-plus') && pr.groups[1].items.includes('glm-4-flash') && pr.groups[2].items.includes('text-embedding-3') && pr.groups[2].items.includes('cogview-4') && pr.text.includes('支持本 Agent 全流程') && pr.text.includes('不支持当前 Agent'), JSON.stringify(pr.groups).slice(0, 240));
  ok('拉取模型后自动预选识图模型与推理模型', pr.inputs[0] === 'glm-4v-plus' && pr.inputs[1] === 'glm-4-plus', JSON.stringify(pr.inputs));
  await ev(`(() => { window.fetch = async () => { throw new TypeError('Failed to fetch'); }; return true; })()`);
  await ev(clickText('拉取模型列表'));
  const failShown = await waitFor(`!!document.querySelector('.keysheet .pull-report.bad')`, 6000);
  const failTxt = await ev(`document.querySelector('.keysheet .pull-report.bad')?.innerText || ''`);
  ok('拉取失败时讲清遇到的问题（跨域/网络/Base URL 排查，不说死成厂商结论）', failShown && failTxt.includes('拉取模型列表时遇到问题') && failTxt.includes('跨域') && failTxt.includes('不代表别家') && failTxt.includes('Base URL'), failTxt.replace(/\n/g, ' | ').slice(0, 120));
  await ev(`(() => { window.fetch = window.__realFetch; return true; })()`);
  const netEnd = await ev(`performance.getEntriesByType('resource').map(r => r.name).filter(n => /^https?:/.test(n))`);
  ok('拉取模型全程未访问真实厂商（模拟数据）', (netEnd?.length ?? -1) === 0, JSON.stringify(netEnd));
  await ev(clickText('关闭'));

  ok('全程无未捕获异常 / 控制台错误', errors.length === 0, errors.slice(0, 3).join(' ;; '));
  const pass = report.filter((r) => r.pass).length;
  console.log(`\nSUMMARY ${JSON.stringify({ pass, fail: report.length - pass })}`);
  exitCode = pass === report.length ? 0 : 1;
} catch (e) {
  console.error('E2E 异常：', e?.message || e);
  exitCode = 1;
} finally {
  try { ws?.close(); } catch { /* */ }
  await cleanup();
}
process.exit(exitCode);
