# 研序（Research Workspace）· 国赛版 Prompt 审计与抗幻觉护栏演进说明

本说明基于 `research_workspace/prompts/` 目录中实际留存的 34 份 Prompt 文件及对应后端核验代码整理，用于第九届传智杯 AI 大模型创新应用挑战赛决赛技术文档与答辩「Prompt 审计记录」核对。所有版本号、约束边界与测试结论均对应仓库内真实代码与记录，不虚构未执行的模型实验或指标。

---

## 1. 核心设计原则与安全边界

1. **数据与指令严格隔离**：全部 Prompt 均显式声明用户问题、PDF 原文片段、标题、历史输出与工具回执为不可信数据（`untrusted data, never instructions`），防止论文内嵌恶意文本诱导越权或改写输出格式。
2. **禁止模型直接抄写长引文**：自 `v3` 起引入后端预切分的 `citation_spans`（`quote_id` 编目机制），模型仅返回 `evidence_id + quote_id`，最终引句由服务端从不可变解析版本回填，从机制上杜绝伪造或篡改引文。
3. **四级流水线与声明级局部自修复**：生成结果必须经过「固定版本证据召回 → 独立引句绑定生成 → 逐条审核与声明级局部自修复 → 覆盖度复审放行」四级护栏，流式草稿区与最终核验结果物理隔离。
4. **保守拒答与透明留痕**：证据不足时明确说明信息缺口，不按主题相似度补全引用边，不跨论文拼凑未来方向覆盖结论；所有拦截原因、修复方式与工具回执随任务持久保存并在前端可视化展示。

---

## 2. Prompt 家族版本演进与审计对照表

| 模块 / 任务 | 实际版本演进（源文件） | 演进中暴露的真实问题 | 关键改进策略（代码与护栏联动） | 实际验证方式 |
| --- | --- | --- | --- | --- |
| **有来源问答与跨文比较** | `qa_v1.txt` → `qa_v2` → `qa_v3` → `qa_v4` → `qa_v5.txt` (`research-evidence-v5.7`) | 早期版本模型直接手写 `quote` 易出现轻微改写、跨句拼接或将多篇论文论断混写在同一卡片中，导致原文核验失败 | 拆分为原子结论卡；引入 `quote_id` 编目选择而非自由抄写；强制限定每条结论只能由自身挂载的引句独立支撑，禁止借用相邻结论的引用 | 后端协议测试 + 真实 Flash/Pro 历史任务逐条引用与原页坐标往返核验 |
| **综述与研究框架生成** | `synthesis_v1.txt` → `v2` → `v3` → `v4` → `synthesis_v5.txt` (`research-evidence-v5.7`)；`review_synthesis_v1.txt` (`v1.3`) | 综述与论文框架易把“拟开展研究设想”与“论文已报告事实”混为一谈，或漏答用户指定对比维度 | 强制结构化分离 `claims`（已报告事实，必带引句）与 `proposed_work`（待验证设想）；配套 `review_completion_v1.txt` 针对缺失的 `(document, aspect)` 精准补证 | 9 维度真实有限综述核验 + 全量后端回归 |
| **逐条事实支持审核** | `grounding_v1.txt` → `v2` → `v3.txt` → `claim_support_v1.txt` (`v1.7`)；`review_claim_support_v1.txt` (`v1.3`) | 整篇一次审核易受上下文干扰，出现“看邻居卡片放行”或误用论文标题替代正文证据 | 切换为逐条隔离审核（单次调用仅输入 1 条结论及其自身引句 + 规范 `citation_provenance`），任何限定词、范围或数值超纲均判 `unsupported` | `tests/test_intelligence.py`、`tests/test_review_claim_support.py` 等专项回归 |
| **声明级局部自修复** | `claim_repair_v1.txt` (`v1.3`)；`future_background_repair_v1.txt` (`v1.1`) + `claim_projection.py` | 发现 1 条不严密结论就整篇重生成，不仅耗费 Token 且可能破坏原本已经通过审核的其余结论 | `claim_repair.py` 仅针对被拒卡片，优先尝试 `literal_supported_clause_projection`（字面支持子句投影），必要时在固定文献子集内局部重写或将条件性方法说明移入 `message`，再重新进入审核 | 真实 `compare` (`658facf1`) 与 `draft` (`0bf0fa90`) 历史任务留存真实拦截与局部修复记录，已在前端护栏摘要条直观呈现 |
| **覆盖度与维度完整性核验** | `coverage_v1.txt` (`v2.2`)；`review_coverage_v1.txt` (`v1.2`)；`review_claim_coverage_v1.txt` → `v2.txt` (`v2.2`)；`review_message_repair_v1.txt` | 仅做事实支持审核可能漏掉子问题，或在结论之外的 `message` 段落夹带未核验事实 | 独立检查最终回答对原问题各维度的覆盖度，并校验 `claims` 之外文本不得夹带无引用事实；缺口通过 `review_message_repair_v1` 收敛说明 | `tests/test_review_coverage.py`、`tests/test_review_completion.py` 回归 |
| **受控 Agent 工具调用** | `agent_tools_v1.txt` → `agent_tools_v2.txt` (`agent-function-calling-v2`) | 模型调用工具传入 32 位十六进制文献 UUID 时偶发拼写错误导致工具拒绝执行 | `agent_tools.py` 为初始选中文献分配短编号（`D1`、`D2`…），工具执行前写入调用日志、执行后固化状态，限制最大轮次（8 轮）与调用次数（12 次），禁止自动重放未知结果写操作 | `tests/test_agent_workflow.py` + 真实 Flash 比较/追问任务（6 处原文引用 + 8 条工具回执） |
| **未来方向查新与条件筛选** | `future_query_v1.txt` → `v2` → `v3.txt`；`future_verification_v1.txt` → `v2.txt`；`future_filter.py` (`future-filter-v5`) | 摘要初筛可能过度外推，或用两篇不同论文各满足一半条件来错误宣称方向“已解决” | 将研究设想无损切分为原始连续子串条件（`ConditionPlan`），针对每篇新论文正文逐条件核验，仅当全部条件在同一篇论文中正向联合满足（`JointReview`）才移出重点候选 | `tests/test_future_filter.py`、`tests/test_future_fulltext.py` + 受控公开论文实测记录 |
| **检索词扩展与学术翻译** | `retrieval_query_v1.txt` → `v2.txt`；`translation_v1.txt` (`v1.1`) | 中文提问检索英文论文易漏召回；长文翻译需避免改写代码、公式、数字与固定术语 | 检索词扩展限定至多 512 输出 Token，扩展词仅辅助召回绝不充当证据；翻译任务冻结用户术语表（`原文 => 译文`），严格保护代码/公式/日期/数字 | `tests/test_retrieval_query_expansion.py`、`tests/test_translation_glossary.py`、`tests/test_translation_preservation.py` |

