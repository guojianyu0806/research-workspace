# 研序国赛版 · 引用图谱前端设计与动效协作方案

本说明面向「传智杯 AI 大模型创新应用挑战赛」国赛版前端协作，基于当前工作区 `codex/national-finals-yanxu` 检出的已跟踪源文件（`index.html`、`explore.js`、`explore.css`、`graph-3d.js`、`graph.py`、`modern-theme.css`、`navigation-motion.css`、`navigation-motion.js`、`shell.css`、`shell.js`、`styles.css` 与 `README.md`）整理。

2026-12-07 首轮完成样式层与方案初稿；2026-12-09 完成与 Codex 的协同实现（3D 建模渲染、后端布局防御、前端交互收尾）、两轮 Codex 全量总审查及两轮实机浏览器终审验收（详见第 4、5 节）。

---

## 1. 评审链路诊断与修正优先级

从评审打开工作台到完成「三维浏览 → 核验引用 → 跳转原文 → 返回图谱」闭环，关键路径为：

1. 进入工作台并点击顶部导航 **引用图谱**（`button[data-module="graph"]`）；
2. 查看语料统计条（`.ex-graph-scope`）与图谱主视觉区（`.ex-graph-host`）；
3. 切换 **平面 / 3D** 模式（`.ex-graph-view-switch`），通过拖拽/方向键旋转、滚轮/按钮缩放探索节点与引用边；
4. 点击核心论文节点或有向引用边，阅读右栏证据详情（`.ex-graph-details`）；
5. 点击 **查看第 N 页的原文依据 →** 跳回 PDF 原页高亮定位，并通过 **← 返回引用图谱** 恢复图谱与滚动现场。

对照现有代码，识别出以下需优先修正的体验问题：

| 优先级 | 问题定位（源码依据） | 评审现场影响 | 处理归属 |
| --- | --- | --- | --- |
| **P0** | 新增 3D 控件与 SVG 类缺少样式（`.ex-graph-view-switch`、`.ex-graph-mode-button`、`.ex-graph-mode-hint`、`.ex-spatial-node`、`.ex-spatial-edge` 未在 `explore.css`/`modern-theme.css` 定义） | 模式切换按钮退化为原生默认按钮，激活态不明；操作提示条无视觉边界；3D 节点与边缺少指针态与焦点环 | **本轮 CSS 已实现**（待 Codex 在 `index.html` 挂载） |
| **P0** | 原文跳转按钮视觉层级过弱（`explore.js` L72 使用无边框 `.ex-text-button`），而被视为次要参考的 `.ex-method` 默认展开（L522 `method.open = true`） | 核心价值动作「查看第 N 页的原文依据 →」被埋没在正文之下，评审第一眼不易识别可点击的原文定位闭环 | **本轮 CSS 已提升证据卡与跳转 CTA 层级**；`.ex-method` 选择后自动折叠建议由 Codex 接线 |
| **P0** | 浮动工具栏在窄屏遮挡图谱（`explore.css` L86/L181 将 `.ex-graph-toolbar` 绝对定位在右上角；加入模式切换器后总宽约 330px） | 在 `390px` 手机/分屏宽度下会覆盖图谱顶部节点或挤压溢出 | **本轮 CSS 已在 `<=720px` 容器 / `<=679px` 视口转为顶部停靠栏** |
| **P0** | 默认进入模式为 `2d`（`explore.js` L481 `let mode = "2d"`） | 评审进入「引用图谱」时首屏看不到国赛新增的 3D 透视布局，需主动发现并点击切换 | **待 Codex 决策与接线**（见第 5 节，注意兼容既有 2D 自动化测试） |
| **P1** | 3D 场景视觉与 2D 点阵底纹冲突（`.ex-graph-host` 始终铺设 2D 点阵，叠加 `graph-3d.js` 透视地板网格后显得杂乱）；图例圆点样式与 3D 球体不一致 | 景深层次不清，球体立体感与空间方向感被背景点阵干扰 | **本轮 CSS 已按 `data-graph-mode` 区分 2D 制图纸与 3D 透视舞台，并同步图例色标** |
| **P1** | 3D 节点悬停/聚焦时不显示论文标题（`graph-3d.js` L155 仅对选中项或初始 Rank 1 设 `visibility="visible"`）；SVG 焦点环缺失且易被 `.ex-graph-visual` 的 `overflow: hidden` 裁切 | 评审悬停或 Tab 遍历 3D 节点时只能等待慢速原生 `<title>` 提示；键盘聚焦 3D 画布（方向键旋转入口）时缺少明显轮廓 | **本轮 CSS 已通过高优先级规则在 `:hover`/`:focus-visible` 即刻显影标题，并为画布与图元补齐内嵌式/光晕焦点反馈** |
| **P1** | `styles.css` L12 的全局 `button:disabled` 背景色会污染工具栏内的禁用按钮（`3D` 不可用、缩放到达极值或空态复位时） | 禁用态出现突兀的灰底矩形块，破坏分段切换与工具栏精致度 | **本轮 CSS 已在 `.explore-graph` 作用域内修正各禁用按钮态** |
| **P2** | 3D 边悬停时线条变色但箭头沿用默认 marker 颜色；2D 边 `aria-label` 缺少起止文献名且未写 `aria-pressed`；移动端点击节点后右栏在视口下方更新不易察觉 | 细节一致性与窄屏交互反馈可进一步打磨 | **已列为 Codex 建议增强项**（第 5 节） |

