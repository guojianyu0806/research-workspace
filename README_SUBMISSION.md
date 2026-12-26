# 研序 可溯源科研助手 Agent

第九届传智杯 AI 大模型创新应用挑战赛提交说明。项目作者为郭剑宇，最终工程分支为 `codex/national-finals-yanxu`。

研序围绕论文导入、原页阅读、证据问答、多篇比较、翻译复核、研究追踪、引用图谱、数据图表和写作草稿构建科研工作台。后端采用 Python、FastAPI 与 SQLite，前端采用 HTML、CSS 和 JavaScript。公开论文与隔离样本用于功能验收，不把未经验证的样本结果写成科研结论。

## 当前提交基线

- 分支：`codex/national-finals-yanxu`
- 代码仓库：https://github.com/guojianyu0806/research-workspace/tree/codex/national-finals-yanxu
- 公开演示入口：https://yanxu-research-agent-national.abloom-creek-8341.chatgpt.site
- 公共演示页展示文献管理、证据问答、引用图谱、数据图表和验证边界。完整 FastAPI 服务按本 README 和根目录 README 在本地启动。
- 提交材料包含 5–8 分钟、1920×1080、普通话旁白与硬字幕演示视频，30 页以内技术文档，作品介绍文档和源码历史包。

## 功能与边界

- PDF 文献导入后固定解析版本，支持按页阅读、文本块定位和语义去重。
- 问答、比较、翻译和写作任务保留来源、页码、引文和解析运行记录。
- 引用图谱支持二维与三维视图，数据图表支持 CSV 原值查看和 SVG、JSON、Python 输出。
- 模型服务、OCR 和公网 API 依赖环境配置。未配置时应用会明确提示，不能把历史任务或隔离样本冒充在线模型结果。
- 官方资料入口核验为企业微信客服入口，未发现可下载训练集或官方资料包。材料使用公开论文和隔离夹具。

## 安装运行

推荐 Python 3.12。基础依赖使用 `requirements.txt`，完整开发依赖使用 `requirements-dev.txt`。环境变量模板 `.env.example` 不含真实密钥。

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements-dev.txt
python -m research_workspace.api
```

启动后访问 `http://127.0.0.1:8765/`。部署和验证细节见 `README.md`、`docs/` 和国赛材料包中的技术文档。

## 提交材料填写

1. 将国赛材料包中的 `01_上传百度网盘_作品文件` 整个目录上传到赛事接受的公开网盘，并填写真实分享链接与提取码。
2. 将 `02_表单作品介绍文档/研序_作品介绍_郭剑宇_v8.pdf` 作为作品介绍文档上传，或使用可访问的公开文档链接。
3. 将最终 MP4 发布到 B 站或抖音公开播放页后填写真实页面链接。不得用本地路径、`127.0.0.1` 或网盘链接替代视频平台播放页。
4. 在原创确认项中确认作品为本人或团队原创，并同意赛事方用于评审与展示。

源码仓库包含真实 Git 提交历史、README、依赖文件和环境模板，不包含 `.venv`、`data`、密钥、个人论文库或运行产物。
