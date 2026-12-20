# 图例重绘（Figure Layout）

> 解决的问题：题目给了图例时，识图模型从照片里估读的坐标精度很差（射线偏差、位置歪斜），而且「点在内部还是外部」「射线在角内还是角外」这类**分类讨论**必须按图例画的构型来定。所以不能把图例估读的坐标直接粘到画板上，而要：**先读出图例构型 → 再按构型与已知条件用本地几何重新算准坐标重画 → 讲解模型也按同一构型选情况**。

## 流程

1. **识图（`P1_OCR_PROMPT`）**：除原来的 `points/elements/marks/texts` 外，额外输出 `figureSpec.layout`（图例构型）。坐标只求大致朝向，不要求精确。
2. **重绘（`src/render/layout.ts` → `relayoutFigureSpec`）**：`buildProblem()` 里调用。按 `layout` 的约束重算各点坐标，写回 `figureSpec.points`；画板、核对页、历史回放都用重绘后的规格。
3. **讲解（`solveProblem`）**：把 `figureLayoutNotes(problem.figureSpec)` 生成的【图例构型】连同重绘后的 figureSpec 一起发给模型，要求分类讨论以图例构型为准并写明依据。

## `FigureLayout` 字段

| 字段 | 含义 | 例子 |
|---|---|---|
| `notes` | 给讲解模型看的位置关系说明（自由文本） | `["OC 在 ∠AOB 内部"]` |
| `rayOrders` | 顶点处射线按**逆时针**顺序（经过的点名，不含顶点） | `[{ at:"O", rays:["A","C","B"] }]` → OC 在 ∠AOB 内部；`["A","B","C"]` → OC 在外部 |
| `angles` | 已知精确角（图上标注或题干给出） | `[{ at:["A","O","B"], deg:90 }]` |
| `rightAngles` | 直角记号（同时按 90° 约束并补直角记号） | `[["A","O","B"]]` |
| `bisectors` | 角平分线：`ray` 平分 ∠`from``at``to`；`ray` 没写进 `rayOrders` 时自动插到 from..to 之间 | `{ at:"O", ray:"M", from:"A", to:"C" }` |
| `angleRatios` | 角度相等/倍数关系 | `parts:[["A","O","C"],["C","O","B"]], ratio:[1,2]` |
| `pointOrders` | 共线点从一端到另一端的顺序 | `[["A","M","B"]]` |
| `midpoints` | 线段中点 | `{ point:"M", of:["A","B"] }` |
| `lengths` | 已知线段长度（只用于确定比例，重绘时统一缩放） | `{ a:"A", b:"M", len:3 }` |
| `lengthRatios` | 线段长度比例 | `parts:[["A","M"],["M","B"]], ratio:[1,1]` |

没有的字段可省略或 `[]`；字母必须与 `points` 里的点一致。没有 `layout` 时只从射线元素推断顶点处顺序（兜底写进构型说明），坐标不变，不影响旧行为。

## 算法（不依赖外部库）

- **角度构型（`relayoutVertex`）**：顶点位置不动；把顶点处相邻射线的夹角作为未知量 `g[i]`（间隙），初始值取照片估读的大致朝向（决定图形旋转方向；估读顺序与图例顺序冲突时退回均匀间隙）。
  - `∠AOB=deg` → 对应间隙之和 = deg（直角 = 90）；`∠(part0):∠(part1)=r0:r1` → `r1·part0 − r0·part1 = 0`；`OM 平分 ∠AOC（M 在 A、C 之间）` → `∠AOM − ∠MOC = 0`。
  - 线性方程组用 Kaczmarz 迭代投影求解（保持每个间隙 ≥ 0.5°）。
  - 各射线上的点放在 `顶点 + 半径·(cos θ, −sin θ)`，半径沿用估读径向距离（只影响长短、不影响角度）并收进画布。
- **线段构型（`relayoutLine`）**：共线点顺序以 `pointOrders` 为准；相邻点间距为未知量；`midpoints` 给等距方程，`lengths` 给绝对长度方程，`lengthRatios` 给比例方程；求解后按方向映射到画布内合适长度（≤460px）。
- **重绘后保证**：`∠AOB = 90°`、`OM` 精确平分、`M` 精确在中点、`OC` 在内部/外部与图例一致（误差 < 0.5°，见自测 `[12]`）。

## 示例：`OC` 在 ∠AOB 内部 vs 外部

```
∠AOB=90°, ∠AOC=30°，图例里 OC 在 ∠AOB 内部
layout: { rayOrders:[{at:"O", rays:["A","C","B"]}], angles:[{at:["A","O","B"],deg:90},{at:["A","O","C"],deg:30}] }
重绘结果：∠AOB=90°，∠AOC=30°，∠COB=60°
构型说明：在顶点 O 处，射线按逆时针顺序为 OA → OC → OB（即射线 OC 在 ∠AOB 内部）；∠AOB = 90°；∠AOC = 30°
```

若图例里 OC 在 OB 的另一侧：

```
layout: { rayOrders:[{at:"O", rays:["A","B","C"]}], angles:[{at:["A","O","B"],deg:90},{at:["B","O","C"],deg:30}] }
重绘结果：∠AOB=90°，∠BOC=30°，∠AOC=120°
构型说明：在顶点 O 处，射线按逆时针顺序为 OA → OB → OC（即射线 OB 在 ∠AOC 内部）…
```

`relayoutFigureSpec` 在 `buildProblem` 中对所有 OCR 结果生效；`DEMO_OCR` 等示例本身已是精确坐标，无 `layout`，保持原样。自测 `[12]` 共 12 项覆盖内部/外部/平分线/角度比例/中点/无 layout 不变/buildProblem 自动重绘。