---

## 2. 国赛现场展示路径（控制在 2 分钟以内）

目标时长：**约 1 分 45 秒（105 秒）**，全程围绕「真实可核验引用 → 三维透视洞察 → 原文页码闭环 → 平面对照严谨性」展开，不依赖模型现算等待。

| 时间段 | 步骤与操作 | 评审看到的画面与讲解重点 |
| --- | --- | --- |
| **0:00 – 0:15**（15s） | 打开本地工作台，点击顶部 **引用图谱** 模块。 | 首屏呈现语料范围条（本地文献数、外部书目数、已确认引用条数与生成时间）、图谱主视觉区与右栏引导卡，直接点明「每一条连线都来自真实 PDF 参考书目核对，不自动臆造连线」。 |
| **0:15 – 0:40**（25s） | 切至 **3D** 视图（若已默认 3D 则直接操作），鼠标缓慢拖拽空白处旋转视角，并轻点 `+` 或滚轮适度放大。 | 透视地板与球体按深度排序呈现层次，局域 PageRank 越高球体越大；悬停任意球体即刻浮现论文标题，说明空间距离由真实引用关系驱动。 |
| **0:40 – 1:05**（25s） | 点击核心高排位节点（如 Rank 1 本地论文），快速扫视右栏 `LOCAL DOCUMENT` 指标卡与「相关引用」列表，再点击其中一条出边/入边（或直接点击图中的有向引用弧线）。 | 节点与关联端点点亮为暖琥珀色，非相关连线自动降噪；右栏切换为 `CITATION EVIDENCE` 琥珀色证据视图，展示 `A → B` 引用方向、匹配依据（arXiv ID / DOI / 完整标题）及参考书目原文摘录卡。 |
| **1:05 – 1:30**（25s） | 点击证据卡底部的 **查看第 N 页的原文依据 →**，进入 PDF 原文页并确认高亮框，随后点击左上角 **← 返回引用图谱**。 | 展示端到端溯源闭环：从三维宏观网络一键直达原始 PDF 精确页码与证据框；返回后原有图谱模式、选中项与滚动位置完整保留。 |
| **1:30 – 1:45**（15s） | 点击分段开关切回 **平面** 模式，并展开右栏 **尚未确认的关系**（可选快速演示方向键旋转与复位）。 | 说明系统同时保留 2D 平面视图以兼顾高频核对与无障碍浏览；未确认关系诚实保留不强行连线，体现科研工具的边界意识与严谨性。 |

> 降级预案：若现场数据为空或 3D 坐标缺失，系统自动回落 2D 并通过 `.ex-graph-mode-hint` 与 `.ex-empty` 清晰说明原因，不出现空白报错页。

---

## 3. 整体界面表达、视觉层级与动效节奏决策

### 3.1 色彩与视觉语义（完全复用 `modern-theme.css`）

保持全站「明净学术工作台（Light Mode）」气质，不引入违和的深黑霓虹大屏风格，三类语义色严格分工：

- **钴蓝（`--primary: #315ce6`）**：视图切换（`平面 / 3D`）、缩放复位、节点身份标签、键盘焦点环。
- **深青/矿石青（`#164563` / `--ready: #08776d`）**：本地已解析论文（与 `graph-3d.js` 本地 3D 球体径向渐变及全站就绪态一致）。
- **暖琥珀（`--evidence: #8c581b` / `#b6682d`）**：选中节点与引用边、引用方向条、原文摘录卡与「查看第 N 页的原文依据 →」主行动按钮。

### 3.2 图谱主视觉区（`.ex-graph-visual` / `.ex-graph-host` / `.ex-graph-3d`）