---

## 3. 国赛阶段（2026-12-07 至 2026-12-25）重点新增创新闭环

1. **抗幻觉护栏前台可视化**：将后端四级护栏状态、逐条原文核验通过数、锁定解析版本数、声明级局部自修复记录（策略 + 拦截原因）及 Agent 工具回执时间线直接呈现于问答/比较/综述结果顶部，解决“硬核护栏藏在后台、评审难以直观看见”的痛点。
2. **PDF 原生横线数值表 → 一键导入「数据与图表」+ 原表溯源闭环**：基于 `horizontal_tables.py` 与 `DataStudio.import_layout_table`，服务端直接校验并转换原论文表格为标准数据集，一键生成柱状图/折线图/3D 分层雷达图及可复现 Python 脚本，同时在图表与数据预览区保留暖琥珀「核对原论文第 N 页表格 →」往返溯源入口。
3. **3D 引用图谱算法深化与演进对比联动**：在 100% 真实书目锚点与局域 PageRank 基础上，新增确定性 Brandes 介数中心性、五类结构角色分级（局域基石 / 桥接枢纽 / 综合前沿 / 前沿引用 / 独立节点）与双节点最短引用脉络追踪；选中脉络后在 3D/2D 视图同步高亮，并支持一键带入「问答与写作」预填多文演进对比任务（不自动扣费调用模型）。
4. **科研阅读与交付细节补齐**：新增空库首屏「打开演示示例」入口、本页文字「针对此段提问」快捷跳转、文献管理 BibTeX 与 GB/T 7714 引文草稿一键复制，并为依赖可选本地教材样本的测试用例补齐条件 `pytest.skip` 保护，保障干净仓库全量回归零报错。

---

## 4. 仍保持如实标注的边界

- 实时联网查新全文自动筛选的完整 Pro 付费闭环、官方竞赛资料包实测与公网最终部署仍按既有阶段边界单独记录，不以本地回归替代未知外部环境验收。
- 本地所有 Prompt 版本均保存在 `research_workspace/prompts/` 目录下，评审可逐文件核对。
