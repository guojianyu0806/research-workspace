# 研序 可溯源科研助手 Agent

郭剑宇个人参赛，无指导老师。学校、报名组别和报名号以报名个人中心为准。[评审代码仓库](https://github.com/guojianyu0806/research-workspace)

研序围绕论文导入、原页阅读、问答比较、翻译、研究追踪、引用图谱和写作绘图构建工作台。后端采用Python、FastAPI与SQLite，前端采用HTML、CSS和JavaScript。原文解析使用PyMuPDF与项目内OCR数据，英文检索采用本地BGE与BM25融合，语言任务接入自行配置的在线模型。功能和具体安装步骤见根目录README.md。

## 本次提交材料

应用和源码 ZIP 冻结于 `3b4d6676f269fcbac58a3f792f72182cd509df62`。正式提交使用含 v6 补录视频的网盘包，包内清单记录源码、视频和逐文件 SHA-256。[正式提交填写说明](docs/submission/20261111-v6/submission-guide-github-verified.md)

1. **第 5 项**上传 `01_上传百度网盘_作品文件` 整个目录，填写有效分享链接及适用的提取码。目录含 v6 源码与 Git 历史 ZIP、技术 PDF、作品介绍 PDF、Flash 验收、v6 补录版 MP4 和校验清单。
2. **第 6 项**从 `02_表单第6项_作品介绍文档` 直接上传唯一的 v6 作品介绍 PDF。它与第 5 项包内介绍逐字节一致，按表单七项要求补充了新版功能、实测结果和截图。[可编辑文稿](docs/submission/20261111-v6/project-introduction.md)
3. **第 7 项**发布 v6 补录版视频后，填写 B 站、抖音等平台的公开播放页链接。成片约 6 分 35 秒、1920×1080、30 fps，使用剪映普通话 1 倍速旁白。原 v5 实录对应 `064dc58`，02:26 起补录 `3b4d667` 上的真实 Flash 历史任务。

## 安装运行

推荐Python 3.12。完整依赖使用requirements-dev.txt；仅运行基础应用可使用requirements.txt。环境变量模板.env.example不含真实密钥，也不会自动加载到宿主Python进程。

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
.\.venv\Scripts\python.exe -m pip check
.\scripts\start.ps1
```

浏览器打开http://127.0.0.1:8765。运行时保持终端开启，按Ctrl+C停止。不要对同一数据目录启动多个实例或多个Uvicorn worker。本次打包不安装依赖、不下载模型；新机器首次安装和公网部署尚未验收。

问答、翻译和写作需自行配置可用模型。可在本机默认空间的“模型设置”输入密钥，或在启动前设置RESEARCH_MODEL_BASE_URL、RESEARCH_MODEL和RESEARCH_MODEL_API_KEY。密钥不得提交Git、录入文档或公开分享。真实模型任务可能产生费用；后续不再安排Pro付费复测，本次材料整理不发起模型请求。

本地向量权重与OCR语言数据不随源码包再分发，准备步骤与来源清单见README.md和项目文档。运行期不隐式下载；数据缺失时相应通道降级或不可用。公开论文来源和演示输入见docs/demo-examples.txt，原论文和个人资料库不纳入源码包。

独立演示数据使用scripts/run_submission_demo.py时，只有显式传入--enable-worker才执行后台研究任务；省略该选项只提供隔离页面及既有记录展示。不要把未启用后台执行的任务入队视为真实模型成功调用。使用独立数据目录，参数见启动器--help。

## 版本与恢复

新版作品介绍和新版配图位于 `docs/submission/20261111-v6`，历史作品介绍和画面位于 `docs/submission/20261031-v5`。正式网盘材料采用已经验收的应用快照，后续的材料文稿提交记录在当前分支历史中。

源码 ZIP 内含 694 个跟踪文件、可恢复两个项目分支的 Git bundle 及操作说明，候选分支可达 322 条提交。按包内说明可在新目录恢复并执行 `git fsck`。公开仓库可免登录查看应用源码及后续文档更新。[GitHub 提交历史](https://github.com/guojianyu0806/research-workspace/commits/)

`Dockerfile.submission` 和 `compose.submission.yaml` 为部署草案。公网演示与实际分享链接按提交进度填写。如在线演示需要登录，评审账号随部署提供。

## 验证边界与AI协同

应用快照 `3b4d667` 通过 146 项本地专项测试。两条真实 Flash 任务为 BERT 与 Transformer 比较和基于结果的追问，核对 4 条结论、6 处原文引用和 8 条工具回执，58 项 Edge 检查通过。Transformer 更新到解析第 4 版后，追问仍引用比较锁定的 Transformer 第 3 版和 BERT 第 1 版。上一提交 `9207d2e` 的 1389 项全量回归、10 月 27 日的 1277 项本地回归和 v5 视频中的四个 Flash 场景各按原版本记录。

复杂低清扫描结构、通用跨语言检索与去重、官方资料包、新重型通道持续并发和部分外部效果仍有待验收项。E5 开发检索为 19/96，既有混合为 18/96。上下文实验最好加权 35/96，尚未启用为生产默认。阶段记录保存在 `docs/development`。

本版未复测 Pro。历史测试与 Flash 演示的验收范围见技术文档。官方资料包仍待验证。

我确定项目需求和实施优先级，体验页面、提出问题，并确认实施方案和模型配置。开发中使用 Codex 等 AI 工具辅助编写代码、调整界面、测试排错和整理材料。DeepSeek 用于应用内语言任务。剪映原生朗读用于视频配音。Prompt 版本与测试记录随项目保存。
