// E2E 用：生成一条「与 doSolve 成功后写入结构一致」的本机历史记录，供历史抽屉恢复测试使用。
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DEMO_OCR, DEMO_MD, DEMO_MD_2 } from '../src/store';
import { buildProblem } from '../src/ai/pipeline';

const problem = buildProblem(DEMO_OCR);
const item = {
  id: 'seed-1', ts: Date.now(), stem: problem.stem, system: problem.system, answer: '∠MON=45°', problem,
  solutions: [
    { name: '解法一 · 整体法', group: '整体法', ease: 1, easeNote: '不设未知数，把两个“一半”合起来看', caseName: '-', answer: '∠MON=45°', md: DEMO_MD },
    { name: '解法二 · 设元法', group: '设元法', ease: 2, easeNote: '设 ∠AOC = x，用一个字母表示两个一半', caseName: '-', answer: '∠MON=45°', md: DEMO_MD_2 },
  ],
};
writeFileSync(fileURLToPath(new URL('./seed-history.json', import.meta.url)), JSON.stringify(item), 'utf8');
