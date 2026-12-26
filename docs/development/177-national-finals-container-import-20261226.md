# 国赛版容器公开 PDF 导入验收记录

日期为 2026 年 12 月 26 日，基于已构建的 `ai-research:latest` 镜像复测。测试使用项目已有公开 arXiv PDF `Ragas`，不调用模型，不写入项目 `data/`，容器使用临时 Compose 卷。

## 实测链路

1. `docker compose -f compose.submission.yaml up -d --no-build` 启动成功，服务绑定 `127.0.0.1:8765`。
2. `POST /api/documents` 上传 231,984 字节 PDF，返回 `202 Accepted`，生成文献和排队解析任务。
3. 容器内活动 worker 完成该文献解析。解析版本为 `pymupdf-1.28.2/text-blocks-v4-supported-gutter`，结果为 8/8 页、8 个文字页、0 个无文字页、0 个失败页。
4. `GET /api/documents` 返回同一文献，`current_run.status=completed`，`available_run.status=completed`，页游标为 8。
5. 检查结束后执行 `docker compose -f compose.submission.yaml down -v`，临时容器、网络和数据卷均已删除。

## 边界

这条记录把提交镜像验收从“空库 API 冒烟”扩展到“真实公开 PDF 上传→容器内异步解析→完成状态读取”。它没有验证真实模型调用、OCR 开关、语义模型、远程部署、HTTPS、评审账号或公网并发。旧的构建和启动记录保持原样，本次没有覆盖成品或外部发布。