- **舞台氛围区分**：
  - `2d` 模式保留克制的制图纸点阵背景；
  - `3d` 模式移除 2D 点阵，改为浅蓝灰微径向景深光场，使 `graph-3d.js` 的透视地板网格和球体高光自然浮现。
- **边与箭头清晰度**：
  - 2D 默认边透明度由 `0.5` 提至 `0.72`、线宽 `1.5px`；存在选中项时，通过 `:has(.is-selected)` 将非相关边柔化至 `0.32`，突出当前路径与箭头方向（与 3D 模式的 `.33` 降噪策略统一）。
  - 3D 节点悬停/聚焦时仅叠加柔和投影与描边增粗，不覆盖 JS 动态写入的球体径向渐变 `fill`，且立即揭示隐藏的论文标题 `<text>`。
- **工具栏与提示条**：
  - 桌面宽屏使用半透明毛玻璃浮岛（`.ex-graph-toolbar`）；窄容器/移动端转为无遮挡的顶部停靠栏。
  - `.ex-graph-view-switch` 采用双格等宽分段控件，纯 CSS `::before` 滑块随 `[data-graph-mode="2d"|"3d"]` 平滑滑动，并与 `navigation-motion.js` 保持前向兼容（若后续接入 `[data-motion-ready]` 会自动退让）。
  - `.ex-graph-mode-hint` 位于画布与图例之间，作为独立状态提示带，永不遮挡图谱内容。

### 3.3 证据详情右栏（`.ex-graph-details`）的三层信息层级

1. **第一层级（当前核验焦点 `.ex-graph-selection`）**：
   - 未选中态呈现柔和虚线引导卡，明确提示点击节点或连线；
   - 选中节点时以钴蓝标签 + 等宽指标卡 + 带左色条的「相关引用」列表按钮引导下钻；
   - 选中引用边时切换为暖琥珀 `CITATION EVIDENCE` 视图，将「查看第 N 页的原文依据 →」升级为整行 44px 触控高度的琥珀色胶囊行动按钮，悬停转为实心琥珀白字并轻微上浮。
2. **第二层级（`.ex-unresolved`）**：折叠卡片承载「尚未确认的关系」，内部原文引用同样继承清晰的证据定位按钮。
3. **第三层级（`.ex-method`）**：放入浅灰次级卡片并收敛字号与对比度，即使初始 `open`，视觉权重也稳定退居证据卡之后。
4. **宽屏粘性阅读**：在 `@container (min-width: 1001px)` 下，右栏增宽至 `340px`（超宽屏 `372px`）并启用 `position: sticky` 与独立滚动，翻看多条证据摘录时左侧图谱保持原地可参照。

### 3.4 动效节奏规范

复用 `navigation-motion.css` 的统一曲线 `cubic-bezier(.2, 0, 0, 1)`，坚持「快响应、短收敛、不干扰拖拽」原则：

- **瞬时按压反馈（`80ms–110ms`）**：按钮 `:active` 轻微按压缩放（`0.94–0.985`），相关引用项悬停右移 `2px`。
- **状态与切换过渡（`140ms–220ms`）**：分段开关滑块 `220ms`；证据卡切换入场 `ng-detail-reveal`（`180ms`，仅 `4px` 位移）；切换 2D/3D 挂载新 SVG 时 `ng-stage-enter`（`240ms`）。
- **零拖拽干扰约束**：严格不对 3D 球体 `r`、`transform` 或连线路径 `d` 施加 CSS transition，确保指针拖拽与方向键旋转维持原生帧率。

### 3.5 五类边界与无障碍覆盖

- **空状态 / 加载态 / 失败回退**：沿用 `.ex-graph-visual:has(.ex-graph-host > .ex-empty) .ex-graph-toolbar { display: none; }` 隐藏无用控件，`.ex-graph-mode-hint[hidden]` 自动隐藏；空态图标增加柔光同心环并收敛留白。
- **390px 窄屏**：`@media (max-width: 430px)` 下壳体左右留白收紧至 `14px`，顶部「更新引用图谱」按钮通栏 `44px` 高；工具栏转为顶部停靠条，实算单行宽约 `298px–308px`（小于 `340px` 内宽，且保留 `flex-wrap: wrap` 兜底）；图谱高度收敛为 `min-height: 320px; max-height: 54dvh`，保证首屏可见画布与操作提示且无横向滚动溢出。
- **键盘导航**：为 `.ex-graph-3d:focus-visible` 与 `.ex-network-svg:focus-visible` 提供内嵌式钴蓝焦点框（`outline-offset: -3px` + 内阴影），避免被 `overflow: hidden` 裁切；为 3D/2D 的 `role="button"` 节点与边提供高对比度钴蓝光晕焦点态，并同步显影 3D 节点标题。
- **触摸操作**：`@media (pointer: coarse)` 将模式按钮、缩放按钮、复位按钮、相关引用按钮与原文定位按钮全部保障至 `>= 44px` 命中高度（缩放按钮 `>= 44px × 44px`），兼顾无双指缩放时通过按钮缩放的高频需求。
- **减少动态效果**：`@media (prefers-reduced-motion: reduce)` 下全局关闭 `.explore-graph` 及其伪元素的 `animation`、`transition` 与悬停/按压位移缩放，同时完整保留滑块位置切换、颜色高亮、光晕和 3D 标题显影。

