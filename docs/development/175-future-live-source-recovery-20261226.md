# Future Work 实时公开来源恢复复测

日期为 2026 年 12 月 26 日，源码基线为国赛分支 `codex/national-finals-yanxu`。此前 4.1 Flash Future Work 复测中的 arXiv 查询发生超时，本次先单独复测公开来源链路，避免重复调用付费模型。

## 实测结果

使用项目自己的 `DiscoveryService` 在隔离目录中提交公开检索词 `retrieval augmented generation`，请求 `https://export.arxiv.org/api/query` 成功返回 9,303 个匹配中的前 5 条元数据。响应回执、请求 URL、时间戳和 SHA-256 均由程序保存于 `artifacts/future-live-source/20261226T0153344699321Z/search.json`。结果包含 `metadata_verified=true` 的 arXiv 标识、摘要、版本、摘要页和 PDF 地址。该步骤没有上传项目私有论文或调用模型。

随后只选取返回结果中的 `arXiv:2309.15217v2`（Ragas）作为公开样本，通过同一 `DiscoveryService.import_paper` 下载并解析 PDF。隔离库中的解析任务最终状态为 `completed`，8/8 页完成、8 个文字页、0 个失败页，共 163 个原文块；解析器版本为 `pymupdf-1.28.2/text-blocks-v4-supported-gutter`。下载源地址、来源元数据、PDF SHA-256、解析运行号和任务结果保存在 `artifacts/future-live-source/20261226T0153344699321Z/fulltext.json` 及同目录 SQLite 中。

## 边界

本次复测闭合了“公开元数据查询 → 选定公开 PDF 下载 → 本地全文解析”这一来源链路，说明此前的 arXiv 超时不是当前每次访问都必然失败。为了节省 4.1 Flash 用量，本次没有重新执行 Future Work 的模型综合、全文逐条结论核验和自动方向筛选，因此仍不能把 Future Work 全流程写成已完成。实时来源的结果只代表本次检索词和单篇公开论文，不能代表未来所有查询或长期订阅增量。
