// 把构建产物 dist/index.html 复制成互传用的单文件 math-agent.html（项目根目录）
import { copyFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = resolve(root, 'dist', 'index.html');
const dst = resolve(root, 'math-agent.html');
copyFileSync(src, dst);
const kb = (statSync(dst).size / 1024).toFixed(1);
console.log(`已生成 ${dst}（${kb} kB）—— 直接发给同学，双击用浏览器打开即可。`);
