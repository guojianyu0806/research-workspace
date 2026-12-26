# 国赛版提交镜像与容器启动验收记录

日期为 2026 年 12 月 26 日。测试基线为当前国赛分支 `codex/national-finals-yanxu`，测试期间没有写入项目 `data/`，没有向外部发布服务。

## 构建

- Docker Engine 版本为 `29.7.2`。
- `docker compose -f compose.submission.yaml config --quiet` 通过。
- 基础镜像 `python:3.12-slim` 成功拉取，摘要为 `sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76`。
- `docker compose -f compose.submission.yaml build` 成功完成，镜像名为 `ai-research:latest`，镜像摘要为 `sha256:0df8dd3eda953bd445af4c64e114df0710aa1ce0c3e0703c7ead12f1b2a7ba3d`。

此前记录的 Docker Hub 拉取超时已在本次重试中恢复。旧失败记录保留，用于说明环境状态变化。

## 容器运行

使用未提供模型密钥的本地 Compose 配置启动服务，模型调用能力按配置保持关闭。容器在 `127.0.0.1:8765` 监听，未绑定公网地址。

| 入口 | HTTP | 实测结果 |
| --- | ---: | --- |
| `/api/health` | 200 | `status=ok`，`worker_running=true`，`activity_worker_running=true` |
| `/api/capabilities` | 200 | `mode=local`，`llm=false`，`ocr=false`，语义能力按提交配置关闭 |
| `/api/documents` | 200 | 空数据卷返回 `documents=[]` |

检查完成后执行 `docker compose -f compose.submission.yaml down -v`，容器、网络和本次新建的临时数据卷均已清理。镜像本身仍保留在本机，便于后续复测。

## 边界

本记录证明提交 Compose 草案可以在当前主机完成镜像构建、容器启动和本地 API 冒烟检查。它没有证明公网部署、HTTPS、评审账号、独立机器安装、真实论文导入或远程并发验收。公开部署仍需单独授权和环境。

旧的部署失败记录、源文件和历史报告保持原样。本次没有覆盖旧成品文件，也没有外部发布。
