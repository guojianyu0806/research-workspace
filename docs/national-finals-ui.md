# 研序国赛版 · 引用图谱前端设计与动效协作方案

本说明面向「传智杯 AI 大模型创新应用挑战赛」国赛版前端协作，基于当前工作区 `codex/national-finals-yanxu` 检出的已跟踪源文件（`index.html`、`explore.js`、`explore.css`、`graph-3d.js`、`modern-theme.css`、`navigation-motion.css`、`navigation-motion.js`、`shell.css`、`shell.js`、`styles.css` 与 `README.md`）整理。

本轮仅新增两份文件：样式增强层 `research_workspace/static/national-graph.css` 与本设计协作文档；未修改已有 HTML/JS/配置，亦未产生 Git 提交。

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

## 4. 本轮已完成项

1. **新增样式层** `research_workspace/static/national-graph.css`（全部规则限定在 `.explore-graph` 作用域内）：
   - 顶栏按钮反馈与 `.ex-graph-scope` 语料状态条；
   - `.ex-graph-layout` 宽屏配比与 `.ex-graph-details` 粘性阅读容器；
   - `.ex-graph-toolbar` 浮岛/停靠双形态、`.ex-graph-view-switch` 分段滑块（兼容 `data-graph-mode` 与未来 `data-motion-ready`）、`.ex-graph-mode-button[data-graph-view]`、`aria-pressed`、缩放按钮、等宽缩放读数与复位按钮；
   - `.ex-graph-host` 的 2D/3D 双舞台背景与 `.ex-graph-mode-hint`、动态 `.ex-graph-legend`；
   - `.ex-graph-3d` 球体/连线悬停与焦点反馈、悬停/聚焦即刻显影 3D 标题，以及 2D 图谱边清晰度与上下文降噪；
   - `.ex-graph-details` 三层信息结构、琥珀色证据摘录卡与高显性原文定位按钮；
   - 空态、390px 窄屏、`pointer: coarse` 触控目标与 `prefers-reduced-motion: reduce` 全覆盖。
2. **新增协作说明** `docs/national-finals-ui.md`（本文档）。
3. **静态自检**：已核对 CSS 括号匹配与全部选择器同 `explore.js`、`graph-3d.js`、`explore.css`、`modern-theme.css`、`styles.css` 的类名/属性一致，确认未修改任何既有文件。

---

## 5. 待 Codex 接线与验收事项

### 5.1 必做接线（P0）

1. **挂载样式表**：在 `research_workspace/static/index.html` 中，于 `modern-theme.css` **之后**加入：
   ```html
   <link rel="stylesheet" href="/static/national-graph.css?v=20261207-national-graph1">
   ```
2. **确认默认首屏视图模式（`explore.js` L481 / L868）**：
   - 现状默认 `let mode = "2d"`。建议评估在 `spatialAvailable === true` 且用户尚未手动切换过模式时默认展示 `"3d"`（失败或不可用时沿用现有逻辑静默回退 `"2d"`），让国赛评审进入即见三维图谱；
   - 若现有浏览器自动化测试断言初次打开为 2D 节点选择器（`.ex-network-node`），则保留默认 `"2d"` 或同步更新专项测试。

### 5.2 建议的轻量 HTML/JS 增强（P1/P2，可选）

1. **3D 边悬停/聚焦箭头同色（`graph-3d.js` L71）**：将 `<marker>` 内 `<path>` 的 `fill` 设为 `context-stroke`（或为 hover/focus 切换激活箭头），使鼠标悬停或键盘聚焦 3D 引用边时箭头与线段同步变为琥珀色/钴蓝色。
2. **选中后自动折叠方法说明（`explore.js` L522 / L680–687）**：当用户首次点击节点或连线（或处于 `<=959px` 单栏模式）时，将 `method.open = false`，减少右栏高度占用，确保「查看第 N 页的原文依据 →」更直接处于首屏可视区。
3. **窄屏选中后反馈引导（`explore.js`）**：在单栏堆叠模式下（`window.matchMedia('(max-width: 959px)').matches`），点击图谱节点或连线后可温和滚动 `.ex-graph-details` 顶部入屏（尊重 `prefers-reduced-motion: reduce` 时用 `behavior: "auto"`），避免移动端用户误以为点击无响应。
4. **2D 边无障碍对齐（`explore.js` L675 / L812）**：为 2D `.ex-network-edge` 补充包含起止标题的 `aria-label`（与 `graph-3d.js` L110 一致）并在 `highlightSelection()` 中同步 `aria-pressed`。
5. **共享动效指示器（可选，`navigation-motion.js` L4）**：若希望 `.ex-graph-view-switch` 纳入全站 JS 共享滑块，只需将其加入 `selector`；`national-graph.css` 已预留 `[data-motion-ready]` 兼容规则，不接入亦可由纯 CSS 滑块独立工作。

### 5.3 待 Codex 执行的实际浏览器与回归验收

因本轮未修改 `index.html` 且未启动本地服务，以下项目需在 Codex 接线后通过真实浏览器与回归测试确认：

- [ ] **桌面端渲染（1440×900 / 1280×800）**：加载 `national-graph.css` 后，2D/3D 模式切换滑块平滑，3D 舞台背景与透视地板无杂乱感，右栏粘性滚动正常，不出现横向滚动条。
- [ ] **3D 交互与标签**：拖拽旋转、滚轮缩放、`−`/`+`/`复位` 流畅无卡顿；悬停或 Tab 聚焦任意 3D 球体时论文标题即时出现且不遮挡箭头；点击节点/连线后右栏证据卡与高亮端点同步。
- [ ] **原文定位往返闭环**：点击证据卡的 **查看第 N 页的原文依据 →** 成功打开对应 PDF 页面并高亮证据；点击 **← 返回引用图谱** 完整恢复图谱模式、选中状态与滚动位置；未确认关系与文献身份依据内的原文跳转同样正常。
- [ ] **390px 窄屏（390×844）**：工具栏自动停靠在图谱顶部，零遮挡节点、零横向溢出；触控按钮尺寸 `>= 40px–44px`；画布与右栏堆叠阅读顺畅。
- [ ] **空态与异常回退**：无文献空库、加载中、以及人为令 3D 坐标缺失触发回退 2D 时，工具栏/提示条显隐符合预期且界面整洁。
- [ ] **键盘与减少动态效果**：纯键盘 Tab 可达分段切换、缩放、复位、3D 画布（方向键旋转）、节点、引用边与原文跳转按钮，焦点框不被裁切；开启系统/浏览器 `prefers-reduced-motion: reduce` 后无位移与动画残留，状态切换仍清晰准确。
- [ ] **既有自动化回归**：确认 `pytest` 与既有浏览器验收脚本无选择器或布局回归（尤其验证 `.explore-discovery` 页面样式零串扰）。