---

## 4. 协同已完成项（2026-12-09 终审定版）

本轮采用「前端主审主导交互/样式/终审验收 + Codex 负责 3D SVG 建模与后端布局 + 返工后再走 Codex 总审查与实机复验」的闭环流程，共落地以下变更：

1. **样式与微动效层**（`research_workspace/static/national-graph.css` + `research_workspace/static/index.html`）：
   - 在 `index.html` 中置于 `modern-theme.css` 之后挂载 `national-graph.css?v=20261209-national3`，同步刷新 `graph-3d.js` 与 `explore.js` 缓存参数；
   - 顶栏按钮反馈、`.ex-graph-scope` 语料状态条、宽屏 `340px`/`372px` 右栏配比与粘性阅读容器（含 `scroll-margin-top: 12px`）；
   - `.ex-graph-toolbar` 浮岛/顶部停靠双形态、`.ex-graph-view-switch` 分段滑块（纯 CSS 滑块兼容 `data-graph-mode` 与 `[data-motion-ready]`）、缩放与复位控件；
   - `.ex-graph-host` 2D 制图纸与 3D 景深舞台双氛围、`.ex-graph-mode-hint` 状态提示条与随模式同步的 3D 球体图例；
   - 3D 边通过共享 CSS 变量 `--spatial-edge-color` 同步驱动 `.ex-spatial-edge-line` 与每边独立 `.ex-spatial-edge-arrow`，消除悬停/聚焦/选中期间的曲线与箭头色差；新增 `.ex-spatial-labels` / `.ex-spatial-label` 独立标题图层样式（显隐由 JS `visibility` 单一控制）；
   - `.ex-graph-details` 三层信息层级、琥珀色证据摘录卡与 `44px` 高显性「查看第 N 页的原文依据 →」行动按钮；
   - 空态、390px 窄屏、`pointer: coarse` 触控目标与 `prefers-reduced-motion: reduce` 规则全覆盖。
2. **前端交互与无障碍增强**（`research_workspace/static/explore.js`）：
   - 当 `spatialAvailable === true` 且用户未显式切换模式时默认进入 `3d` 视图；一旦用户显式点击切换（含加载期间点击当前模式），`userSelectedMode` 记住用户选择并在刷新后保持；无 3D 数据或挂载异常时静默回退 `2d`；
   - 首次选中节点/连线后自动折叠 `.ex-method`，让证据摘录与原文跳转按钮直接位于首屏焦点；
   - 新增基于实际渲染几何（`asideTop >= visualBottom - 8`）的 `revealDetailOnNarrowViewport()`，在 `@container (max-width: 1000px)` 与 `@media (max-width: 959px)` 两种单栏堆叠触发场景下均温和滚动展示证据栏，并尊重 `prefers-reduced-motion: reduce`；
   - `.ex-graph-selection` 增加 `aria-live="polite"`；2D 边补齐含起止标题的 `aria-label`、`aria-pressed` 同步与 `fill="context-stroke"` 箭头同色。
3. **3D 建模渲染与后端布局加固**（由 Codex 协同设计并经双轮审查）：
   - `research_workspace/static/graph-3d.js`：每边独立 `<marker>` + `--spatial-edge-color` 变量同色；新增 `citationPath()` 沿真实二次 Bézier 曲线精确二分裁剪球面端点并兼容自环与近距离/重合投影；新增位于球体之上的独立 `<g class="ex-spatial-labels">` 标题图层（解决首轮实机截图中前景球体遮挡深层激活节点标题的问题）；优化 `paintedOrder` / `paintedLabelOrder` 深度排序与键盘焦点保护；增加包围球 `pixelsPerUnit` 初始入框、防负/非有限 `safePageRank`、`setZoom` 有限数校验与 `AbortController` 统一监听清理；
   - `research_workspace/graph.py`：`citation_scene()` 忽略缺失/悬空端点边与自环度数，BFS 邻接按 `sorted(new_neighbors)` 确定性遍历；
   - `tests/test_graph.py`：新增 16 项 3D 布局与接口边界回归测试（空图、单节点、自环、互引、循环、多连通分量、悬空边、输入不可变、32 节点 chain/star/cycle/complete 乱序稳定性、`layout=2d` 与 `layout=4d -> 422`）。

