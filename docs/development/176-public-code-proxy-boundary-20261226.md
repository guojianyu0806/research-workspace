# 公开代码核验代理路径复测记录

日期为 2026 年 12 月 26 日。本次在系统代理路径可访问 GitHub 网页后，使用一次性临时脚本调用项目现有 `verify_repository` 逻辑。临时脚本没有改动项目代码，只读取 GitHub API 响应，不克隆仓库、不执行外部代码。

## 结果

- 5 个论文代码链接均能从论文原文提取。
- 代理路径下的 GitHub REST API 请求全部返回 HTTP 403，结果均保留为 `unverified`，没有将网页可达性当成仓库关联验证。
- 失败结果保存于 `artifacts/code-verification/20261226T015746009025Z-proxy/results.json`。
- 之前绕过系统代理的复测结果也保留在 `artifacts/code-verification/20261226T015121944010Z/results.json`，其失败类型为 `ConnectTimeout`。

## 结论

当前证据能证明论文元数据、PDF、代码链接提取和网页访问路径存在，但不能证明 GitHub API 已完成仓库身份、README 关联、许可证与源码结构核验。因此 `verified_count` 继续保持 0，公开代码复现项仍未闭环。网页 200 或链接存在都不替代 API 级的只读核验。

旧报告和代码核验回执保持原样。本次没有克隆、执行、覆盖成品或外部发布。