---

## 5. 双轮审查与最终验收记录（2026-12-09）

### 5.1 审查—返工—复审闭环

- **第一轮 Codex 总审查**：`VERDICT: PASS`（P0/P1/P2 均为 0），提示 2 处边界（加载中同模式点击偏好、窄容器与视口断点一致性）。
- **第一轮实机浏览器验收**：大部分项通过，但视觉审阅截图发现 1 处真实 3D 遮挡缺陷——选中 `3 → 1` 引用边时，前景蓝色节点 4 覆盖并裁切了较深节点 3 标题左侧文字。随即退回返工：协同 Codex 在 `graph-3d.js` 引入独立 `ex-spatial-labels` 图层并清理 `national-graph.css` 旧 `text:last-of-type` 选择器，同时收紧 `explore.js` 上述 2 处边界并升级缓存版本至 `?v=20261209-national3`。
- **第二轮 Codex 全量复审**：`VERDICT: PASS`（P0/P1/P2 均为 0），确认标题遮挡、模式偏好、单栏几何判定与后端变更均无已知回归。
- **第二轮实机浏览器终审复验**：全部视觉截图与交互闭环复验通过，**最终验收结论：PASS**。

### 5.2 验收结果明细

- [x] **自动化回归与静态校验**：`node --check graph-3d.js / explore.js` 通过；`national-graph.css` 括号平衡 `163/163`、规则全部限定于 `.explore-graph`；`pytest -o addopts='' -q tests/test_graph.py` **35 passed**（0 failed）。
- [x] **桌面端渲染（1440×900）**：默认进入 3D 视图，分段滑块、景深舞台、右栏粘性滚动与三层信息层级清晰，零横向溢出，0 控制台/网络报错。
- [x] **3D 交互、独立标题层与箭头同色**：拖拽旋转、缩放/复位、方向键旋转、Tab 焦点框不裁切均正常；选中 `3 → 1` 边后，节点 3 标题完整悬浮于节点 4 之上零裁切，悬停节点 2 即时显示标题且移开后恢复隐藏；3D 边在悬停与选中状态下曲线与箭头颜色一致。
- [x] **原文定位往返闭环**：点击 `44px` 高的「查看第 2 页的原文依据 →」成功打开 PDF 第 2 页并定位琥珀色 `原文证据` 高亮框；点击「返回引用图谱」完整恢复 3D 模式、选中边与 `CITATION EVIDENCE` 面板。
- [x] **2D 平面视图与偏好保持**：切换至 `平面` 模式后 2D 图谱、选中琥珀色连线与 `context-stroke` 箭头均清晰渲染；点击「更新引用图谱」后保持用户选定的 `2d` 模式不跳回。
- [x] **390px 窄屏（390×844）与防串扰**：工具栏自动转为顶部停靠单行条（`toolbar.bottom = 255.09 <= host.top + 2`），零遮挡节点、零横向溢出；点击节点后右栏详情自动平滑滚入视口；切至「发现与追踪」模块确认零样式串扰。
- [x] **空库状态**：在隔离新账号 `EmptyCheck`（0 文献）下确认显示 `.ex-empty` 居中空态，`.ex-graph-toolbar` 与 `.ex-graph-mode-hint` 均隐藏，0 报错。
- [ ] **运行期 `prefers-reduced-motion: reduce` 媒体模拟（边界说明）**：当前内置浏览器沙箱不支持 `page.emulateMedia`，故未做运行期媒体查询切换截图；已通过 `national-graph.css` 静态规则核对（全局禁用 `.explore-graph` 及伪元素 `animation`/`transition`/交互位移）及 `explore.js` 滚动 `behavior: reduced ? "auto" : "smooth"` 代码审查确认逻辑完整，建议在真机 Chrome DevTools Rendering 面板做一次快速目视确认。

### 5.3 待留存的本地版本收尾

- 以上改动均位于当前 `codex/national-finals-yanxu` 工作区，尚未执行 `git commit` 或外部推送；可按 `AGENTS.md` 规范经人工确认后分阶段本地提交。
