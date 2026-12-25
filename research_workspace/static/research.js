"use strict";

/* Research tasks and deterministic data tools. All content comes from real APIs. */
(() => {
  const node = (tag, className, text) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = String(text);
    return element;
  };
  const button = (text, primary = false) => {
    const result = node("button", `rs-button${primary ? " rs-primary" : ""}`, text);
    result.type = "button";
    return result;
  };
  function field(text, control) {
    const label = node("label", "rs-field");
    label.append(node("span", "rs-label", text), control);
    return label;
  }
  function select(items) {
    const result = node("select", "rs-input");
    for (const [value, label] of items) {
      const option = node("option", "", label);
      option.value = value;
      result.append(option);
    }
    return result;
  }
  function input(type = "text", placeholder = "") {
    const result = node("input", "rs-input");
    result.type = type;
    result.placeholder = placeholder;
    return result;
  }
  function textarea(placeholder = "", rows = 5) {
    const result = node("textarea", "rs-input rs-textarea");
    result.rows = rows;
    result.placeholder = placeholder;
    return result;
  }
  function link(text, href, filename) {
    const result = node("a", "rs-link", text);
    result.href = href;
    if (filename) result.download = filename;
    return result;
  }
  const jsonOptions = (body) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const pending = (job) => job && ["queued", "running"].includes(job.status);
  const kindLabels = { qa: "文献问答", compare: "多篇比较", agent_research: "智能研究（工具调用）", translate: "文献翻译", translate_text: "学术文本翻译", review: "专题综述", future_work: "未来方向", future_filter: "全文方向筛选", draft: "论文框架" };
  const statusLabels = { queued: "排队中", running: "执行中", completed: "已完成", failed: "失败", cancelled: "已取消", interrupted: "调用中断，结果未知" };
  function dateLabel(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat("zh-CN", {
      timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    }).format(date);
  }

  const futureStatusLabels = { completed: "本次有限核验已完成", partial: "部分方向已形成判定", evidence_insufficient: "证据不足" };
  const directionStatusLabels = { potentially_addressed: "摘要可能已覆盖", not_found_in_search: "本次检索未发现明确覆盖", evidence_insufficient: "证据不足" };
  const queryStatusLabels = { completed: "检索完成", failed: "检索失败", not_attempted: "未执行", pending: "尚未执行" };
  function safeArxivUrl(sourceId, rawUrl) {
    if (typeof sourceId !== "string" || typeof rawUrl !== "string") return null;
    const match = /^arxiv:((?:\d{4}\.\d{4,5}|[a-z][a-z.-]*\/\d{7})(?:v[1-9]\d*)?)$/.exec(sourceId);
    if (!match) return null;
    return rawUrl === `https://arxiv.org/abs/${match[1]}` || rawUrl === `http://arxiv.org/abs/${match[1]}` ? rawUrl : null;
  }
  function futureDirections(output) {
    const all = Array.isArray(output.future_verification?.directions) ? output.future_verification.directions : [];
    if (output.future_fulltext_pending) return { retained: all.map(d => ({...d, excluded:false})), excluded: [] };
    return {
      retained: Array.isArray(output.retained_directions) ? output.retained_directions : all.filter((direction) => !direction.excluded),
      excluded: Array.isArray(output.excluded_directions) ? output.excluded_directions : all.filter((direction) => direction.excluded),
    };
  }
  function futureSectionIndex(direction) {
    if (Number.isInteger(direction.section_index) && direction.section_index >= 0) return direction.section_index;
    const match = /^direction-([1-9]\d*)$/.exec(direction.direction_id || "");
    return match ? Number(match[1]) - 1 : -1;
  }
  function publicSourceLink(source) {
    const url = safeArxivUrl(source?.source_id, source?.url);
    if (!url) return node("span", "rs-muted", `${source?.source_id || "未知来源"} · 官方论文链接未通过校验`);
    const result = link(`${source.source_id} · ${source.title || "官方论文页面"}`, url);
    result.target = "_blank"; result.rel = "noopener noreferrer";
    return result;
  }
  function renderFutureVerification(container, output) {
    const audit = output.future_verification;
    if (!audit || typeof audit !== "object") {
      container.append(node("p", "rs-result-note", "候选方向已保存，公开摘要核验尚未完成；以下研究设想不能据此认定为未解决方向。"));
      return;
    }
    const panel = node("section", "rs-future-verification");
    panel.append(node("h4", "", "公开研究摘要核验"),
      node("p", "rs-future-status", `${futureStatusLabels[audit.status] || "核验状态未知"}（${audit.status || "unknown"}）`));
    if (audit.notice) panel.append(node("p", "rs-result-note", audit.notice));
    if(audit.date_filter)panel.append(node('p','rs-muted',`提交时间范围：${audit.date_filter.from} 至 ${audit.date_filter.to}；${audit.live_refresh_requested?'本次强制实时检索':'允许使用明确标记的缓存'}。`));
    panel.append(node("p", "rs-muted", "仅对本次返回的公开摘要进行有限判定；暂移出的方向仍需全文确认，保留方向也不构成研究空白或新颖性证明。"));
    const sources = new Map((Array.isArray(audit.sources) ? audit.sources : []).map((source) => [source.source_id, source]));
    const queries = node("section", "rs-future-queries"); queries.append(node("h5", "", "实际查询与检索记录"));
    if (!audit.queries?.length) queries.append(node("p", "rs-muted", "本次没有可展示的外部查询记录。"));
    for (const query of Array.isArray(audit.queries) ? audit.queries : []) {
      const item = node("article", "rs-future-query");
      item.append(node("p", "rs-small", `${query.query_id || "查询"} · ${queryStatusLabels[query.status] || query.status || "状态未知"}`),
        node("p", "rs-prose rs-query-text", query.query || "未记录查询词"),
        node("p", "rs-muted rs-small", `检索记录时间：${query.retrieved_at || "未取得返回记录"} · ${query.cached === true ? "使用缓存" : query.cached === false ? "非缓存返回" : "缓存状态未记录"}`));
      if (query.attempted_at) item.append(node("p", "rs-muted rs-small", `本次尝试时间：${query.attempted_at}`));
      if(query.receipt)item.append(node('p','rs-muted rs-small',`真实检索回执：${query.receipt.id} · SHA-256 ${query.receipt.sha256}`));
      item.append(node("p", "rs-muted rs-small", `字段：${query.field || "未记录"} · 排序：${query.sort_by || "未记录"} · 返回上限：${query.limit ?? "未记录"}`));
      if (query.strategy === "topic_only") item.append(node("p", "rs-muted rs-small", "本条只使用文献题名中的主题词，尚未覆盖方向的全部表达。"));
      if (query.reason || query.error) item.append(node("p", "rs-muted rs-small", query.reason || "本次查询失败，未形成可靠证据。"));
      const sourceList = node("ul", "rs-future-source-list");
      for (const sourceId of Array.isArray(query.source_ids) ? query.source_ids : []) {
        const source = sources.get(sourceId), row = node("li", "");
        row.append(source ? publicSourceLink(source) : node("span", "rs-muted", `${sourceId} · 来源记录缺失`)); sourceList.append(row);
      }
      if (sourceList.childElementCount) item.append(sourceList);
      queries.append(item);
    }
    panel.append(queries);
    const historical = Boolean(output.future_fulltext || output.future_fulltext_pending);
    const groups = historical ? {retained: (audit.directions || []).filter(d => !d.excluded),
      excluded: (audit.directions || []).filter(d => d.excluded)} : futureDirections(output);
    if (historical) panel.append(node("p", "rs-muted", output.future_direction_filter ? "以下为摘要初筛历史；当前保留与筛选结果以全文条件覆盖审核为准。" : "以下保留摘要初筛历史；正文核验阶段保留全部原始设想，未自动排除方向。"));
    for (const [key, title] of [["retained", "保留为待验证方向"], ["excluded", "暂移出重点候选（需全文确认）"]]) {
      const group = node("section", "rs-future-directions"); group.append(node("h5", "", `${historical ? (key === 'excluded' ? '摘要历史：曾提示可能覆盖（非当前排除结果）' : '摘要历史：未确认覆盖') : title} · ${groups[key].length}`));
      if (!groups[key].length) group.append(node("p", "rs-muted", key === "retained" ? "本次没有列入此组的方向；这不代表其余方向已被证明解决。" : "本次没有暂移出的方向。"));
      for (const direction of groups[key]) {
        const item = node("article", `rs-future-direction${key === "excluded" ? " is-excluded" : ""}`);
        item.append(node("h6", "", direction.heading || direction.direction_id || "研究方向"),
          node("p", "rs-muted rs-small", `${direction.direction_id || ""} · ${directionStatusLabels[direction.status] || direction.status || "状态未知"}`),
          node("p", "rs-prose", direction.reason || "未返回判定说明。"));
        if (direction.proposed_work) item.append(node("p", "rs-muted rs-future-proposal", "原始设想：" + direction.proposed_work));
        if (key === "excluded") item.append(node("p", "rs-future-excluded-note", "暂移出重点候选，需阅读全文确认；不等于已解决。"));
        if (!direction.citations?.length) item.append(node("p", "rs-muted rs-small", "本方向没有可展示的公开摘要引句。"));
        for (const citation of Array.isArray(direction.citations) ? direction.citations : []) {
          const source = sources.get(citation.source_id), evidence = node("div", "rs-future-evidence");
          evidence.append(source ? publicSourceLink(source) : node("p", "rs-muted", `${citation.source_id || "未知来源"} · 不在本次核验来源清单中`));
          if (source) evidence.append(node("p", "rs-muted rs-small", `发表时间：${source.published || "未记录"} · 来源记录时间：${source.retrieved_at || "未记录"}`));
          evidence.append(node("blockquote", "rs-future-quote", citation.quote || "未返回引句")); item.append(evidence);
        }
        group.append(item);
      }
      panel.append(group);
    }
    for (const error of Array.isArray(audit.errors) ? audit.errors : []) {
      panel.append(node("p", "rs-muted rs-small", `${error.code || "核验提示"}：${error.message || "本次核验存在未完成步骤。"}`));
    }
    container.append(panel);
  }

  function lifecycle(container, options) {
    if (!(container instanceof Element)) throw new TypeError("A DOM container is required.");
    const abort = new AbortController();
    const disposers = [], blobs = new Set(), timers = new Set();
    let destroyed = false;
    const shell = node("section", "rs-shell");
    const notice = node("p", "rs-notice");
    notice.setAttribute("role", "status");
    notice.hidden = true;
    shell.append(notice);
    container.replaceChildren(shell);
    const api = async (path, init = {}) => {
      if (destroyed) throw new Error("页面已关闭。");
      if (typeof options.api === "function") return options.api(path, { ...init, signal: abort.signal });
      const response = await fetch(path, { credentials: "same-origin", cache: "no-store", ...init, signal: abort.signal });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) { const error = new Error(typeof payload.detail === "string" ? payload.detail : `请求失败（${response.status}）。`); error.status = response.status; throw error; }
      return payload;
    };
    const show = (message, error = false) => {
      if (destroyed) return;
      window.ResearchNotices.show(message, error, notice);
    };
    const svgBlob = async (path, init = {}) => {
      const response = await fetch(path, { credentials: "same-origin", cache: "no-store", ...init, signal: abort.signal });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(typeof payload.detail === "string" ? payload.detail : `图形生成失败（${response.status}）。`);
      }
      const text = await response.text();
      if (!response.headers.get("content-type")?.includes("image/svg+xml") || !text.includes("<svg")) {
        throw new Error("服务未返回有效SVG图像。");
      }
      if (destroyed) throw new Error("页面已关闭。");
      const url = URL.createObjectURL(new Blob([text], { type: "image/svg+xml" }));
      blobs.add(url);
      return url;
    };
    return {
      shell, api, show, svgBlob, get alive() { return !destroyed; },
      on(target, event, handler) { target.addEventListener(event, handler); disposers.push(() => target.removeEventListener(event, handler)); },
      later(callback, delay) {
        const timer = setTimeout(() => { timers.delete(timer); if (!destroyed) callback(); }, delay);
        timers.add(timer); return timer;
      },
      stopTimer(timer) { clearTimeout(timer); timers.delete(timer); },
      own(callback) { disposers.push(callback); },
      blob(content, type) { const url = URL.createObjectURL(new Blob([content], { type })); blobs.add(url); return url; },
      revoke(url) { if (blobs.delete(url)) URL.revokeObjectURL(url); },
      destroy() {
        if (destroyed) return;
        destroyed = true; abort.abort();
        for (const timer of timers) clearTimeout(timer);
        for (const dispose of disposers) dispose();
        for (const url of blobs) URL.revokeObjectURL(url);
        blobs.clear(); timers.clear();
      },
    };
  }

  function mountTasks(container, options = {}) {
    const life = lifecycle(container, options);
    const state = { documents: [], jobs: [], selectedDocuments: new Set(), configured: false,
      selectedJob: null, requestedJobId: typeof options.initialJobId === "string" && options.initialJobId ? options.initialJobId : null,
      taskRead: null, selectionRevision: 0, taskActions: new Set(),
      refreshGeneration: 0, readGeneration: 0, pollTimer: null, resultStamp: "", bilingual: null, posting: false,
      suspended: false, refreshing: false, refreshOnResume: false,
      historyGeneration: 0, historyLoading: false, historyDocuments: null,
      streamSource: null, streamJobId: null, streamRevision: 0, phaseFromStream: false };
    const heading = node("header", "rs-heading");
    const headingText = node("div", "");
    headingText.append(node("h2", "", "问答与写作"));
    const refreshButton = button("刷新资料与任务");
    heading.append(headingText, refreshButton);
    life.shell.append(heading);
    const configuration = node("span", "rs-configuration", "正在检查模型配置……");
    const settings = button("去配置模型");
    settings.hidden = true;
    life.on(settings, "click", () => document.getElementById("modelSettingsButton").click());
    const modelStatus = node("div", "rs-model-status");
    const modelNote = node("details", "workspace-note");
    const modelSummary = node("summary");
    modelSummary.append(configuration);
    const modelInfo = node("p");
    modelNote.append(modelSummary, modelInfo);
    modelStatus.append(modelNote, settings);
    heading.insertBefore(modelStatus, refreshButton);
    const layout = node("div", "rs-task-layout");
    const sidebar = node("div", "rs-task-sidebar");
    const form = node("form", "rs-card rs-task-form");
    form.tabIndex = -1;
    const formHeading = node("div", "rs-task-form-heading");
    const returnToResult = button("返回任务结果"); returnToResult.classList.add("rs-task-return");
    formHeading.append(node("h3", "rs-card-title", "新建任务"), returnToResult);
    form.append(formHeading);
    kindLabels.discover_qa = "下载与原文问答";
    const kind = select(Object.entries(kindLabels).filter(([value]) => !["discover_qa","future_filter"].includes(value)));
    form.append(field("任务类型", kind));
    const documentsGroup = node("fieldset", "rs-fieldset rs-document-group");
    const legend = node("legend", "rs-label", "参考文献");
    const count = node("span", "rs-selected-count");
    count.setAttribute("role", "status");
    legend.append(count);
    const filter = input("search", "搜索文献标题或文件名");
    filter.setAttribute("aria-label", "筛选参考文献");
    const noMatches = node("p", "rs-muted", "没有匹配的文献，请修改搜索词。");
    const documentTools = node("div", "rs-document-tools");
    life.on(filter, "input", filterDocuments);
    life.on(filter, "keydown", event => {
      if (event.key === "Enter" && !event.isComposing) event.preventDefault();
    });
    const older = input("checkbox");
    const olderLabel = node("label", "rs-check-label");
    olderLabel.append(older, node("span", "", "同时显示非活动版本"));
    const documentChoices = node("div", "rs-document-choices");
    documentTools.append(filter, olderLabel);
    documentsGroup.append(legend, documentTools, documentChoices);
    form.append(documentsGroup);
    const single = select([]);
    const singleField = field("待翻译文献", single);
    form.append(singleField);
    const scope = select([["document", "整篇可用文本"], ["page", "指定页面"]]);
    const page = input("number"); page.min = "1"; page.step = "1"; page.value = "1";
    const pageField = field("物理页码", page);
    const scopeGroup = node("div", "rs-form-row"); scopeGroup.append(field("翻译范围", scope), pageField);
    form.append(scopeGroup);
    const target = select([["zh", "中文"], ["en", "学术英文"]]);
    const targetField = field("目标语言", target); form.append(targetField);
    const glossaryInput=textarea("每行一项，例如：perplexity => 困惑度\nn-gram => n-gram",3);
    glossaryInput.maxLength=10000;
    const glossaryField=field("统一术语（可选，最多50项）",glossaryInput);form.append(glossaryField);
    const prompt = textarea("输入希望从原文核验的问题。", 6);
    const promptField = field("研究问题", prompt);
    promptField.classList.add("rs-task-prompt");
    form.insertBefore(promptField, documentsGroup);
    const agentOptions = node("fieldset", "rs-fieldset rs-agent-options");
    agentOptions.append(node("legend", "rs-label", "智能研究范围"));
    const agentMode = select([["qa", "回答问题"], ["compare", "比较文献"]]);
    agentMode.setAttribute("aria-label", "研究方式");
    const agentPublicQuery = input("text", "例如 retrieval augmented generation；留空不追加关键词检索");
    agentPublicQuery.maxLength = 500;
    const agentSubscription = select([["", "不使用订阅"]]); agentSubscription.setAttribute("aria-label", "检查已有 arXiv 订阅（可选）");
    const agentSubscriptionRefresh = button("刷新订阅列表"), agentSubscriptionNote = node("p", "rs-muted rs-small", "选择已有订阅将允许本任务检查其更新，不修改订阅的定期设置。");
    let agentSubscriptionsLoaded = false, agentSubscriptionsLoading = false;
    const agentImport = input("checkbox"), agentImportLabel = node("label", "rs-check-label");
    agentImportLabel.append(agentImport, node("span", "", "允许将本次检索或订阅更新中的最多 1 篇论文下载、导入并解析到当前空间"));
    agentOptions.append(field("研究方式", agentMode), field("arXiv 公开检索词（可选）", agentPublicQuery),
      field("检查已有 arXiv 订阅（可选）", agentSubscription), agentSubscriptionRefresh, agentSubscriptionNote,
      agentImportLabel, node("p", "rs-muted rs-small", "填写检索词或选择订阅才启用相应公开检索；不勾选导入时不下载论文。工具执行记录会随任务保存。"));
    form.append(agentOptions);
    const futureSearchOptions=node('fieldset','rs-fieldset');
    futureSearchOptions.append(node('legend','rs-label','最新研究检索范围'));
    const liveSearch=input('checkbox');liveSearch.checked=true;
    const liveLabel=node('label','rs-check-label');liveLabel.append(liveSearch,node('span','','本次强制实时检索，不复用缓存'));
    const researchDays=select([['30','最近30天'],['90','最近90天'],['365','最近一年']]);researchDays.value='90';
    futureSearchOptions.append(liveLabel,field('论文提交时间',researchDays));form.append(futureSearchOptions);
    const inputNote = node("p", "rs-muted rs-small"); form.append(inputNote);
    const submit = button("创建研究任务", true); submit.type = "submit"; submit.disabled = true;
    form.append(submit, node("p", "rs-muted rs-small", "执行任务时，所选原文或输入文本将发送到你配置的模型服务。"));
    sidebar.append(form);
    const history = node("section", "rs-card");
    history.tabIndex = -1;
    history.append(node("h3", "rs-card-title", "任务历史"));
    const historyDocument = select([["", "全部文献"]]);
    const historyStatus = select([["", "全部状态"], ...Object.entries(statusLabels)]);
    const historyFilters = node("div", "rs-history-filters");
    historyFilters.hidden = true;
    historyFilters.append(field("按文献筛选", historyDocument), field("按状态筛选", historyStatus));
    const historyNotice = node("p", "rs-muted rs-small rs-history-notice");
    historyNotice.setAttribute("role", "status"); historyNotice.hidden = true;
    history.append(historyFilters, historyNotice);
    const historyList = node("div", "rs-history"); history.append(historyList); sidebar.append(history);
    const detail = node("section", "rs-card rs-task-detail");
    detail.hidden = true; detail.tabIndex = -1;
    const shortcuts = node("div", "rs-task-shortcuts");
    const newTask = button("新建任务"), viewHistory = button("任务历史");
    shortcuts.append(newTask, viewHistory);
    const taskReadNotice = node("div", "rs-task-read"); taskReadNotice.hidden = true;
    const taskReadMessage = node("p", "rs-task-read-message"); taskReadMessage.setAttribute("role", "status");
    const retryTaskRead = button("重新读取任务"); retryTaskRead.hidden = true;
    taskReadNotice.append(taskReadMessage, retryTaskRead);
    const detailHeading = node("h3", "rs-card-title", "选择或创建一个任务");
    const meta = node("p", "rs-muted rs-small");
    const status = node("p", "rs-job-status"); status.setAttribute("role", "status");
    const phase = node("div", "rs-task-phase"); phase.hidden = true;
    const phaseSpinner = node("span", "spinner rs-phase-spinner");
    phaseSpinner.setAttribute("aria-hidden", "true");
    const phaseLabel = node("span", "rs-phase-label"); phaseLabel.setAttribute("role", "status");
    const phaseTime = node("span", "rs-muted rs-small rs-phase-time");
    phase.append(phaseSpinner, phaseLabel, phaseTime);
    const usage = node("p", "rs-muted rs-small");
    const progress = node("progress", "rs-progress"); progress.hidden = true;
    progress.setAttribute("aria-label", "已保存的任务进度");
    const actions = node("div", "rs-actions");
    const cancel = button("取消任务"), retry = button("继续重试");
    const continueTask = button("基于此结果继续"); continueTask.hidden = true;
    continueTask.setAttribute("aria-expanded", "false");
    const recheckDirections = button("按全文判定并筛选方向"); recheckDirections.hidden = true;
    const exportLink = link("导出任务与来源", "#"); exportLink.setAttribute("role", "link");
    actions.append(cancel, retry, continueTask, recheckDirections, exportLink); actions.hidden = true;
    const followUpForm = node("form", "rs-follow-up-form");
    followUpForm.hidden = true;
    const followUpOrigin = node("p", "rs-muted rs-small");
    const followUpDocuments = node("ul", "rs-follow-up-documents");
    const followUpQuestion = textarea("针对这批文献输入新的问题。", 3);
    followUpQuestion.required = true; followUpQuestion.maxLength = 4000;
    const followUpSubmit = button("提交追问", true); followUpSubmit.type = "submit";
    const followUpCancel = button("取消追问");
    const followUpActions = node("div", "rs-actions"); followUpActions.append(followUpSubmit, followUpCancel);
    const followUpNotice = node("p", "rs-error-text rs-small"); followUpNotice.setAttribute("role", "status");
    followUpForm.append(node("h4", "", "沿用原任务的文献与解析版本"), followUpOrigin, followUpDocuments,
      field("追问", followUpQuestion), followUpNotice, followUpActions);
    let followUpParent = null;
    function closeFollowUp() {
      followUpParent = null; followUpForm.hidden = true;
      continueTask.setAttribute("aria-expanded", "false");
      followUpQuestion.value = ""; followUpNotice.textContent = "";
    }
    life.on(continueTask, "click", () => {
      const job = currentTask(), saved = job?.follow_up;
      if (continueTask.disabled || !saved?.documents?.length) return;
      if (followUpParent !== job.id) {
        closeFollowUp(); followUpParent = job.id;
        followUpOrigin.textContent = `来源任务 · ${taskTitle(job)}`;
        followUpDocuments.replaceChildren();
        for (const doc of saved.documents) {
          const item = node("li", "");
          item.append(node("span", "", doc.title || doc.document_id),
            node("code", "", `解析版本 ${doc.run_id}`));
          followUpDocuments.append(item);
        }
      }
      followUpForm.hidden = false;
      continueTask.setAttribute("aria-expanded", "true");
      syncTaskActions(); followUpQuestion.focus();
    });
    life.on(followUpCancel, "click", () => { closeFollowUp(); continueTask.focus(); });
    life.on(followUpForm, "submit", async event => {
      event.preventDefault();
      const job = currentTask(), question = followUpQuestion.value.trim();
      if (!job || job.id !== followUpParent || followUpSubmit.disabled) return;
      if (!question) { followUpNotice.textContent = "请输入追问。"; followUpQuestion.focus(); return; }
      const revision = state.selectionRevision;
      followUpNotice.textContent = "";
      state.taskActions.add(job.id); syncTaskActions();
      try {
        const response = await life.api("/api/research/tasks", jsonOptions({
          kind: "agent_research", source_task_id: job.id, question,
        }));
        if (acceptCreatedJob(response.job, revision)) {
          life.show("追问任务已创建。"); revealSection(detail);
        }
      } catch (error) {
        if (currentTask()?.id === job.id && followUpParent === job.id && revision === state.selectionRevision) {
          followUpNotice.textContent = error.message;
        }
      } finally {
        state.taskActions.delete(job.id);
        if (life.alive) syncTaskActions();
      }
    });
    life.on(recheckDirections,"click",async()=>{
      const job = currentTask();
      if (!job || recheckDirections.disabled || recheckDirections.hidden) return;
      const revision = state.selectionRevision;
      state.taskActions.add(job.id); syncTaskActions();
      try {
        const response = await life.api('/api/research/tasks', jsonOptions({kind:'future_filter',source_task_id:job.id}));
        acceptCreatedJob(response.job, revision);
      } catch (error) { if (currentTask()?.id === job.id && revision === state.selectionRevision) life.show(error.message, true); }
      finally { state.taskActions.delete(job.id); if (life.alive) syncTaskActions(); }
    });
    life.on(retryTaskRead, "click", () => { if (state.taskRead?.error) void selectJob(state.requestedJobId, true); });
    const resultArea = node("div", "rs-result");
    const streamPanel = node('section', 'rs-stream-preview'); streamPanel.hidden = true;
    const streamTitle = node('h4', '', '正在生成 · 待审核草稿');
    const streamNote = node('p', 'rs-muted rs-small', '文字随模型实时返回；尚未完成事实、原文引用和完整性校验，请以最终结果为准。');
    const streamText = node('pre', 'rs-stream-text');
    streamPanel.append(streamTitle, streamNote, streamText);
    resultArea.append(node("p", "rs-empty", "这里将显示实际任务结果。模型未配置时不会生成示例答案。"));
    const eventDetails = node("details", "rs-events");
    eventDetails.append(node("summary", "", "执行记录"));
    const eventList = node("ol", "rs-event-list"); eventDetails.append(eventList); eventDetails.hidden = true;
    detail.append(shortcuts, taskReadNotice, detailHeading, meta, status, phase, progress, usage, actions, followUpForm, streamPanel, resultArea, eventDetails);
    layout.append(sidebar, detail); life.shell.append(layout);

    function revealSection(section) {
      section.focus({ preventScroll: true });
      section.scrollIntoView({ block: "start", behavior: "auto" });
    }
    function revealTaskResult() {
      if (!life.alive || state.suspended) return;
      if (getComputedStyle(shortcuts).display !== "none") revealSection(detail);
    }
    life.on(newTask, "click", () => { revealSection(form); kind.focus({ preventScroll: true }); });
    life.on(viewHistory, "click", () => revealSection(history));
    life.on(returnToResult, "click", revealTaskResult);

    function visibleDocuments() { return state.documents.filter((doc) => !doc.archived_at && (older.checked || doc.is_current_version !== false)); }
    function updateSelectionCount() {
      count.textContent = `已选 ${state.selectedDocuments.size} 篇 / 最多 20 篇`;
    }
    function filterDocuments() {
      const term = filter.value.trim().toLowerCase();
      const choices = documentChoices.querySelectorAll(".rs-document-choice");
      let matches = 0;
      for (const choice of choices) {
        choice.hidden = !choice.dataset.search.includes(term);
        if (!choice.hidden) matches++;
      }
      noMatches.hidden = !choices.length || matches > 0;
      documentChoices.scrollTop = 0;
    }
    function renderDocuments() {
      const visible = visibleDocuments();
      const valid = new Set(visible.filter((doc) => doc.available_run).map((doc) => doc.id));
      state.selectedDocuments = new Set([...state.selectedDocuments].filter((id) => valid.has(id)));
      const singleBefore = single.value;
      single.replaceChildren(); documentChoices.replaceChildren();
      if (!visible.length) documentChoices.append(node("p", "rs-muted rs-small", "文献库尚无可选资料，请先导入并解析PDF。"));
      for (const doc of visible) {
        const choice = node("label", "rs-document-choice");
        choice.title = doc.title || doc.filename || "未命名文献";
        choice.dataset.search = `${choice.title} ${doc.filename || ""}`.toLowerCase();
        const check = input("checkbox"); check.value = doc.id; check.disabled = !doc.available_run;
        check.checked = state.selectedDocuments.has(doc.id);
        check.addEventListener("change", () => {
          if (check.checked && state.selectedDocuments.size >= 20) { check.checked = false; life.show("单个任务最多选择20篇文献。", true); return; }
          if (check.checked) state.selectedDocuments.add(doc.id); else state.selectedDocuments.delete(doc.id);
          updateSelectionCount();
        });
        const info = node("span", ""); info.append(node("span", "rs-document-title", doc.title || doc.filename || "未命名文献"),
          node("small", "rs-muted", doc.available_run ? `${doc.page_count}页 · ${doc.is_current_version === false ? "非活动版本" : "活动版本"}` : "尚无可用解析文字"));
        choice.append(check, info); documentChoices.append(choice);
        if (doc.available_run) { const option = node("option", "", doc.title || doc.filename); option.value = doc.id; single.append(option); }
      }
      documentChoices.append(noMatches);
      filterDocuments();
      updateSelectionCount();
      if (valid.has(singleBefore)) single.value = singleBefore;
      updatePageLimit();
    }
    function updatePageLimit() {
      const doc = state.documents.find((item) => item.id === single.value);
      if (doc) page.max = String(doc.page_count); else page.removeAttribute("max");
      const value = page.valueAsNumber;
      if (!page.disabled && Number.isInteger(value) && Number.isInteger(doc?.page_count) && doc.page_count > 0) {
        const bounded = Math.min(doc.page_count, Math.max(1, value));
        if (bounded !== value) {
          page.value = String(bounded);
          life.show(`已按当前文献调整为第 ${bounded} 页（共 ${doc.page_count} 页）。`);
        }
      }
    }
    function changeKind() {
      const taskKind = kind.value, isDocumentTranslation = taskKind === "translate", isTextTranslation = taskKind === "translate_text";
      const isAgent = taskKind === "agent_research";
      agentOptions.hidden = !isAgent; agentOptions.disabled = !isAgent;
      if (isAgent && !agentSubscriptionsLoaded) loadAgentSubscriptions();
      updateAgentImport();
      documentsGroup.hidden = isDocumentTranslation || isTextTranslation;
      singleField.hidden = !isDocumentTranslation; scopeGroup.hidden = !isDocumentTranslation;
      const isPageTranslation = isDocumentTranslation && scope.value === "page";
      pageField.hidden = !isPageTranslation; page.required = isPageTranslation; page.disabled = !isPageTranslation;
      updatePageLimit();
      targetField.hidden = !isDocumentTranslation && !isTextTranslation;
      glossaryField.hidden = !isDocumentTranslation && !isTextTranslation;
      futureSearchOptions.hidden=taskKind!=='future_work';
      promptField.hidden = isDocumentTranslation;
      prompt.required = ["qa", "compare", "agent_research", "draft", "translate_text"].includes(taskKind);
      const label = taskKind === "draft" ? "研究idea与论文框架要求" : isTextTranslation ? "待翻译学术文本" : ["review", "future_work"].includes(taskKind) ? "关注方向（可选）" : "研究问题";
      promptField.firstChild.textContent = label;
      prompt.maxLength = isTextTranslation ? 60000 : ["qa", "compare", "agent_research"].includes(taskKind) ? 4000 : 10000;
      prompt.placeholder = isTextTranslation ? "粘贴需要翻译的摘要或正文。" : taskKind === "draft" ? "描述研究目标、已有工作与准备验证的想法。" : "说明希望核验的问题或关注的研究方向。";
      inputNote.textContent = taskKind === "future_work" ? "按所选提交时间范围检索arXiv，保存真实检索回执，获取最多3篇公开PDF并逐条件审核。仅同一论文充分、共同覆盖全部条件且联合审核通过时移出候选；部分覆盖和证据不足保留，原始记录不删除。"
        : isAgent ? "模型会在所选范围内调用检索、引用图谱等工具，再依据可用原文生成答案；证据不足时会说明缺口。可在执行记录中核对实际操作。"
        : isDocumentTranslation ? "整篇翻译覆盖全部可用文本块；扫描或失败页面会单独标注，不会假装完成。"
        : taskKind === "draft" ? "生成的是待验证研究框架，不会把计划中的实验当成已完成结果。" : "";
    }
    function updateAgentImport() {
      agentImport.disabled = !agentPublicQuery.value.trim() && !agentSubscription.value;
      if (agentImport.disabled) agentImport.checked = false;
    }
    async function loadAgentSubscriptions() {
      if (agentSubscriptionsLoading || !life.alive) return;
      agentSubscriptionsLoading = true; agentSubscription.disabled = true; agentSubscriptionRefresh.disabled = true;
      agentSubscriptionNote.textContent = "正在读取当前空间的订阅列表…";
      try {
        const response = await life.api("/api/subscriptions");
        if (!life.alive) return;
        if (!Array.isArray(response.subscriptions)) throw new Error("订阅列表格式无效。");
        const prior = agentSubscription.value;
        agentSubscription.replaceChildren();
        const empty = node("option", "", "不使用订阅"); empty.value = ""; agentSubscription.append(empty);
        for (const item of response.subscriptions) {
          if (typeof item.id !== "string" || !item.id) continue;
          const option = node("option", "", `${item.query || item.id}${item.enabled === false ? "（定期检查已暂停）" : ""}`);
          option.value = item.id; agentSubscription.append(option);
        }
        if ([...agentSubscription.options].some(option => option.value === prior)) agentSubscription.value = prior;
        agentSubscriptionsLoaded = true;
        agentSubscriptionNote.textContent = response.subscriptions.length ? "选择已有订阅将允许本任务检查其更新，不修改订阅的定期设置。" : "当前空间暂无订阅；可在“发现与追踪”中创建，也可直接填写本次检索词。";
      } catch (error) {
        if (!life.alive) return;
        agentSubscriptionsLoaded = false;
        const empty = node("option", "", "不使用订阅"); empty.value = ""; agentSubscription.replaceChildren(empty);
        agentSubscriptionNote.textContent = `订阅列表读取失败：${error.message} 可点击“刷新订阅列表”重试；仍可使用本地资料或检索词。`;
      } finally {
        agentSubscriptionsLoading = false;
        if (life.alive) { agentSubscription.disabled = false; agentSubscriptionRefresh.disabled = false; updateAgentImport(); }
      }
    }
    function taskTitle(job) {
      return job.title || kindLabels[job.kind] || job.kind;
    }
    function renderHistoryDocuments() {
      const previous = historyDocument.value;
      historyDocument.replaceChildren(new Option("全部文献", ""));
      for (const doc of state.historyDocuments || state.documents) {
        historyDocument.append(new Option(`${doc.title || doc.filename || doc.id}${doc.archived_at ? "（已归档）" : ""}`, doc.id));
      }
      if (previous && ![...historyDocument.options].some(option => option.value === previous)) {
        historyDocument.append(new Option(`文献 ${previous.slice(0, 8)}`, previous));
      }
      historyDocument.value = previous;
    }
    function renderHistory() {
      const documentId = historyDocument.value, status = historyStatus.value;
      historyFilters.hidden = !state.jobs.length && !documentId && !status;
      const jobs = state.jobs.filter(job => (!status || job.status === status) &&
        (!documentId || (job.document_ids || []).includes(documentId)));
      if (!jobs.length) {
        historyList.replaceChildren();
        if (!state.historyLoading && historyNotice.hidden) historyList.append(node("p", "rs-muted rs-small",
          documentId || status ? "没有符合筛选条件的任务。" : "暂无研究任务。创建后可在这里查看结果与原文证据。"));
        return;
      }
      historyList.querySelector("p")?.remove();
      const existing = new Map([...historyList.querySelectorAll('.rs-history-item')].map(entry => [entry.dataset.jobId, entry]));
      const retained = new Set();
      let index = 0;
      for (const job of jobs) {
        let entry = existing.get(job.id);
        if (!entry) {
          entry = button(""); entry.className = "rs-history-item"; entry.dataset.jobId = job.id;
          entry.append(node("strong", ""), node("span", ""));
          entry.addEventListener("click", () => selectJob(job.id, true));
        }
        entry.classList.toggle("is-selected", job.id === state.selectedJob?.id);
        entry.setAttribute("aria-pressed", String(job.id === state.selectedJob?.id));
        const requested = job.id === state.requestedJobId && state.taskRead;
        entry.classList.toggle("is-requested", Boolean(requested));
        const title = taskTitle(job);
        const type = kindLabels[job.kind] || job.kind;
        const readStatus = requested ? (requested.error ? " · 读取失败" : " · 正在读取") : "";
        const summary = `${title === type ? "" : `${type} · `}${statusLabels[job.status] || job.status} · ${dateLabel(job.created_at)}${readStatus}`;
        if (entry.firstChild.textContent !== title) entry.firstChild.textContent = title;
        if (entry.lastChild.textContent !== summary) entry.lastChild.textContent = summary;
        if (historyList.children[index] !== entry) historyList.insertBefore(entry, historyList.children[index] || null);
        retained.add(entry); index++;
      }
      for (const entry of [...historyList.children]) if (!retained.has(entry)) entry.remove();
    }
    async function loadHistory() {
      const generation = ++state.historyGeneration;
      const current = () => life.alive && !state.suspended && generation === state.historyGeneration;
      const params = new URLSearchParams();
      if (historyDocument.value) params.set("document_id", historyDocument.value);
      if (historyStatus.value) params.set("status", historyStatus.value);
      const priorJobs = new Map(state.jobs.map(job => [job.id, job]));
      state.historyLoading = true;
      historyNotice.textContent = "正在读取任务历史…"; historyNotice.hidden = false;
      historyList.setAttribute("aria-busy", "true");
      renderHistory();
      try {
        const response = await life.api("/api/research/tasks" + (params.size ? `?${params}` : ""));
        if (!current()) return false;
        const updatedJobs = state.jobs.filter(job => job !== priorJobs.get(job.id));
        state.jobs = response.jobs || [];
        for (const job of updatedJobs) rememberLatestJob(job);
        if (Array.isArray(response.documents)) state.historyDocuments = response.documents;
        renderHistoryDocuments();
        historyNotice.hidden = true;
        return true;
      } catch (error) {
        if (current()) historyNotice.textContent = `任务历史读取失败。刷新资料与任务可重试。 ${error.message}`;
        return false;
      } finally {
        if (current()) {
          state.historyLoading = false;
          historyList.setAttribute("aria-busy", "false");
          renderHistory();
        }
      }
    }
    for (const filter of [historyDocument, historyStatus]) life.on(filter, "change", () => { void loadHistory(); });
    function openEvidence(source, jobId, {showError = true} = {}) {
      if (typeof options.onEvidence !== "function") return Promise.resolve();
      if (currentTask()?.id !== jobId) {
        if (life.alive && !state.suspended && state.taskRead) life.show(state.taskRead.error
          ? "请先重新读取或选择任务，再查看原文引用。" : "任务切换中，请等待读取完成后再查看原文引用。");
        return Promise.resolve();
      }
      // Viewing this result is a newer intent than an earlier pending create.
      // Keep its task as the return point if that creation completes offscreen.
      const revision = ++state.selectionRevision;
      return Promise.resolve().then(() => {
        if (revision === state.selectionRevision && currentTask()?.id === jobId) return options.onEvidence(source);
      }).catch((error) => {
        if (revision === state.selectionRevision && currentTask()?.id === jobId) {
          if (showError) life.show(error.message || "无法打开原文出处。", true);
          else throw error; // Bilingual reading retains its own feedback handler.
        }
      });
    }
    function citationButtons(claim, sources, contextLabel = "") {
      const row = node("div", "rs-citations");
      const jobId = state.selectedJob?.id;
      for (const [index,citation] of (Array.isArray(claim.citations) ? claim.citations : []).entries()) {
        const source = sources.get(citation.evidence_id); if (!source) continue;
        const caption=`第${source.page}页 · ${source.document_title || source.filename || "原文"}`;
        const cite = button(`${contextLabel ? `引用${index+1} · ` : ''}${caption}`);
        if(contextLabel)cite.setAttribute('aria-label',`${contextLabel}，引用${index+1}，${caption}`);
        cite.className = "rs-citation"; cite.title = citation.quote || "查看原文";
        cite.disabled = typeof options.onEvidence !== "function";
        cite.addEventListener("click", () => openEvidence(source, jobId)); row.append(cite);
      }
      return row;
    }
    function reviewForClaim(claim, index, citations, sources, grounding) {
      if (grounding?.status !== "passed") return null;
      // A structured review saves factual verdicts in its accepted attempt.
      // Its separate coverage audit links claims to dimensions, not to verdicts.
      const attempt = grounding.response_kind === "review" && Array.isArray(grounding.attempts) ? grounding.attempts.at(-1) : null;
      const coverage = Array.isArray(grounding.review_coverage) ? grounding.review_coverage.at(-1) : null;
      const sectionAudit = !grounding.claim_catalog && Number.isInteger(attempt?.attempt)
        && Array.isArray(attempt.claims) && Array.isArray(attempt.problems) && !attempt.problems.length
        && coverage?.attempt === attempt.attempt;
      const catalog = sectionAudit ? coverage.claim_catalog : grounding.claim_catalog;
      const reviews = sectionAudit ? attempt.reviews : grounding.claim_reviews;
      if (!Array.isArray(catalog) || !Array.isArray(reviews)) return null;
      const identities = catalog.filter(entry => entry?.claim_index === index);
      const verdicts = reviews.filter(entry => entry?.claim_index === index);
      if (identities.length !== 1 || verdicts.length !== 1) return null;
      const [identity] = identities, [review] = verdicts;
      if (typeof identity.claim_id !== "string" || !identity.claim_id || identity.text !== claim.text
          || (review.claim_id !== identity.claim_id && !(sectionAudit && review.claim_id == null))
          || !Array.isArray(identity.citations) || identity.citations.length !== citations.length) return null;
      if (sectionAudit) {
        const own = attempt.claims.filter(entry => entry?.claim_index === index);
        if (own.length !== 1 || own[0].claim_id !== identity.claim_id) return null;
      }
      const matches = citations.length && citations.every((citation, citationIndex) => {
        const recorded = identity.citations[citationIndex], source = sources.get(citation.evidence_id);
        return typeof citation.quote === "string" && citation.quote.trim() && recorded
          && citation.evidence_id === recorded.evidence_id && citation.quote === recorded.quote
          && (citation.quote_id ?? null) === (recorded.quote_id ?? null)
          && (!source || (["document_id", "run_id", "block_id", "page"].every(key => source[key] === recorded[key])
            && JSON.stringify(source.bbox) === JSON.stringify(recorded.bbox)));
      });
      return matches ? review : null;
    }
    function claimEvidenceCard(claim, index, sources, grounding) {
      const citations = Array.isArray(claim.citations) ? claim.citations : [];
      const review = reviewForClaim(claim, index, citations, sources, grounding);
      const details = node("details", "rs-claim-evidence");
      const summary = node("summary", "", citations.length ? `证据与审核 · ${citations.length} 条引文` : "证据与审核");
      summary.setAttribute("aria-label", `第 ${index + 1} 条结论，${summary.textContent}`);
      details.append(summary);
      const contents = node("div", "rs-claim-evidence-body");
      for (const citation of citations) {
        const source = sources.get(citation.evidence_id);
        const page = Number.isInteger(source?.page) && source.page > 0 ? `第 ${source.page} 页` : "页码未记录";
        const title = source?.document_title || source?.filename || "原文";
        const figure = node("figure", "rs-claim-excerpt");
        figure.append(node("figcaption", "", `${title} · ${page}`));
        if (typeof citation.quote === "string" && citation.quote.trim()) {
          figure.append(node("blockquote", "rs-claim-quote", citation.quote));
        } else figure.append(node("p", "rs-muted rs-small", "该引用未保存原文引句。"));
        contents.append(figure);
      }
      if (!citations.length) contents.append(node("p", "rs-muted rs-small", "这条结论未保存原文引句。"));
      const verdict = review?.verdict === "supported" ? "原文支持"
        : review?.verdict === "unsupported" ? "原文支持不足" : "未记录可匹配的逐条审核";
      const audit = node("div", "rs-claim-audit");
      audit.append(node("strong", "", `逐条审核 · ${verdict}`));
      if (typeof review?.reason === "string" && review.reason.trim()) audit.append(node("p", "", review.reason));
      contents.append(audit); details.append(contents);
      return details;
    }
    function renderClaims(parent, claims, sources, grounding, offset = 0) {
      for (const [index, claim] of (Array.isArray(claims) ? claims : []).entries()) {
        const item = node("div", "rs-claim");
        item.append(node("p", "rs-prose", claim.text || ""), citationButtons(claim, sources),
          claimEvidenceCard(claim, offset + index, sources, grounding));
        parent.append(item);
      }
    }
    function renderGuardrailOverview(job, output, sources) {
      const grounding = output?.grounding && typeof output.grounding === "object" ? output.grounding : null;
      const agentTrace = Array.isArray(output?.agent_trace) ? output.agent_trace.filter(e => e && typeof e === "object") : [];
      const resultTrace = Array.isArray(output?.trace) ? output.trace.filter(e => e && typeof e === "object") : [];
      const allClaims = Array.isArray(output?.claims) && output.claims.length
        ? output.claims
        : (Array.isArray(output?.sections) ? output.sections.flatMap(sec => Array.isArray(sec?.claims) ? sec.claims : []) : []);
      if (!grounding && !agentTrace.length && !allClaims.length) return null;

      let supportedCount = 0;
      let reviewedCount = 0;
      let totalCitations = 0;
      for (const [index, claim] of allClaims.entries()) {
        const cites = Array.isArray(claim?.citations) ? claim.citations : [];
        totalCitations += cites.length;
        const review = reviewForClaim(claim, index, cites, sources, grounding);
        if (review) {
          reviewedCount += 1;
          if (review.verdict === "supported") supportedCount += 1;
        }
      }

      const pinnedSet = new Set();
      for (const src of sources.values()) {
        if (src?.document_id && src?.run_id) pinnedSet.add(`${src.document_id}:${src.run_id}`);
      }
      const pinnedCount = pinnedSet.size;
      const attempts = Array.isArray(grounding?.attempts) ? grounding.attempts.filter(a => a && typeof a === "object") : [];
      const repairs = Array.isArray(grounding?.claim_repairs) ? grounding.claim_repairs.filter(r => r && typeof r === "object") : [];
      const interceptedProblems = [];
      for (const attempt of attempts) {
        if (Array.isArray(attempt.problems) && attempt.problems.length) {
          for (const problem of attempt.problems) {
            if (typeof problem === "string" && problem.trim()) {
              interceptedProblems.push({ attempt: attempt.attempt, problem: problem.trim() });
            }
          }
        }
      }

      const retrievalModeLabels = {
        bm25_dense_rrf: "BM25 + BGE 向量 RRF",
        bilingual_bm25_dense_rrf: "双语扩展 + BM25 + BGE RRF",
        bm25_lexical: "BM25 词法检索",
        bilingual_bm25_lexical: "双语扩展 + BM25 词法",
      };
      const retrievalMode = output?.retrieval?.mode;
      const retrievalLabel = (typeof retrievalMode === "string" && retrievalModeLabels[retrievalMode]) || "";

      const panel = node("section", "rs-guardrail-bar");
      panel.setAttribute("aria-label", "四级抗幻觉核验与执行摘要");

      const header = node("div", "rs-guardrail-head");
      const titleGroup = node("div", "rs-guardrail-title-group");
      const statusBadge = node("span", "rs-guardrail-badge");
      if (output?.status === "insufficient_evidence") {
        statusBadge.classList.add("is-caution");
        statusBadge.textContent = "证据不足 · 保守拦截";
      } else if (grounding?.status === "passed") {
        statusBadge.classList.add("is-passed");
        statusBadge.textContent = "四级核验通过";
      } else {
        statusBadge.classList.add("is-neutral");
        statusBadge.textContent = "可溯源执行摘要";
      }
      titleGroup.append(statusBadge, node("strong", "rs-guardrail-heading", "抗幻觉护栏与版本溯源"));
      header.append(titleGroup);

      const metaTagParts = [];
      if (typeof output?.prompt_version === "string" && output.prompt_version) metaTagParts.push(output.prompt_version);
      if (typeof grounding?.claim_repair_prompt_version === "string" && grounding.claim_repair_prompt_version) {
        metaTagParts.push(grounding.claim_repair_prompt_version);
      }
      if (metaTagParts.length) header.append(node("span", "rs-guardrail-version", metaTagParts.join(" · ")));
      panel.append(header);

      const metrics = node("div", "rs-guardrail-metrics");
      const addMetric = (label, value, tone = "") => {
        const chip = node("div", `rs-guardrail-metric${tone ? ` is-${tone}` : ""}`);
        chip.append(node("span", "rs-guardrail-metric-label", label), node("strong", "rs-guardrail-metric-value", value));
        metrics.append(chip);
      };
      if (allClaims.length) {
        const verifyText = reviewedCount ? `${supportedCount}/${allClaims.length} 条原文支持` : `${allClaims.length} 条结论`;
        addMetric("逐条原文核验", verifyText, reviewedCount && supportedCount === allClaims.length ? "ready" : "");
      }
      if (pinnedCount || sources.size) {
        addMetric("锁定解析版本", `${pinnedCount || 1} 份版本 · ${sources.size} 处锚点`, "accent");
      }
      if (grounding) {
        const hasSelfRepair = repairs.length > 0 || interceptedProblems.length > 0;
        const repairText = hasSelfRepair
          ? `${attempts.length || 1} 轮审核 · 拦截 ${interceptedProblems.length} / 修复 ${repairs.length}`
          : `${attempts.length || 1} 轮审核 · 0 处拦截`;
        addMetric("拦截与自修复", repairText, hasSelfRepair ? "evidence" : "");
      }
      if (agentTrace.length) {
        const okCount = agentTrace.filter(e => e.status === "ok").length;
        const totalMs = agentTrace.reduce((acc, e) => acc + (typeof e.elapsed_ms === "number" && Number.isFinite(e.elapsed_ms) && e.elapsed_ms >= 0 ? e.elapsed_ms : 0), 0);
        addMetric("受控工具回执", `${okCount}/${agentTrace.length} 步${totalMs > 0 ? ` · ${totalMs} ms` : ""}`, "accent");
      }
      if (retrievalLabel) {
        addMetric("证据检索通道", retrievalLabel);
      }
      if (metrics.childElementCount) panel.append(metrics);

      const stages = node("ol", "rs-guardrail-stages");
      const addStage = (stepNum, name, detailText, stateClass) => {
        const li = node("li", `rs-guardrail-stage is-${stateClass}`);
        li.append(
          node("span", "rs-guardrail-stage-num", stepNum),
          node("span", "rs-guardrail-stage-name", name),
          node("span", "rs-guardrail-stage-detail", detailText),
        );
        stages.append(li);
      };
      const hasCoverage = Boolean(grounding?.response_coverage || (Array.isArray(grounding?.review_coverage) && grounding.review_coverage.length) || grounding?.coverage_method);
      addStage("01", "固定版本证据召回", sources.size ? `锁定 ${pinnedCount || 1} 份解析 · ${sources.size} 处锚点` : "无可用正文锚点", sources.size ? "done" : "muted");
      addStage("02", "独立引句绑定生成", allClaims.length ? `${allClaims.length} 条结论 · ${totalCitations} 处引句` : "未生成事实结论", allClaims.length ? "done" : "muted");
      addStage(
        "03",
        "逐条审核与自修复",
        repairs.length || interceptedProblems.length
          ? `拦截 ${interceptedProblems.length} 处 · 局部修复 ${repairs.length} 条`
          : (reviewedCount ? `全部 ${supportedCount}/${allClaims.length} 条支持` : (grounding?.status === "passed" ? "逐条审核通过" : "未触发或保守拦截")),
        repairs.length || interceptedProblems.length ? "repaired" : (reviewedCount || grounding?.status === "passed" ? "done" : "muted"),
      );
      addStage(
        "04",
        "覆盖度复审放行",
        hasCoverage
          ? (grounding?.status === "passed" ? "覆盖度与完整性通过" : "已记录覆盖度核验")
          : (output?.status === "insufficient_evidence" ? "按证据不足保守放行" : "按基础规则放行"),
        hasCoverage && grounding?.status === "passed" ? "done" : (output?.status === "insufficient_evidence" ? "repaired" : "muted"),
      );
      panel.append(stages);

      const hasAuditDetails = repairs.length > 0 || interceptedProblems.length > 0 || agentTrace.length > 0 || resultTrace.length > 0;
      if (hasAuditDetails) {
        const details = node("details", "rs-guardrail-details");
        const summaryParts = [];
        if (repairs.length) summaryParts.push(`局部修复 ${repairs.length} 条`);
        if (interceptedProblems.length) summaryParts.push(`拦截问题 ${interceptedProblems.length} 处`);
        if (agentTrace.length) summaryParts.push(`Agent 工具 ${agentTrace.length} 步`);
        if (!summaryParts.length && resultTrace.length) summaryParts.push(`验证步骤 ${resultTrace.length} 步`);
        details.append(node("summary", "", `展开核验拦截与执行轨迹（${summaryParts.join(" · ")}）`));

        const body = node("div", "rs-guardrail-details-body");
        if (repairs.length || interceptedProblems.length) {
          const repairBlock = node("div", "rs-guardrail-subblock");
          repairBlock.append(node("h5", "", "自动拦截与声明级局部自修复记录"));
          const repairList = node("ol", "rs-guardrail-timeline");
          const methodLabels = {
            literal_supported_clause_projection: "字面支持子句投影",
            model_local_rewrite: "固定原文局部重写",
          };
          for (const [idx, repair] of repairs.entries()) {
            const li = node("li", "rs-timeline-item is-repaired");
            const methodText = repair.repaired_claim_id === null
              ? "限定条件移入范围说明"
              : (methodLabels[repair.repair_method] || "声明级局部重写");
            const targetPos = Number.isInteger(repair.result_claim_index)
              ? `对应最终第 ${repair.result_claim_index + 1} 条结论`
              : (Number.isInteger(repair.claim_index) ? `原第 ${repair.claim_index + 1} 条结论` : "局部结论");
            const headRow = node("div", "rs-timeline-head");
            headRow.append(
              node("span", "rs-timeline-step", `修复 ${idx + 1}`),
              node("strong", "", methodText),
              node("span", "rs-timeline-chip", targetPos),
            );
            li.append(headRow);
            if (typeof repair.rejection_reason === "string" && repair.rejection_reason.trim()) {
              li.append(node("p", "rs-timeline-reason", `拦截原因：${repair.rejection_reason.trim()}`));
            }
            if (typeof repair.relocated_limitation === "string" && repair.relocated_limitation.trim()) {
              li.append(node("p", "rs-timeline-reason", `移入说明：${repair.relocated_limitation.trim()}`));
            }
            repairList.append(li);
          }
          if (!repairs.length && interceptedProblems.length) {
            for (const [idx, entry] of interceptedProblems.entries()) {
              const li = node("li", "rs-timeline-item is-repaired");
              const headRow = node("div", "rs-timeline-head");
              headRow.append(
                node("span", "rs-timeline-step", `第 ${entry.attempt || 1} 轮拦截`),
                node("strong", "", `问题 #${idx + 1}`),
              );
              li.append(headRow, node("p", "rs-timeline-reason", entry.problem));
              repairList.append(li);
            }
          }
          repairBlock.append(repairList);
          body.append(repairBlock);
        }

        if (agentTrace.length) {
          const toolLabels = {
            search_evidence: "检索原文证据",
            build_citation_graph: "构建引用图谱",
            search_arxiv: "检索 arXiv",
            check_arxiv_updates: "检查订阅更新",
            import_paper: "导入公开论文",
            prepare_parse: "检查固定版本解析",
          };
          const statusLabelsMap = { ok: "已完成", error: "失败", waiting: "等待中" };
          const toolBlock = node("div", "rs-guardrail-subblock");
          toolBlock.append(node("h5", "", "Agent 受控工具调用轨迹"));
          const timeline = node("ol", "rs-guardrail-timeline");
          for (const [idx, entry] of agentTrace.entries()) {
            const toolName = String(entry.tool || "未知工具");
            const statusKey = String(entry.status || "unknown");
            const li = node("li", `rs-timeline-item is-${statusKey === "ok" ? "ok" : statusKey === "error" ? "error" : "neutral"}`);
            const headRow = node("div", "rs-timeline-head");
            headRow.append(
              node("span", "rs-timeline-step", `Step ${idx + 1}`),
              node("strong", "", Object.hasOwn(toolLabels, toolName) ? toolLabels[toolName] : toolName),
              node("span", "rs-timeline-chip", Object.hasOwn(statusLabelsMap, statusKey) ? statusLabelsMap[statusKey] : statusKey),
            );
            if (typeof entry.elapsed_ms === "number" && Number.isFinite(entry.elapsed_ms) && entry.elapsed_ms >= 0) {
              headRow.append(node("span", "rs-timeline-chip", `${entry.elapsed_ms} ms`));
            }
            if (entry.cached === true) headRow.append(node("span", "rs-timeline-chip", "命中缓存"));
            if (entry.reused === true) headRow.append(node("span", "rs-timeline-chip", "复用检查点"));
            li.append(headRow);
            const metaParts = [];
            if (["bm25_dense_rrf", "bilingual_bm25_dense_rrf"].includes(entry.retrieval?.mode)) metaParts.push("BM25 + BGE + RRF");
            else if (entry.retrieval?.mode === "bm25_lexical") metaParts.push("BM25 词法");
            if (typeof entry.code === "string" && entry.code) metaParts.push(`状态码：${entry.code}`);
            if (metaParts.length) li.append(node("p", "rs-timeline-reason", metaParts.join(" · ")));
            timeline.append(li);
          }
          toolBlock.append(timeline);
          body.append(toolBlock);
        } else if (resultTrace.length) {
          const stepBlock = node("div", "rs-guardrail-subblock");
          stepBlock.append(node("h5", "", "验证与执行步骤"));
          const timeline = node("ol", "rs-guardrail-timeline");
          for (const [idx, step] of resultTrace.entries()) {
            const li = node("li", "rs-timeline-item is-ok");
            const headRow = node("div", "rs-timeline-head");
            headRow.append(node("span", "rs-timeline-step", `Step ${idx + 1}`), node("strong", "", step.step || "验证步骤"));
            li.append(headRow);
            if (step.detail) li.append(node("p", "rs-timeline-reason", step.detail));
            timeline.append(li);
          }
          stepBlock.append(timeline);
          body.append(stepBlock);
        }

        details.append(body);
        panel.append(details);
      }

      return panel;
    }
    function renderResult(job) {
      const signature = job.translationPaging ? `${job.id}:translation:${job.translationPaging.revision}:${job.status}`
        : `${job.id}:${job.updated_at}:${job.completed_items?.length || 0}`;
      if (state.resultStamp === signature) return;
      state.resultStamp = signature;
      const checkpoints = ['future_work','future_filter'].includes(job.kind) ? new Map((job.completed_items || []).map((item) => [item.stage, item.result])) : new Map();
      let output = job.result || checkpoints.get("future_filter_result") || checkpoints.get("future_fulltext") || checkpoints.get("future_verification") || checkpoints.get("future_synthesis");
      if (output && job.kind === 'future_work' && job.payload?.full_text_verify && !output.future_direction_filter) output = {...output, future_fulltext_pending:true};
      const addGlossary=() => {
        const entries=Object.entries(output?.glossary || job.payload?.glossary || {});
        if(!entries.length) return;
        const details=node("details","rs-events"),list=node("ul","rs-event-list");
        details.append(node("summary","",`本任务统一术语（${entries.length}项）`));
        for(const [source,target] of entries) list.append(node("li","",`${source} → ${target}`));
        details.append(list);resultArea.prepend(details);
      };
      if (job.kind === "translate") {
        if (job.translationPaging) {
          output = job.translation_summary.result_metadata;
          state.bilingual = window.ResearchBilingual.render(resultArea, output, { onEvidence: typeof options.onEvidence === "function" ? source => openEvidence(source, job.id, {showError: false}) : undefined,
            sourceKey: job.id, paging: job.translationPaging, onStale: () => {
              if (state.selectedJob?.id === job.id) { state.selectedJob.translationPaging = null; state.resultStamp = ""; }
            } });
          addGlossary();
          return;
        }
        if (job.translationPagingError) {
          resultArea.replaceChildren(node("p", "rs-muted", job.translationPagingError + " 原始记录保留，可通过完整任务导出核对。"));
          state.bilingual?.destroy(); state.bilingual = null;
          return;
        }
        if (pending(job) && !output && !job.completed_items?.length) {
          state.bilingual?.destroy(); state.bilingual = null;
          resultArea.replaceChildren(node("p", "rs-empty", job.progress > 0
            ? `已保存${job.progress}${job.total ? `/${job.total}` : ""}段译文。任务结束后加载双语阅读；导出可查看当前已保存内容。`
            : "正在逐段翻译。进度与已保存结果由服务端记录，任务结束后加载双语阅读。"));
          return;
        }
        const value = output || { blocks: job.completed_items || [], status: "partial", total_blocks: job.total || undefined,
          target_language: job.payload?.target_language || "zh" };
        if (window.ResearchBilingual) {
          state.bilingual = window.ResearchBilingual.render(resultArea, value, { onEvidence: typeof options.onEvidence === "function" ? source => openEvidence(source, job.id, {showError: false}) : undefined, sourceKey: job.id });
          addGlossary();
        } else {
          resultArea.replaceChildren(node("p", "rs-muted", "双语阅读组件未加载；可通过任务导出查看已保存结果。"));
        }
        return;
      }
      state.bilingual?.destroy(); state.bilingual = null;
      resultArea.replaceChildren();
      addGlossary();
      if (!output) { resultArea.append(node("p", "rs-empty", pending(job) ? "任务正在处理，结果保存后会在这里显示。" : "此任务尚无可展示结果。")); return; }
      if (output.future_fulltext_pending) resultArea.append(node('p','rs-result-note',`全文核验或最终筛选尚未完成，全部原始方向继续保留（${futureDirections(output).retained.length} 项）；摘要初筛仅作为历史记录。`));
      if (output.status === "insufficient_evidence") resultArea.append(node("p", "rs-result-note", "证据不足：本次未生成确定性结论。"));
      const isFutureWork = job.kind === "future_work" || output.kind === "future_work";
      if (isFutureWork && !job.result) resultArea.append(node("p", "rs-muted", "以下展示已保存的阶段结果；任务的完成或中断状态以上方记录为准。"));
      if (output.future_direction_filter) {
        const audit=output.future_direction_filter,panel=node('section','rs-result-section rs-direction-filter');
        panel.append(node('h4','','全文条件覆盖与筛选'),node('p','rs-muted',audit.notice));
        if(output.future_fulltext?.status==='controlled_evidence_selection')panel.append(node('p','rs-small rs-muted',output.future_fulltext.notice));
        const labels={fully_addressed:'充分覆盖 · 移出重点候选',partially_addressed:'部分覆盖 · 保留',evidence_insufficient:'证据不足 · 保留'};
        const showFinding=(parent,finding,review,contextLabel)=>{
          if(!finding)return;
          parent.append(node('p','rs-prose',finding.claim.text),citationButtons(finding.claim,new Map(finding.sources.map(s=>[s.evidence_id,s])),contextLabel));
          for(const [index,cite] of finding.claim.citations.entries())parent.append(node('p','rs-small rs-muted',`引用${index+1}原文`),node('blockquote','rs-future-quote',cite.quote));
          const badge=node('p','rs-small rs-muted',`本条审核：${review?.verdict==='supported'?'通过':'未通过'} · ${finding.identity.claim_id.slice(0,14)}…`);
          badge.title=finding.identity.claim_id;parent.append(badge);
          if(review?.reason)parent.append(node('p','rs-small rs-muted',review.reason));
        };
        for(const direction of audit.directions || []) {
          const card=node('section',`rs-future-direction${direction.excluded?' is-excluded':''}`);
          card.append(node('h5','',`${direction.direction_id} · ${direction.heading}`),node('p','rs-future-status',labels[direction.status] || '保留待核验'),
            node('p','rs-proposal',direction.proposed_work),node('p','rs-muted',direction.reason));
          for(const condition of direction.conditions || []) {
            const item=node('article','rs-future-direction rs-filter-condition');
            item.append(node('h5','',`${condition.condition_id} · ${condition.source_text}`),
              node('p','rs-muted',condition.status==='fully_addressed'?'本条件已充分覆盖':condition.status==='partially_addressed'?'本条件仅部分覆盖':'本条件证据不足'));
            showFinding(item,condition.finding,condition.review,`${direction.direction_id}，${condition.condition_id}`);
            if(!condition.finding)item.append(node('p','rs-muted',condition.reason));
            if(!condition.review)item.append(node('p','rs-small rs-muted','未形成可审核引句，未执行支持度审核；按保守规则保留。检索与补证过程见本方向完整记录。'));
            card.append(item);
          }
          if(direction.excluded) {
            const proof=node('article','rs-future-direction rs-filter-joint');proof.append(node('h5','','全部条件的联合覆盖依据'));
            showFinding(proof,direction.joint_finding,direction.joint_review,`${direction.direction_id}，联合覆盖`);card.append(proof);
          } else if(direction.joint_review)card.append(node('p','rs-muted','联合审核未确认全部条件共同满足：'+direction.joint_review.reason));
          const ownStages=(job.completed_items || []).filter(item=>item.stage?.startsWith(`future_filter:${direction.direction_id}:`));
          const details=node('details','rs-events');details.append(node('summary','','查看本方向完整判定与审核记录'),node('pre','rs-prose',JSON.stringify({final_decision:direction,checkpoint_scope:'this direction only; includes actual retrieval and unreviewable evidence gates',checkpoints:ownStages},null,2)));
          card.append(details);panel.append(card);
        }
        resultArea.append(panel);
      }
      if (output.future_fulltext && output.future_fulltext.status !== 'controlled_evidence_selection') {
        const full = output.future_fulltext, panel = node("section", "rs-result-section");
        panel.append(node("h4", "", "公开论文正文核验"), node("p", "rs-muted", full.notice));
        for (const direction of full.directions || []) {
          const card = node("section", "rs-result-section");
          card.append(node("h5", "", `${direction.direction_id} · ${direction.heading}`),
            node("p", "rs-proposal", "待验证设想：" + direction.proposed_work),
            node("p", "rs-muted", `${direction.full_text_reviewed ? "正文引句审核通过" : "正文证据不足"} · ${direction.reason || '本阶段未形成完整正文判定，保留待核验。'}`));
          const answer = direction.answer || {};
          const sources = new Map((answer.sources || []).map(s => [s.evidence_id, s]));
          renderClaims(card, answer.claims, sources, answer.grounding);
          if (answer.message) card.append(node("p", "rs-muted", "模型保留的范围说明与证据缺口（不作为已核验事实结论）：" + answer.message));
          const details = node("details", "rs-events");
          details.append(node("summary", "", "核对本方向的引用与审核记录"),
            node("pre", "rs-prose", JSON.stringify({direction_id: direction.direction_id,
              section_index: direction.section_index, documents: direction.documents,
              grounding: answer.grounding || null}, null, 2)));
          card.append(details); panel.append(card);
        }
        const records = node("details", "rs-events");
        records.append(node("summary", "", "查看全文下载与解析记录"), node("pre", "rs-prose", JSON.stringify(full.sources || [], null, 2)));
        if (full.source_selection?.length) records.append(node("p", "rs-muted", "选源仅按标题与摘要中的明确主题匹配，不构成已解决或新颖性判定。"), node("pre", "rs-prose", JSON.stringify(full.source_selection, null, 2)));
        panel.append(records); resultArea.append(panel);
      }
      if (isFutureWork) renderFutureVerification(resultArea, output);
      const excludedSections = new Map((isFutureWork ? futureDirections(output).excluded : []).map((direction) => [futureSectionIndex(direction), direction]));
      const sources = new Map((output.sources || []).map((source) => [source.evidence_id, source]));
      const guardrailOverview = renderGuardrailOverview(job, output, sources);
      if (guardrailOverview) resultArea.prepend(guardrailOverview);
      if (Array.isArray(output.claims) && output.claims.length) renderClaims(resultArea, output.claims, sources, output.grounding);
      else if (Array.isArray(output.sections) && output.sections.length) {
        let claimOffset = 0;
        for (const [index, section] of output.sections.entries()) {
          const group = node("section", "rs-result-section"); group.append(node("h4", "", section.heading || "研究内容"));
          if (excludedSections.has(index)) {
            group.classList.add("is-excluded");
            group.append(node("p", "rs-future-excluded-note", output.future_direction_filter ? "本方向已有充分全文覆盖依据并通过联合审核，已移出重点候选。原始设想与记录保留。" : "此方向暂移出重点候选，需全文确认。以下保留原章节供核对，不作为当前推荐方向。"));
          }
          renderClaims(group, section.claims, sources, output.grounding, claimOffset);
          claimOffset += Array.isArray(section.claims) ? section.claims.length : 0;
          if (section.proposed_work) group.append(node("p", "rs-proposal", "待验证研究设想：" + section.proposed_work));
          resultArea.append(group);
        }
      } else if (output.translated_text) {
        const original = node("details", "rs-original"); original.append(node("summary", "", "查看输入原文"), node("p", "rs-prose", output.source_text || ""));
        resultArea.append(original, node("p", "rs-prose", output.translated_text));
      } else resultArea.append(node("p", "rs-prose", output.answer || output.content || output.message || "任务已结束，未返回文本结果。"));
      if (output.message && (output.claims?.length || output.sections?.length)) resultArea.append(node("p", "rs-muted", output.message));
      if (output.references?.length) {
        const references = node("section", "rs-references"); references.append(node("h4", "", "来源清单"));
        const list = node("ul", "");
        for (const reference of output.references) list.append(node("li", "", `${reference.title || reference.filename} · ${reference.filename || "本地文献"}`));
        references.append(list); resultArea.append(references);
      }
      if (output.limitations?.length) {
        const list = node("ul", "rs-limitations"); for (const text of output.limitations) list.append(node("li", "", text)); resultArea.append(list);
      }
      if (Array.isArray(output.agent_public_papers) && output.agent_public_papers.length) {
        const papers = node("details", "rs-events rs-agent-papers");
        papers.append(node("summary", "", `本次检索到的公开论文（${output.agent_public_papers.length} 篇）`),
          node("p", "rs-muted rs-small", "此列表展示公开元数据，不能据此认定已阅读全文；可核验的原文证据见答案引用。"));
        const list = node("ul", "rs-event-list");
        for (const paper of output.agent_public_papers) {
          if (!paper || typeof paper !== "object") continue;
          const id = String(paper.id || ""), sourceId = id.startsWith("arxiv:") ? id : `arxiv:${id}`;
          const url = safeArxivUrl(sourceId, paper.source_url), item = node("li", "");
          if (url?.startsWith("https://arxiv.org/abs/")) {
            const source = link(paper.title || id, url); source.target = "_blank"; source.rel = "noopener noreferrer"; item.append(source);
          } else item.append(node("span", "", `${paper.title || id || "未命名论文"} · 来源链接未通过校验`));
          item.append(node("p", "rs-muted rs-small", `${id || "标识未记录"} · 发布日期：${paper.published || "未记录"}`)); list.append(item);
        }
        papers.append(list); resultArea.append(papers);
      }
      if (Array.isArray(output.agent_graphs) && output.agent_graphs.length) {
        const graphs = node("details", "rs-events rs-agent-graphs"); graphs.append(node("summary", "", `本次引用图谱摘要（${output.agent_graphs.length} 次）`),
          node("p", "rs-muted rs-small", "排序依据本次文献范围内的引用关系，不代表论文质量；每次最多显示前 10 个节点。"));
        const graphSources = new Map();
        for (const source of Array.isArray(output.evidence) ? output.evidence : []) {
          if (typeof source?.evidence_id === "string") graphSources.set(source.evidence_id, source);
        }
        const normalizeTitle = value => typeof value === "string"
          ? value.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}_]+/gu)?.join(" ") || "" : "";
        for (const [index, graph] of output.agent_graphs.entries()) {
          if (!graph || typeof graph !== "object") continue;
          const nodes = Array.isArray(graph.nodes) ? graph.nodes.filter(item => item && typeof item === "object") : [];
          const edges = Array.isArray(graph.edges) ? graph.edges : [], damping = graph.method?.damping;
          graphs.append(node("p", "rs-small", `图谱 ${index + 1} · ${nodes.length} 个节点 · ${edges.length} 条引用${typeof damping === "number" && Number.isFinite(damping) ? ` · PageRank 阻尼系数 ${damping}` : ""}${graph.truncated ? " · 记录已截断" : ""}`));
          const table = node("table", "rs-table"), head = node("thead", ""), row = node("tr", "");
          for (const title of ["排名", "文献", "PageRank"]) { const th = node("th", "", title); th.scope = "col"; row.append(th); }
          head.append(row); table.append(head); const body = node("tbody", "");
          const ranked = [...nodes].sort((a, b) => (Number.isFinite(a.rank) ? a.rank : Infinity) - (Number.isFinite(b.rank) ? b.rank : Infinity)).slice(0, 10);
          for (const item of ranked) {
            const tr = node("tr", ""); tr.append(node("td", "", Number.isInteger(item.rank) ? item.rank : "—"), node("td", "", item.title || item.document_id || "未命名文献"),
              node("td", "", typeof item.pagerank === "number" && Number.isFinite(item.pagerank) ? item.pagerank.toFixed(4) : "—")); body.append(tr);
          }
          table.append(body); const scroll = node("div", "rs-table-scroll"); scroll.append(table); graphs.append(scroll);
          if (!edges.length) continue;

          const graphNodes = new Map(nodes.map(item => [item.id || item.document_id, item]));
          const relations = node("section", "rs-agent-edges"), list = node("ul", "rs-agent-edge-list");
          relations.append(node("h5", "", "引用关系与原文"), node("p", "rs-small rs-muted", "箭头从引用论文指向被引用论文。"));
          if (Number.isInteger(graph.evidence_omitted_due_to_budget) && graph.evidence_omitted_due_to_budget > 0) {
            relations.append(node("p", "rs-small rs-muted", `受证据保存上限影响，${graph.evidence_omitted_due_to_budget} 处原文位置未保存。`));
          }
          for (const edge of edges) {
            if (typeof edge?.source !== "string" || !edge.source || typeof edge.target !== "string" || !edge.target) continue;
            const from = graphNodes.get(edge.source), to = graphNodes.get(edge.target);
            const label = `${from?.title || edge.source} → ${to?.title || edge.target}`;
            const item = node("li", "rs-agent-edge");
            const evidenceIds = new Set(Array.isArray(edge.evidence_ids) ? edge.evidence_ids : []);
            const anchors = [];
            for (const [position, id] of [...evidenceIds].entries()) {
              const source = graphSources.get(id), box = source?.bbox;
              if (!source || typeof from?.document_id !== "string" || !from.document_id || typeof from.run_id !== "string" || !from.run_id ||
                  source.document_id !== from.document_id || source.run_id !== from.run_id ||
                  typeof source.block_id !== "string" || !source.block_id || !Number.isInteger(source.page) || source.page < 1 ||
                  !Array.isArray(box) || box.length !== 4 || !box.every(value => Number.isFinite(value) && value >= 0 && value <= 1) ||
                  box[2] <= box[0] || box[3] <= box[1]) continue;
              anchors.push({source, position: position + 1});
            }
            if (anchors.length) {
              // Prefer the title-bearing block when a bibliography entry spans multiple saved blocks.
              const targetTitle = normalizeTitle(to?.title);
              const primary = (targetTitle && anchors.find(({source}) => ` ${normalizeTitle(source.text)} `.includes(` ${targetTitle} `))) || anchors[0];
              const open = button(); open.classList.add("rs-agent-edge-primary");
              open.append(node("span", "rs-agent-edge-title", label), node("span", "rs-agent-edge-page", `查看参考文献 · PDF 第 ${primary.source.page} 页`));
              open.disabled = typeof options.onEvidence !== "function";
              open.addEventListener("click", () => openEvidence(primary.source, job.id)); item.append(open);
              if (anchors.length > 1) {
                const row = node("div", "rs-agent-edge-anchors");
                for (const anchor of anchors) {
                  if (anchor === primary) continue;
                  const caption = `PDF 第 ${anchor.source.page} 页 · 参考文献位置 ${anchor.position}`;
                  const cite = button(caption); cite.className = "rs-citation rs-agent-edge-anchor";
                  cite.setAttribute("aria-label", `${label}，${caption}`);
                  cite.disabled = open.disabled;
                  cite.addEventListener("click", () => openEvidence(anchor.source, job.id)); row.append(cite);
                }
                item.append(row);
              }
              if (anchors.length < evidenceIds.size) item.append(node("p", "rs-agent-edge-note rs-muted rs-small", "部分已记录的原文位置无法定位。"));
            } else {
              item.append(node("p", "rs-agent-edge-title", label), node("p", "rs-agent-edge-note rs-muted rs-small", "此引用关系没有可定位的已保存原文。"));
            }
            list.append(item);
          }
          if (list.childElementCount) { relations.append(list); graphs.append(relations); }
        }
        resultArea.append(graphs);
      }
      if (Array.isArray(output.agent_trace) && output.agent_trace.length) {
        const toolLabels = {search_evidence: "检索原文证据", build_citation_graph: "构建引用图谱", search_arxiv: "检索 arXiv", check_arxiv_updates: "检查订阅更新", import_paper: "导入公开论文", prepare_parse: "解析论文"};
        const traceStatuses = {ok: "已完成", error: "失败", waiting: "等待中"};
        const trace = node("details", "rs-events rs-agent-trace");
        trace.append(node("summary", "", `工具调用记录（${output.agent_trace.length} 次）`));
        const list = node("ol", "rs-event-list");
        for (const entry of output.agent_trace) {
          if (!entry || typeof entry !== "object") continue;
          const tool = String(entry.tool || "未知工具"), status = String(entry.status || "未记录状态");
          const overBudget = entry.code === "tool_budget_exhausted";
          const resultTooLarge = entry.code === "tool_result_too_large";
          const parts = [Object.hasOwn(toolLabels, tool) ? toolLabels[tool] : tool,
            overBudget ? "超出调用上限，未执行" : resultTooLarge ? "失败：工具返回内容过大"
              : (Object.hasOwn(traceStatuses, status) ? traceStatuses[status] : status)];
          if (typeof entry.code === "string" && entry.code) parts.push(`状态码：${entry.code}`);
          if (Number.isInteger(entry.attempt) && entry.attempt > 0) parts.push(`第 ${entry.attempt} 次尝试`);
          if (!overBudget && typeof entry.elapsed_ms === "number" && Number.isFinite(entry.elapsed_ms) && entry.elapsed_ms >= 0) parts.push(`${entry.elapsed_ms} 毫秒`);
          if (["bm25_dense_rrf", "bilingual_bm25_dense_rrf"].includes(entry.retrieval?.mode)) parts.push("BM25＋BGE＋RRF");
          else if (entry.retrieval?.mode === "bm25_lexical") parts.push("BM25 词法检索");
          if (entry.retrieval?.semantic?.status === "failed_fallback") parts.push("本地向量检索降级");
          if (entry.cached === true) parts.push("公开结果来自缓存");
          if (entry.reused === true) parts.push("复用已保存结果");
          list.append(node("li", "", parts.join(" · ")));
        }
        trace.append(node("p", "rs-muted rs-small", "以下记录来自已保存的工具回执；工具完成不代表研究结论已通过原文核验。"), list); resultArea.append(trace);
      }
      if (output.trace?.length) {
        const trace = node("details", "rs-events"); trace.append(node("summary", "", "查看结果验证步骤"));
        const list = node("ol", "rs-event-list"); for (const event of output.trace) list.append(node("li", "", event.detail || event.step || ""));
        trace.append(list); resultArea.append(trace);
      }
      if (output.architecture?.nodes?.length) {
        const diagram = node("section", "rs-diagram-output");
        const renderButton = button("生成方案结构图"); const preview = node("div", "rs-image-output");
        diagram.append(node("h4", "", "待验证的方案结构"), renderButton, preview); resultArea.append(diagram);
          let imageUrl = null, scriptUrl = null;
        renderButton.addEventListener("click", async () => {
          renderButton.disabled = true;
          try {
            const script = await life.api("/api/diagrams/script", jsonOptions(output.architecture));
            const url = await life.svgBlob("/api/diagrams", jsonOptions(output.architecture));
            if (!life.alive || state.selectedJob?.id !== job.id || !diagram.isConnected) { life.revoke(url); return; }
            if (imageUrl) life.revoke(imageUrl); imageUrl = url;
              if (scriptUrl) life.revoke(scriptUrl); scriptUrl = life.blob(script.script, "text/x-python");
            const image = node("img", "rs-chart-image"); image.src = url; image.alt = "根据任务中的方案节点实际渲染的结构图";
            const downloads = node("div", "rs-actions");
            downloads.append(link("下载SVG结构图", url, `architecture-${job.id}.svg`), link("下载Python复现脚本", scriptUrl, `architecture-${job.id}.py`));
            image.style.width = `${script.layout?.width || 1000}px`;
            const viewport = node("div", "rs-chart-scroll"); viewport.tabIndex = 0;
            viewport.setAttribute("role", "region"); viewport.setAttribute("aria-label", "结构图预览，可横向和纵向滚动"); viewport.append(image);
            preview.replaceChildren(viewport, downloads);
          } catch (error) { life.show(error.message, true); } finally { if (life.alive) renderButton.disabled = false; }
        });
      }
    }
    const modelPhaseLabels = {
      AgentToolTurnV1: "正在选择研究工具",
      AnswerPayload: "正在根据原文生成回答",
      ClaimSupportPayload: "正在逐条审核结论与原文引句",
      CoveragePayload: "正在检查回答覆盖范围",
      ReviewCoveragePayload: "正在检查综述覆盖范围",
      SynthesisPayload: "正在组织研究结果",
      TranslationPayload: "正在翻译选定文本",
    };
    function showTaskPhase(job, updateLabel = true) {
      phase.hidden = !pending(job);
      if (phase.hidden) {
        phaseLabel.textContent = "";
        phaseTime.textContent = "";
        return;
      }
      const seconds = Math.floor((Date.now() - Date.parse(job.created_at)) / 1000);
      const minutes = Math.floor(seconds / 60);
      phaseTime.textContent = Number.isFinite(seconds) && seconds >= 0
        ? `已用 ${minutes ? `${minutes} 分 ` : ""}${seconds % 60} 秒`
        : "";
      // An in-flight detail read can finish after a newer live phase arrives.
      if (!updateLabel) return;
      const latest = job.events?.at(-1) || job.last_event;
      const isModelReceipt = event => event?.stage === "model_call" || event?.stage === "model_response";
      const stage = job.last_stage_event || job.events?.slice().reverse().find(event => !isModelReceipt(event));
      const event = isModelReceipt(latest) && stage?.stage?.startsWith("agent_answer_") ? stage : latest;
      let label = job.status === "queued" ? "正在等待执行" : "正在处理选定资料";
      if (event?.stage === "model_call") {
        const schema = /：([A-Za-z0-9_]+)/.exec(event.message || "")?.[1];
        label = modelPhaseLabels[schema] || "正在等待模型返回";
      } else if (event?.message
          && (event.stage !== "execute" || job.kind === "agent_research")
          && (job.status !== "running" || !["queued", "retry"].includes(event.stage))) {
        label = event.message;
      }
      if (job.cancel_requested) label = "等待当前操作停止";
      if (phaseLabel.textContent !== label) phaseLabel.textContent = label;
    }
    function rememberJob(job) {
      state.jobs = [job, ...state.jobs.filter((item) => item.id !== job.id)].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    }
    function rememberLatestJob(job) {
      const previous = state.jobs.find(item => item.id === job.id);
      if (String(previous?.updated_at || "") <= String(job.updated_at || "")) rememberJob(job);
    }
    function currentTask() {
      const job = state.selectedJob;
      return life.alive && !state.suspended && !state.taskRead && job?.id === state.requestedJobId ? job : null;
    }
    function syncTaskActions() {
      const job = currentTask();
      const locked = !job || state.taskActions.has(job.id);
      cancel.disabled = locked || Boolean(job.cancel_requested);
      retry.disabled = locked || !state.configured;
      recheckDirections.disabled = locked || !state.configured;
      continueTask.hidden = !state.selectedJob?.follow_up?.documents?.length;
      continueTask.disabled = locked;
      followUpSubmit.disabled = locked || job?.id !== followUpParent || !state.configured;
      followUpCancel.disabled = Boolean(followUpParent && state.taskActions.has(followUpParent));
      exportLink.setAttribute("aria-disabled", String(!job));
      exportLink.tabIndex = job ? 0 : -1;
      if (job) exportLink.href = `/api/research/tasks/${encodeURIComponent(job.id)}/export`;
      else exportLink.removeAttribute("href");
    }
    function renderTaskRead() {
      const read = state.taskRead;
      taskReadNotice.hidden = !read;
      if (!read) return;
      layout.classList.add("rs-has-task"); detail.hidden = false;
      const job = state.jobs.find(item => item.id === state.requestedJobId);
      const idLabel = `任务 ${state.requestedJobId.slice(0, 8)}`;
      const target = job ? `「${kindLabels[job.kind] || job.kind}」(${idLabel})` : idLabel;
      taskReadNotice.dataset.state = read.error ? "error" : "loading";
      taskReadMessage.textContent = (read.error ? `读取${target}失败。${read.error}` : `正在读取${target}…`)
        + (state.selectedJob && state.selectedJob.id !== state.requestedJobId ? " 下方仍显示原任务。" : "");
      retryTaskRead.hidden = !read.error;
    }
    function displayJob(job) {
      if (!life.alive || state.suspended) return;
      if (state.selectedJob?.id !== job.id) {
        closeFollowUp(); state.bilingual?.destroy(); state.bilingual = null; state.resultStamp = ""; stopStream(); state.streamRevision = 0;
      }
      state.selectedJob = job;
      showStream(job.stream, job.id);
      if (!pending(job)) stopStream();
      layout.classList.add("rs-has-task"); detail.hidden = false;
      rememberJob(job);
      detailHeading.textContent = kindLabels[job.kind] || "研究任务";
      const sourceTask = job.source_task_id || job.payload?.source_task_id;
      meta.textContent = `${dateLabel(job.created_at)} · 任务 ${job.id.slice(0, 8)}${sourceTask ? ` · 来源任务 ${sourceTask.slice(0, 8)}` : ""}`;
      const counter = job.total > 0 ? ` · 已保存 ${job.progress}/${job.total} ${['discover_qa','future_work','future_filter','agent_research'].includes(job.kind) ? '步' : '段'}` : "";
      const balanceError = /HTTP\s*402/.test(job.error || "") && (job.model_calls || []).some(call => call.http_status === 402 && call.provider_host === "api.deepseek.com");
      const errorText = balanceError ? "DeepSeek账户余额不足（HTTP 402）。请检查或补充账户余额；已保存阶段会保留，恢复后可重试。" : job.error;
      status.textContent = (job.cancel_requested && pending(job) ? "已请求取消，等待当前操作结束" : statusLabels[job.status] || job.status) + counter + (errorText ? `：${errorText}` : "")
        + (job.status === "interrupted" ? "。上一次调用的结果与扣费状态未知，继续重试可能重复消耗模型额度。" : "");
      status.classList.toggle("rs-error-text", ["failed", "interrupted"].includes(job.status));
      const meter=job.usage;
      usage.textContent=meter?.calls ? `模型请求 ${meter.calls} 次 · 服务商已报告 ${meter.total_tokens ?? "未知"} Tokens（输入 ${meter.prompt_tokens ?? "未知"} / 输出 ${meter.completion_tokens ?? "未知"}） · 用量回执 ${meter.usage_reported_calls}/${meter.calls} 次${meter.unknown_outcomes ? ` · ${meter.unknown_outcomes} 次结果未知` : ""} · 金额未估算`
        : "尚无模型用量记录；历史调用不会补算。";
      if (meter?.cost) usage.textContent=usage.textContent.replace("金额未估算",`已报告调用估算 US$${Number(meter.cost.min).toFixed(6)}–${Number(meter.cost.max).toFixed(6)}（${meter.cost.estimated_calls}/${meter.calls} 次；公开价${meter.cost.price_checked_at}，非账单）`);
      showTaskPhase(job, !state.phaseFromStream);
      progress.hidden = !(job.total > 0);
      if (job.total > 0) { progress.max = job.total; progress.value = job.progress; }
      actions.hidden = false; cancel.hidden = !pending(job);
      recheckDirections.hidden=job.status!=='completed' || !job.result?.future_fulltext;
      retry.hidden = !["failed", "cancelled", "interrupted"].includes(job.status);
      retry.textContent = job.status === "interrupted" ? "确认重试（可能重复消耗）" : "继续重试";
      exportLink.download = `research-${job.id}.md`;
      eventList.replaceChildren();
      eventDetails.firstChild.textContent = job.kind === "agent_research" ? "执行与工具记录" : "执行记录";
      if (eventDetails.dataset.jobId !== job.id) { eventDetails.open = false; eventDetails.dataset.jobId = job.id; }
      for (const event of job.events || []) eventList.append(node("li", "", `${dateLabel(event.created_at)} ${event.message || event.stage || ""}`));
      for (const call of job.model_calls || []) eventList.append(node("li", "", `${call.model} · ${call.output_schema} · ${call.state} · ${call.duration_ms ?? "待返回"} ms · ${call.usage?.total_tokens ?? "未知"} Tokens · 请求 ${call.id.slice(0,8)}`));
      if (job.model_calls_deferred && job.usage?.calls) eventList.append(node("li", "", "本页面按摘要加载；全部模型调用回执保存在完整任务导出中。"));
      eventDetails.hidden = !job.events?.length;
      syncTaskActions(); renderTaskRead(); renderResult(job); renderHistory();
    }
    function stopStream() {
      state.streamSource?.close(); state.streamSource = null; state.streamJobId = null;
      state.phaseFromStream = false;
    }
    life.own(stopStream);
    function showStream(preview, jobId) {
      if (currentTask()?.id !== jobId) return;
      if (preview && preview.revision < state.streamRevision) return;
      if (preview) state.streamRevision = preview.revision;
      const visible = pending(state.selectedJob) && preview?.text && ['receiving', 'reviewing'].includes(preview.status);
      streamPanel.hidden = !visible;
      // textContent prevents generated HTML from becoming active page content.
      streamText.textContent = visible ? preview.text : '';
      streamTitle.textContent = preview?.status === 'reviewing' ? '生成已返回 · 正在审核草稿' : '正在生成 · 待审核草稿';
      streamNote.textContent = '文字随模型实时返回；尚未完成事实、原文引用和完整性校验，请以最终结果为准。' + (preview?.truncated ? ' 本区仅预览前 24000 字符，最终结果不受此预览上限影响。' : '');
    }
    function watchStream() {
      const job = currentTask();
      if (!pending(job)) { stopStream(); streamPanel.hidden = true; streamText.textContent = ''; return; }
      if (state.streamJobId === job.id && state.streamSource) return;
      stopStream(); state.streamJobId = job.id;
      const source = new EventSource(`/api/research/tasks/${encodeURIComponent(job.id)}/events`);
      state.streamSource = source;
      const current = () => currentTask()?.id === job.id && state.streamSource === source;
      source.addEventListener('model_stream', event => {
        if (!current()) return;
        try { const item = JSON.parse(event.data); if (item.job_id === job.id) showStream(item.preview, job.id); } catch { /* Polling remains available. */ }
      });
      source.onmessage = event => {
        if (!current()) return;
        try {
          const summary = JSON.parse(event.data);
          if (summary.id !== job.id) return;
          if (pending(summary)) { state.phaseFromStream = true; showTaskPhase(summary); }
          else { stopStream(); void refreshSelectedJob(job.id); }
        } catch { /* Never turn an incomplete event into an answer. */ }
      };
      source.onerror = () => {
        if (!current()) return;
        state.phaseFromStream = false;
        // EventSource reconnects; the endpoint replays its latest bounded
        // snapshot rather than appending duplicate deltas. Polling is fallback.
        streamTitle.textContent = '流式连接恢复中 · 待审核草稿';
      };
    }
    function stopTaskPoll() {
      life.stopTimer(state.pollTimer); state.pollTimer = null;
    }
    function schedulePoll() {
      stopTaskPoll();
      const job = currentTask();
      if (job && state.taskActions.has(job.id)) return;
      watchStream();
      if (pending(job)) state.pollTimer = life.later(() => refreshSelectedJob(job.id), 1500);
    }
    function isCurrentRead(id, generation) {
      return life.alive && !state.suspended && state.requestedJobId === id && generation === state.readGeneration;
    }
    async function refreshSelectedJob(id) {
      if (currentTask()?.id !== id || state.taskActions.has(id)) return;
      const generation = ++state.readGeneration;
      const current = () => isCurrentRead(id, generation);
      stopTaskPoll();
      try {
        const response = await readTask(id, current);
        if (!current()) return;
        displayJob(response.job); schedulePoll();
      } catch (error) {
        if (!current()) return;
        if (error.status === 409) schedulePoll();
        else life.show(`任务状态更新中断：${error.message} 可点击刷新继续查看。`, true);
      }
    }
    async function selectJob(id, reveal = false) {
      if (!life.alive || !id) return;
      if (id !== state.requestedJobId) options.invalidateEvidenceNavigation?.();
      if (reveal) ++state.selectionRevision;
      const generation = ++state.readGeneration;
      const current = () => isCurrentRead(id, generation);
      state.requestedJobId = id;
      state.taskRead = {error: ""};
      if (state.suspended) return;
      stopTaskPoll(); stopStream();
      if (state.selectedJob?.id !== id) { streamPanel.hidden = true; streamText.textContent = ''; }
      renderTaskRead(); syncTaskActions(); renderHistory();
      if (reveal) revealTaskResult();
      try {
        const response = await readTask(id, current);
        if (!current()) return;
        state.taskRead = null;
        displayJob(response.job); schedulePoll();
      } catch (error) {
        if (!current()) return;
        state.taskRead = {error: error.message || "请重新读取任务。"};
        renderTaskRead(); syncTaskActions(); renderHistory();
      }
    }
    function checkedTask(response, id) {
      if (response?.job?.id !== id) throw new Error("服务未返回所请求的任务。");
      return response;
    }
    async function readTask(id, current, retryRevision = true) {
      const path = `/api/research/tasks/${encodeURIComponent(id)}`;
      const response = checkedTask(await life.api(path + "?include_result=false"), id);
      const job = response.job;
      // Older servers may ignore the optional flag and return their legacy body.
      if (!job.items_deferred || !current()) return response;
      if (job.kind !== "translate") return checkedTask(await life.api(path), id);
      const summary = job.translation_summary;
      if (!summary?.paging_supported || summary.index_error) {
        job.translationPagingError = summary?.index_error || "当前服务尚不支持译文分页。";
        return response;
      }
      if (state.selectedJob?.id === id && state.selectedJob.translationPaging?.revision === summary.revision) {
        job.translationPaging = state.selectedJob.translationPaging;
        return response;
      }
      let page;
      try {
        page = await life.api(path + `/translation-blocks?offset=0&limit=100&include_index=true&revision=${summary.revision}`);
      } catch (error) {
        if (error.status === 409 && retryRevision && current()) return readTask(id, current, false);
        throw error;
      }
      job.translationPaging = { index: page.index, revision: summary.revision, initial_page: page,
        load: (offset, limit) => life.api(path + `/translation-blocks?offset=${offset}&limit=${limit}&revision=${summary.revision}`) };
      return response;
    }
    function acceptCreatedJob(job, revision) {
      if (!life.alive) return false;
      if (!job?.id) throw new Error("服务未返回新建任务。");
      if (revision !== state.selectionRevision) {
        rememberJob(job);
        if (!state.suspended) renderHistory();
        return false;
      }
      if (job.id !== state.requestedJobId) options.invalidateEvidenceNavigation?.();
      ++state.selectionRevision; ++state.readGeneration;
      state.requestedJobId = job.id;
      if (state.suspended) {
        rememberJob(job); state.taskRead = {error: ""};
        return false;
      }
      state.taskRead = null;
      displayJob(job); schedulePoll(); revealTaskResult();
      return true;
    }
    async function refresh(preferredJobId = null) {
      if (!life.alive) return;
      if (state.suspended) { state.refreshOnResume = true; return; }
      const generation = ++state.refreshGeneration;
      const revision = state.selectionRevision;
      const readPending = state.taskRead && !state.taskRead.error;
      state.refreshing = true;
      refreshButton.disabled = true;
      try {
        const [capabilities, documents, historyLoaded] = await Promise.all([
          life.api("/api/capabilities"), life.api("/api/documents"), loadHistory(),
        ]);
        if (!life.alive || state.suspended || generation !== state.refreshGeneration) return;
        state.configured = Boolean(capabilities.intelligence?.configured ?? capabilities.llm);
        configuration.textContent = state.configured ? "模型已就绪 · 输出需核对原文" : "尚未配置大模型服务";
        settings.hidden = state.configured;
        modelInfo.textContent = state.configured ? "模型配置已就绪。任务会调用实际服务；输出仍需结合原文核验。" : "尚未配置大模型服务。可以准备任务输入，配置完成后刷新；当前不会生成模拟回答。";
        configuration.classList.toggle("is-ready", state.configured);
        state.documents = documents.documents || [];
        renderDocuments(); renderHistoryDocuments(); syncTaskActions();
        submit.disabled = !state.configured || state.posting;
        if (!historyLoaded || revision !== state.selectionRevision || readPending || (state.taskRead && !state.taskRead.error)) return;
        const selectedId = preferredJobId || state.requestedJobId || state.jobs[0]?.id;
        if (selectedId) { if (!state.taskActions.has(selectedId)) await selectJob(selectedId); }
        else {
          stopStream(); state.streamRevision = 0; streamPanel.hidden = true; streamText.textContent = '';
          closeFollowUp(); state.selectedJob = null; state.bilingual?.destroy(); state.bilingual = null; state.resultStamp = "";
          layout.classList.remove("rs-has-task"); detail.hidden = true;
          actions.hidden = true; eventDetails.hidden = true; progress.hidden = true; phase.hidden = true;
          detailHeading.textContent = "选择或创建一个任务"; meta.textContent = ""; status.textContent = "";
          eventList.replaceChildren();
          resultArea.replaceChildren(node("p", "rs-empty", "当前工作空间暂无研究任务。"));
        }
        if (life.alive && !state.suspended && generation === state.refreshGeneration && revision === state.selectionRevision) life.show("");
      } catch (error) { if (life.alive && !state.suspended && generation === state.refreshGeneration && revision === state.selectionRevision) life.show(error.message, true); }
      finally { if (life.alive && generation === state.refreshGeneration) { state.refreshing = false; refreshButton.disabled = false; } }
    }
    life.on(refreshButton, "click", async () => {
      try { if (typeof options.refreshLibrary === "function") await options.refreshLibrary(); await refresh(); }
      catch (error) { life.show(error.message || "资料刷新失败，请重试。", true); }
    });
    life.on(older, "change", renderDocuments); life.on(single, "change", updatePageLimit);
    life.on(kind, "change", () => { if (kind.value === "translate_text") target.value = "en"; changeKind(); });
    life.on(scope, "change", changeKind);
    life.on(agentPublicQuery, "input", updateAgentImport);
    life.on(agentSubscription, "change", updateAgentImport);
    life.on(agentSubscriptionRefresh, "click", loadAgentSubscriptions);
    life.on(form, "submit", async (event) => {
      event.preventDefault(); if (state.posting || !form.reportValidity()) return;
      if (!state.configured) { life.show("请先配置真实模型服务。", true); return; }
      const payload = { kind: kind.value };
      if(kind.value==='future_work'){payload.refresh_search=liveSearch.checked;payload.research_days=Number(researchDays.value);}
      if (["translate","translate_text"].includes(kind.value) && glossaryInput.value.trim()) {
        const entries=glossaryInput.value.split(/\r?\n/).filter(line=>line.trim());
        if(entries.length>50 || entries.some(line=>line.split("=>").length!==2 || line.split("=>").some(part=>!part.trim()))) {life.show("术语表每行使用“原文术语 => 统一译法”，最多50项。",true);return;}
        payload.glossary=Object.fromEntries(entries.map(line=>line.split("=>").map(part=>part.trim())));
        if(Object.keys(payload.glossary).length!==entries.length){life.show("术语表存在重复词条，请合并后提交。",true);return;}
      }
      if (kind.value === "translate") {
        if (!single.value) { life.show("请先选择有可用文字的文献。", true); return; }
        payload.document_id = single.value; payload.target_language = target.value;
        const doc = state.documents.find((item) => item.id === single.value);
        payload.run_id = doc.available_run.id;
        if (scope.value === "page") payload.page = Number(page.value);
      } else if (kind.value === "translate_text") { payload.text = prompt.value.trim(); payload.target_language = target.value; }
      else if (kind.value === "agent_research") {
        payload.question = prompt.value.trim(); payload.document_ids = [...state.selectedDocuments];
        payload.agent_mode = agentMode.value; payload.agent_public_query = agentPublicQuery.value.trim();
        if (agentSubscription.value) payload.agent_subscription_id = agentSubscription.value;
        payload.agent_import_limit = (payload.agent_public_query || payload.agent_subscription_id) && agentImport.checked ? 1 : 0;
        if (!payload.question) { life.show("请填写需要研究的问题。", true); return; }
        if (!payload.document_ids.length && !payload.agent_public_query && !payload.agent_subscription_id) { life.show("请选择至少一篇文献，或明确填写 arXiv 公开检索词、选择已有订阅。", true); return; }
        if (payload.agent_mode === "compare" && payload.document_ids.length + payload.agent_import_limit < 2) { life.show("比较任务需要至少两篇可用文献：请选择两篇，或选择一篇并明确允许导入一篇公开论文。", true); return; }
      }
      else {
        payload.document_ids = [...state.selectedDocuments];
        if (!payload.document_ids.length || (kind.value === "compare" && payload.document_ids.length < 2)) {
          life.show(kind.value === "compare" ? "比较任务需要至少两篇文献。" : "请至少选择一篇参考文献。", true); return;
        }
        payload[["qa", "compare"].includes(kind.value) ? "question" : "instruction"] = prompt.value.trim();
      }
      state.posting = true; submit.disabled = true; submit.textContent = "正在创建研究任务…";
      const revision = state.selectionRevision;
      try {
        const response = await life.api("/api/research/tasks", jsonOptions(payload));
        if (acceptCreatedJob(response.job, revision)) life.show("任务已创建，可查看进度与已保存结果。");
      }
      catch (error) { life.show(error.message, true); }
      finally {
        state.posting = false;
        if (life.alive) {
          submit.disabled = !state.configured;
          submit.textContent = "创建研究任务";
        }
      }
    });
    for (const [control, action] of [[cancel, "cancel"], [retry, "retry"]]) life.on(control, "click", async () => {
      const job = currentTask();
      if (!job || control.disabled || control.hidden) return;
      const id = job.id, paged = job.kind === "translate";
      const generation = ++state.readGeneration;
      const current = () => isCurrentRead(id, generation);
      const canDisplay = () => {
        if (!life.alive || state.requestedJobId !== id) return false;
        if (current() && !state.taskRead) return true;
        void selectJob(id);
        return false;
      };
      state.taskActions.add(id); syncTaskActions(); stopTaskPoll(); stopStream();
      let applied = false, actionJob = null;
      try {
        let response = await life.api(`/api/research/tasks/${encodeURIComponent(id)}/${action}${paged ? "?include_result=false" : ""}`, { method: "POST" });
        applied = true;
        actionJob = checkedTask(response, id).job;
        if (!canDisplay()) return;
        // Keep the existing reading controller until its new summary/page is
        // ready. Older servers returning full bodies retain compatibility.
        if (paged && response.job.items_deferred) response = await readTask(id, current);
        if (canDisplay()) displayJob(response.job);
      } catch (error) {
        if (applied && canDisplay()) {
          state.taskRead = {error: `${action === "cancel" ? "取消" : "重试"}请求已提交。${error.message}`};
          renderTaskRead(); renderHistory();
        } else if (!applied && current()) life.show(error.message, true);
      } finally {
        state.taskActions.delete(id);
        if (life.alive && state.requestedJobId === id) { syncTaskActions(); schedulePoll(); }
        else if (life.alive && actionJob) {
          rememberLatestJob(actionJob);
          if (!state.suspended) renderHistory();
        }
      }
    });
    life.own(() => state.bilingual?.destroy());
    async function prepareExample(example) {
      if (!life.alive) throw new Error("页面已切换，请重新打开示例。");
      const ids = [...new Set(example.documentIds || [])];
      if (!Object.hasOwn(kindLabels, example.kind) || example.kind === "translate_text") throw new Error("此示例任务类型不可用。");
      const documents = (await life.api("/api/documents")).documents || [];
      if (!life.alive) throw new Error("页面已切换，请重新打开示例。");
      const valid = ids.map(id => documents.find(doc => doc.id === id && !doc.archived_at && doc.is_current_version !== false && doc.available_run));
      if (!ids.length || valid.some(doc => !doc) || (example.kind === "compare" && ids.length < 2)) {
        throw new Error("示例所需文献尚未就绪或已变更，请重新打开演示示例检查导入状态。");
      }
      if (example.kind === "translate" && (ids.length !== 1 || !Number.isInteger(example.page) || example.page < 1 || example.page > valid[0].page_count)) {
        throw new Error("示例翻译页码与当前文献不匹配，请核对论文版本。");
      }
      state.documents = documents; older.checked = false; filter.value = ""; state.selectedDocuments = new Set(ids);
      renderDocuments(); kind.value = example.kind; single.value = ids[0];
      prompt.value = example.question || example.instruction || "";
      scope.value = "page"; page.value = String(example.page || 1); target.value = "zh";
      changeKind(); updatePageLimit();
      life.show(`已准备“${example.title || kindLabels[example.kind]}”。尚未创建任务；点击“创建研究任务”后才会调用模型并消耗服务额度。`);
      revealSection(form); kind.focus({preventScroll: true});
    }
    changeKind();
    const ready = refresh();
    return {
      ready, refresh, prepareExample,
      getReturnLabel() { return ["translate", "translate_text"].includes(state.selectedJob?.kind) ? "返回翻译结果" : "返回任务结果"; },
      suspend() {
        if (!life.alive || state.suspended) return;
        state.refreshOnResume = state.refreshOnResume || state.refreshing || state.historyLoading;
        state.suspended = true;
        stopStream(); stopTaskPoll(); syncTaskActions();
        ++state.refreshGeneration; ++state.readGeneration; ++state.historyGeneration;
        state.refreshing = false;
        refreshButton.disabled = false;
        state.bilingual?.suspend?.();
      },
      resume() {
        if (!life.alive || !state.suspended) return;
        state.suspended = false;
        state.bilingual?.resume?.();
        syncTaskActions(); renderHistory();
        if (state.taskRead && !state.taskRead.error) void selectJob(state.requestedJobId);
        else schedulePoll();
        if (state.refreshOnResume) { state.refreshOnResume = false; void refresh(); }
      },
      destroy: () => life.destroy(),
    };
  }

  // Switch the local preview only. Neither sizing nor recentering posts a
  // camera change, recomputes any series, or changes the downloadable SVG.
  function chartPreview(viewport, image, nativeWidth, preview, isRadar) {
    const tools = node("div", "rs-radar-preview");
    tools.setAttribute("role", "group");
    tools.setAttribute("aria-label", isRadar ? "雷达图预览比例" : "图表预览比例");
    const native = button("原大居中"), fit = button("查看全图");
    tools.append(native, fit);
    function update(fitted) {
      preview.fitted = fitted;
      viewport.classList.toggle("is-fitted", fitted);
      native.setAttribute("aria-pressed", String(!fitted));
      fit.setAttribute("aria-pressed", String(fitted));
      image.style.width = fitted ? `min(100%, ${nativeWidth}px)` : `${nativeWidth}px`;
      viewport.scrollLeft = (viewport.scrollWidth - viewport.clientWidth) / 2;
      viewport.scrollTop = 0;
    }
    native.addEventListener("click", () => update(false));
    fit.addEventListener("click", () => update(true));
    image.addEventListener("load", () => {
      if (viewport.isConnected) update(preview.fitted);
    }, { once: true });
    update(preview.fitted);
    return tools;
  }

  function mountData(container, options = {}) {
    const life = lifecycle(container, options);
    const previewScale = { fitted: true };
    const centerPreview = typeof ResizeObserver === "function" ? new ResizeObserver(items => {
      for (const { target } of items) {
        if (target.clientWidth && !previewScale.fitted) {
          target.scrollLeft = (target.scrollWidth - target.clientWidth) / 2;
        }
      }
    }) : null;
    life.own(() => centerPreview?.disconnect());
    const state = { datasets: [], selected: null, generation: 0, chartUrl: null, diagramUrl: null, diagramSpecUrl: null, diagramScriptUrl: null, units: {}, chartPosting: false };
    const heading = node("header", "rs-heading");
    const text = node("div");
    text.append(node("h2", "", "数据与图表"));
    const refreshButton = button("刷新数据集");
    const importInfo = node("details", "workspace-note");
    importInfo.append(node("summary", "", "CSV 导入要求"),
      node("p", "rs-muted", "CSV文件 · 不超过5 MiB。支持UTF-8或GB18030，首行为字段名；最多10000行、60列。"));
    heading.append(text, importInfo, refreshButton);
    const toolbar = node("div", "rs-card rs-dataset-bar");
    const uploadForm = node("form", "rs-upload-form");
    const file = input("file"); file.accept = ".csv,text/csv"; file.required = true; file.setAttribute("aria-label", "选择CSV文件");
    const picker = field("选择 CSV 文件", file);
    picker.classList.add("rs-file-picker");
    function updateFilename() {
      picker.firstChild.textContent = file.files?.[0]?.name || "选择 CSV 文件";
      picker.title = picker.firstChild.textContent;
    }
    life.on(file, "change", updateFilename);
    const upload = button("导入CSV", true); upload.type = "submit";
    uploadForm.append(picker, upload);
    const dataSelect = select([]);
    const dataField = field("已导入数据集", dataSelect);
    toolbar.append(dataField, uploadForm);
    const previewCard = node("section", "rs-dataset-preview");
    const previewTitle = node("h3", "rs-dataset-name", "数据预览");
    const datasetInfo = node("p", "rs-muted rs-small");
    const columnsInfo = node("div", "rs-column-info"); const preview = node("div", "rs-table-scroll");
    const rawData = node("details", "workspace-note rs-raw-data");
    const rawSummary = node("summary", "", "字段与原始数据");
    rawData.append(rawSummary, previewTitle, datasetInfo, columnsInfo, preview);
    previewCard.append(rawData);
    toolbar.append(previewCard);
    dataField.hidden = true; previewCard.hidden = true;
    life.shell.append(heading, toolbar);
    const chartForm = node("form", "rs-card rs-chart-form"); chartForm.append(node("h3", "rs-card-title", "生成图表"));
    chartForm.hidden = true;
    const chartEmpty = node("p", "rs-chart-empty rs-muted", "导入 CSV 后，这里会显示图表类型、字段和绘图设置。");
    const studio = node("div", "rs-studio");
    studio.hidden = true;
    const overview = node("section", "rs-card rs-chart-overview");
    const coverage = node("div", "rs-column-coverage");
    const coverageTitle = node("p", "rs-muted");
    overview.append(node("h3", "rs-card-title", "图表预览"), coverageTitle, coverage,
      node("p", "rs-muted", "选择数值字段后，点击“生成图表与图注”查看绘图结果。"));
    life.shell.append(chartEmpty, studio);
    const chartKind = select([["line", "折线图"], ["bar", "柱状图"], ["radar3d", "三维分层雷达图"]]), x = select([]), yChoices = node("div", "rs-y-choices");
    const title = input("text", "留空自动生成"); title.maxLength = 150;
    const missing = select([["reject", "停止绘图"], ["drop", "忽略整行"]]);
    const normalize = input("checkbox"), normalLabel = node("label", "rs-check-label"), normalText = node("span", "", "各数值列按Min–Max归一化"); normalLabel.append(normalize, normalText);
    const row = node("div", "rs-form-row"); row.append(field("图表类型", chartKind), field("横轴字段", x)); chartForm.append(row);
    const yGroup = node("fieldset", "rs-fieldset"); yGroup.append(node("legend", "rs-label", "数值字段 · 选择1至6列"), yChoices); chartForm.append(yGroup);
    const unitsArea = node("div", "rs-unit-fields");
    const optionsRow = node("div", "rs-form-row");
    optionsRow.append(field("图表标题", title), field("缺失或无效值", missing));
    chartForm.append(optionsRow, normalLabel);
    const create = button("生成图表与图注", true); create.type = "submit"; create.disabled = true;
    const chartHint = node("p", "rs-muted rs-small", "折线和柱状图需1至500条有效记录，按CSV原行顺序展示。");
    const camera = node("div", "rs-form-row"); camera.hidden = true;
    const yaw = input("number"), elevation = input("number"); yaw.min = "-180"; yaw.max = "180"; yaw.value = "35";
    elevation.min = "15"; elevation.max = "75"; elevation.value = "30";
    camera.append(field("雷达图方位角（度）", yaw), field("雷达图仰角（度）", elevation));
    const radarPresets = node("div", "rs-radar-presets"); radarPresets.hidden = true;
    radarPresets.append(node("span", "rs-radar-presets-label", "快捷视角 · 生成后切换会保存独立可复现图表"));
    const presetList = node("div", "rs-radar-preset-list"); presetList.setAttribute("role", "group"); presetList.setAttribute("aria-label", "三维雷达图预设视角");
    const presetDefs = [
      ["默认立体", 35, 30],
      ["正面俯瞰", 0, 48],
      ["左侧立体", -40, 28],
      ["右侧立体", 55, 26],
      ["高空分层", 35, 65],
    ];
    const normalizeYaw = (value) => {
      if (value === "" || value === null || value === undefined || (typeof value === "string" && !value.trim())) return 35;
      const numeric = Number(value);
      if (!Number.isFinite(numeric)) return 35;
      let wrapped = Math.round((((numeric + 180) % 360 + 360) % 360 - 180) * 100) / 100;
      if (wrapped <= -180) wrapped = 180;
      else if (Object.is(wrapped, -0)) wrapped = 0;
      return wrapped;
    };
    const clampElevation = (value) => {
      if (value === "" || value === null || value === undefined || (typeof value === "string" && !value.trim())) return 30;
      const numeric = Number(value);
      if (!Number.isFinite(numeric)) return 30;
      const clamped = Math.max(15, Math.min(75, Math.round(numeric * 100) / 100));
      return Object.is(clamped, -0) ? 0 : clamped;
    };
    const presetButtons = [];
    function syncRadarPresets() {
      const hasYaw = yaw.value.trim() !== "" && Number.isFinite(Number(yaw.value));
      const hasElevation = elevation.value.trim() !== "" && Number.isFinite(Number(elevation.value));
      const currentYaw = hasYaw ? Number(yaw.value) : NaN;
      const currentElevation = hasElevation ? Number(elevation.value) : NaN;
      for (const item of presetButtons) {
        item.button.setAttribute("aria-pressed", String(currentYaw === item.yaw && currentElevation === item.elevation));
        item.button.disabled = Boolean(state.chartPosting);
      }
      for (const control of chartOutput.querySelectorAll(".rs-radar-step-button")) {
        const bound = control.dataset.boundDisabled === "true";
        control.disabled = Boolean(state.chartPosting) || bound;
      }
    }
    function applyRadarView(nextYaw, nextElevation, regenerate = false) {
      yaw.value = String(normalizeYaw(nextYaw));
      elevation.value = String(clampElevation(nextElevation));
      syncRadarPresets();
      if (regenerate && chartKind.value === "radar3d" && state.selected && !state.chartPosting) generateChart();
    }
    async function rotateRenderedRadar(datasetId, basePayload, nextYaw, nextElevation) {
      if (!state.selected || state.selected.id !== datasetId || state.chartPosting) return;
      const targetYaw = normalizeYaw(nextYaw);
      const targetElevation = clampElevation(nextElevation);
      const ok = await generateChart(false, {
        datasetId,
        payload: { ...basePayload, yaw: targetYaw, elevation: targetElevation },
      });
      if (ok && life.alive && state.selected?.id === datasetId && chartKind.value === "radar3d") {
        yaw.value = String(targetYaw);
        elevation.value = String(targetElevation);
        syncRadarPresets();
      }
    }
    for (const [label, presetYaw, presetElevation] of presetDefs) {
      const control = node("button", "rs-radar-preset-button", label.slice(0, 2));
      control.title = `${label} (${presetYaw}°/${presetElevation}°)`;
      control.setAttribute("aria-label", control.title);
      control.type = "button";
      control.setAttribute("aria-pressed", String(presetYaw === 35 && presetElevation === 30));
      control.addEventListener("click", () => applyRadarView(
        presetYaw,
        presetElevation,
        !chartOutput.hidden && Boolean(chartOutput.querySelector(".rs-radar-quick-controls")),
      ));
      presetButtons.push({ button: control, yaw: presetYaw, elevation: presetElevation });
      presetList.append(control);
    }
    radarPresets.append(presetList);
    life.on(yaw, "input", syncRadarPresets);
    life.on(elevation, "input", syncRadarPresets);
    const rules = node("details", "workspace-note rs-chart-rules");
    const rulesSummary = node("summary", "", "绘图规则 · 1 至 500 条有效记录");
    rules.append(rulesSummary, chartHint, node("p", "rs-muted rs-small",
      "默认遇到缺失或无效值时停止。选择忽略整行后，图表下方会列出被忽略的 CSV 记录号。"));
    chartForm.append(camera, radarPresets, rules, create, unitsArea);
    life.on(chartKind, "change", () => {
      const radar = chartKind.value === "radar3d"; camera.hidden = !radar; radarPresets.hidden = !radar;
      syncRadarPresets();
      rulesSummary.textContent = radar ? "雷达图规则 · 3 至 12 行，值域 0 至 1 或归一化" : "绘图规则 · 1 至 500 条有效记录";
      yGroup.firstChild.textContent = radar ? "数值字段 · 选择2至6列" : "数值字段 · 选择1至6列";
      normalText.textContent = radar ? "每个指标行在所选系列间按Min–Max归一化（常数指标取0.5）" : "各数值列按Min–Max归一化";
      chartHint.textContent = radar ? "三维雷达图：3至12行分别为指标轴，2至6个数值列分别为高度层；横轴字段提供指标名称。未经归一化的数值必须在0至1之间。高度表示系列类别，半径大小不自动代表性能优劣。修改角度后重新生成可保存独立图表。" : "折线和柱状图需1至500条有效记录，按CSV原行顺序展示。";
    });
    const chartOutput = node("section", "rs-card rs-chart-output");
    chartOutput.hidden = true;
    studio.append(chartForm, overview, chartOutput);
    const diagramForm = node("form", "rs-card rs-diagram-form"); diagramForm.append(node("h3", "rs-card-title", "结构图"),
      node("p", "rs-muted rs-small", "输入节点与连接，服务端会实际渲染SVG。此图表示输入的结构，不自动证明模型或实验已经实现。"));
    const nodes = textarea('[{"id":"input","label":"输入"}]', 5), edges = textarea('[{"source":"input","target":"model"}]', 5);
    nodes.required = true; edges.value = "[]";
    const diagramFields = node("div", "rs-form-row"); diagramFields.append(field("节点JSON数组 · 每项含id和label", nodes), field("连接JSON数组 · 每项含source和target", edges));
    const makeDiagram = button("渲染结构图", true); makeDiagram.type = "submit";
    const diagramOutput = node("div", "rs-image-output"); diagramForm.append(diagramFields, makeDiagram, diagramOutput); life.shell.append(diagramForm);

    function selectedY() { return [...yChoices.querySelectorAll('input[type="checkbox"]:checked')].map((item) => item.value); }
    function createProvenanceCard(evidence) {
      if (!evidence || typeof evidence !== "object" || !evidence.document_id || !evidence.page) return null;
      const box = node("div", "rs-table-provenance");
      const titleText = evidence.document_title || evidence.filename || "原论文";
      const methodNote = evidence.table_method === "native_horizontal_rules" ? "横线数值表解析" : "版面表格提取";
      const metaLine = node("div", "rs-table-provenance-meta");
      metaLine.append(
        node("span", "rs-table-provenance-badge", `原表溯源 · ${methodNote}`),
        node("span", "rs-table-provenance-text", `《${titleText}》第 ${evidence.page} 页 · ${evidence.table_id || "表格"}`),
      );
      const jump = button(`核对原论文第 ${evidence.page} 页表格 →`);
      jump.className = "rs-citation";
      jump.disabled = typeof options.onEvidence !== "function";
      jump.addEventListener("click", () => {
        Promise.resolve().then(() => options.onEvidence?.(evidence)).catch(err => life.show(err.message || "无法打开原论文表格位置。", true));
      });
      box.append(metaLine, jump);
      return box;
    }
    function renderUnits() {
      unitsArea.replaceChildren();
      for (const name of selectedY()) {
        const unit = input("text", "例如 ms、%、个"); unit.maxLength = 40; unit.value = state.units[name] || "";
        unit.addEventListener("input", () => { state.units[name] = unit.value; }); unitsArea.append(field(`${name} 的单位（可选）`, unit));
      }
    }
    function renderDataset(data) {
      chartForm.hidden = false; chartEmpty.hidden = true;
      studio.hidden = false; dataField.hidden = false; previewCard.hidden = false;
      if (state.selected?.id !== data.id) {
        centerPreview?.disconnect();
        previewScale.fitted = true;
        rawData.open = false;
        chartOutput.hidden = true;
        previewCard.querySelector(".rs-example-source")?.remove();
        previewCard.querySelector(".rs-table-provenance")?.remove();
        if (state.chartUrl) { life.revoke(state.chartUrl); state.chartUrl = null; }
      }
      state.selected = data; state.units = {}; create.disabled = false;
      previewTitle.textContent = data.filename || "数据预览";
      previewTitle.title = previewTitle.textContent;
      dataSelect.title = dataSelect.selectedOptions[0]?.textContent || "";
      previewCard.querySelector(".rs-table-provenance")?.remove();
      const tableSource = createProvenanceCard(data.source_evidence);
      if (tableSource) previewCard.append(tableSource);
      coverageTitle.textContent = `各字段包含数值的行数 · 共 ${data.row_count} 行`;
      coverage.replaceChildren();
      const previewRows = Array.isArray(data.rows) ? data.rows : [];
      datasetInfo.textContent = `${data.row_count}条记录 · ${data.headers.length}列 · ${data.encoding} · 预览前${previewRows.length}条`;
      columnsInfo.replaceChildren(); x.replaceChildren(); yChoices.replaceChildren(); unitsArea.replaceChildren();
      for (const column of data.columns) {
        // Use the full CSV's numeric counts, never an extrapolation from its preview rows.
        const stat = node("div", "rs-coverage-row");
        const name = node("span", "", column.name);
        name.title = column.name;
        const meter = node("meter");
        meter.max = data.row_count;
        meter.value = column.numeric_count;
        meter.setAttribute("aria-label", `${column.name} 数值行数`);
        stat.append(name, meter, node("span", "", `${column.numeric_count} / ${data.row_count}`));
        coverage.append(stat);
        const information = node("span", "rs-column-chip", `${column.name} · ${column.type === "number" ? "数值" : "文本或混合"} · 缺失${column.missing}`); columnsInfo.append(information);
        const option = node("option", "", column.name); option.value = column.name; x.append(option);
        const label = node("label", "rs-check-label"), check = input("checkbox"); check.value = column.name; check.disabled = column.numeric_count === 0;
        check.addEventListener("change", () => {
          if (selectedY().length > 6) { check.checked = false; life.show("最多选择6个数值字段。", true); }
          renderUnits();
        }); label.append(check, node("span", "", `${column.name}${column.numeric_count === 0 ? "（无数值）" : ""}`)); yChoices.append(label);
      }
      const table = node("table", "rs-table"); const thead = node("thead", ""), headRow = node("tr", "");
      for (const header of data.headers) { const th = node("th", "", header); th.scope = "col"; headRow.append(th); }
      thead.append(headRow); table.append(thead); const body = node("tbody", "");
      for (const row of previewRows) { const tr = node("tr", ""); for (const value of row) tr.append(node("td", value === "" ? "rs-cell-missing" : "", value === "" ? "—" : value)); body.append(tr); }
      table.append(body); preview.replaceChildren(table);
      rawSummary.textContent = `字段与原始数据 · ${data.row_count} 行 × ${data.headers.length} 列`;
    }
    async function chooseDataset(id) {
      const generation = ++state.generation;
      try { const response = await life.api(`/api/datasets/${encodeURIComponent(id)}`); if (life.alive && generation === state.generation) renderDataset(response.dataset); }
      catch (error) { life.show(error.message, true); }
    }
    async function refresh(preferredId) {
      refreshButton.disabled = true;
      try {
        const response = await life.api("/api/datasets"); if (!life.alive) return;
        state.datasets = response.datasets || []; const prior = typeof preferredId === "string" ? preferredId : state.selected?.id;
        dataSelect.replaceChildren();
        for (const data of state.datasets) { const option = node("option", "", `${data.filename} · ${dateLabel(data.created_at)}`); option.value = data.id; dataSelect.append(option); }
        const selected = state.datasets.find((item) => item.id === prior) || state.datasets[0];
        if (selected) { dataSelect.value = selected.id; await chooseDataset(selected.id); }
        else {
          state.selected = null; create.disabled = true; previewTitle.textContent = "数据预览";
          previewCard.querySelector(".rs-example-source")?.remove();
          chartForm.hidden = true; chartEmpty.hidden = false;
          studio.hidden = true; dataField.hidden = true; previewCard.hidden = true;
          dataSelect.title = ""; coverage.replaceChildren();
          preview.replaceChildren(node("p", "rs-empty", "导入CSV后，可在这里检查字段、缺失值和原始记录。"));
          datasetInfo.textContent = ""; columnsInfo.replaceChildren(); x.replaceChildren(); yChoices.replaceChildren(); unitsArea.replaceChildren();
          centerPreview?.disconnect();
          chartOutput.hidden = true; chartOutput.replaceChildren();
          if (state.chartUrl) { life.revoke(state.chartUrl); state.chartUrl = null; }
        }
      } catch (error) { life.show(error.message, true); }
      finally { if (life.alive) refreshButton.disabled = false; }
    }
    life.on(refreshButton, "click", () => refresh()); life.on(dataSelect, "change", () => chooseDataset(dataSelect.value));
    life.on(uploadForm, "submit", async (event) => {
      event.preventDefault(); const selected = file.files?.[0]; if (!selected) return;
      if (selected.size > 5 * 1024 * 1024) { life.show("CSV文件不能超过5 MiB。", true); return; }
      upload.disabled = true;
      try { const body = new FormData(); body.append("file", selected); const response = await life.api("/api/datasets", { method: "POST", body }); if (life.alive) { life.show("CSV已导入，请核对字段与缺失值后绘图。"); file.value = ""; updateFilename(); await refresh(response.dataset.id); } }
      catch (error) { life.show(error.message, true); }
      finally { if (life.alive) upload.disabled = false; }
    });
    async function generateChart(propagate = false, override = null) {
      if (!state.selected || state.chartPosting) return false;
      let datasetId = state.selected.id;
      let payload;
      if (override) {
        datasetId = override.datasetId;
        payload = { ...override.payload, y: [...override.payload.y], units: { ...(override.payload.units || {}) } };
      } else {
        const y = selectedY(); if (y.length < 1 || y.length > 6) { life.show("请选择1至6个数值字段。", true); return false; }
        payload = { kind: chartKind.value, x: x.value, y, missing: missing.value, normalize: normalize.checked, title: title.value.trim(),
          units: Object.fromEntries(y.map((name) => [name, state.units[name] || ""])),
          yaw: Number(yaw.value), elevation: Number(elevation.value) };
      }
      state.chartPosting = true; create.disabled = true; syncRadarPresets();
      try {
        const response = await life.api(`/api/datasets/${encodeURIComponent(datasetId)}/charts`, jsonOptions(payload));
        const chart = response.chart; const imageUrl = await life.svgBlob(`/api/charts/${encodeURIComponent(chart.id)}/svg`);
        if (!life.alive) { life.revoke(imageUrl); return false; }
        if (state.selected?.id !== datasetId) { life.revoke(imageUrl); life.show("数据集已切换，本次结果未替换当前视图。"); return false; }
        if (state.chartUrl) life.revoke(state.chartUrl); state.chartUrl = imageUrl;
        const image = node("img", "rs-chart-image"); image.src = imageUrl; image.alt = chart.spec.title || "CSV数据图表";
        const isRadar = chart.spec.kind === "radar3d";
        const nativeWidth = chart.spec.layout?.width || (isRadar ? 1280 : 1000);
        image.style.width = `${nativeWidth}px`;
        const viewport = node("div", "rs-chart-scroll"); viewport.tabIndex = 0;
        viewport.setAttribute("role", "region"); viewport.setAttribute("aria-label", "图表预览，可横向和纵向滚动");
        viewport.append(image);
        const values = node("details", "rs-plot-values");
        values.append(node("summary", "", `查看全部绘图数据 · ${chart.spec.labels.length} 条有效记录`));
        values.addEventListener("toggle", () => {
          if (!values.open || values.querySelector("table")) return;
          const scroll = node("div", "rs-table-scroll"), table = node("table", "rs-table");
          const head = node("thead", ""), header = node("tr", "");
          const headings = ["CSV记录号（含表头）", chart.spec.x, ...chart.spec.series.flatMap(s => [
            `${s.name} · 原值${s.unit ? `（${s.unit}）` : ""}`, `${s.name} · 绘图值`])];
          headings.forEach(text => { const th = node("th", "", text); th.scope = "col"; header.append(th); });
          head.append(header); table.append(head); const body = node("tbody", "");
          chart.spec.labels.forEach((label, index) => {
            const row = node("tr", ""); row.append(node("td", "", String(chart.spec.source_csv_records?.[index] || index+2)), node("td", "", label));
            chart.spec.series.forEach(s => row.append(node("td", "", String((s.original_values || s.values)[index])), node("td", "", String(s.values[index]))));
            body.append(row);
          });
          table.append(body); scroll.append(table); values.append(scroll);
        });
        const downloads = node("div", "rs-actions");
        for (const [format, label] of [["svg", "下载SVG"], ["py", "下载Python复现脚本"], ["json", "下载数据与转换记录"]]) downloads.append(link(label, `/api/charts/${encodeURIComponent(chart.id)}/${format}`, `chart-${chart.id}.${format}`));
        const dropped = chart.transformations?.dropped_csv_rows || [];
        const outputHeading = node("div", "rs-output-heading");
        outputHeading.append(node("h3", "rs-card-title", chart.spec.title),
          chartPreview(viewport, image, nativeWidth, previewScale, isRadar));
        const outputNodes = [outputHeading, viewport];
        const chartProvenance = createProvenanceCard(chart.source_evidence || state.selected?.source_evidence);
        if (chartProvenance) outputNodes.splice(1, 0, chartProvenance);
        centerPreview?.disconnect();
        centerPreview?.observe(viewport);
        if (isRadar) {
          const camYaw = Number(chart.spec.radar?.camera?.yaw_degrees ?? payload.yaw);
          const camElevation = Number(chart.spec.radar?.camera?.elevation_degrees ?? payload.elevation);
          const formatDeg = (angle) => Number.isFinite(angle) ? String(Math.round(angle * 100) / 100) : "—";
          const frozenPayload = { ...payload, y: [...payload.y], units: { ...(payload.units || {}) } };
          const quickBar = node("div", "rs-radar-quick-controls");
          quickBar.append(node("span", "rs-radar-angle-readout", `当前视角：方位角 ${formatDeg(camYaw)}° · 仰角 ${formatDeg(camElevation)}°`));
          const quickActions = node("div", "rs-radar-quick-actions");
          const stepSpecs = [
            ["← 左转 20°", () => rotateRenderedRadar(datasetId, frozenPayload, camYaw - 20, camElevation), false],
            ["右转 20° →", () => rotateRenderedRadar(datasetId, frozenPayload, camYaw + 20, camElevation), false],
            ["↑ 抬高 10°", () => rotateRenderedRadar(datasetId, frozenPayload, camYaw, camElevation + 10), camElevation >= 75],
            ["↓ 放低 10°", () => rotateRenderedRadar(datasetId, frozenPayload, camYaw, camElevation - 10), camElevation <= 15],
            ["复位默认", () => rotateRenderedRadar(datasetId, frozenPayload, 35, 30), camYaw === 35 && camElevation === 30],
          ];
          for (const [label, handler, boundDisabled] of stepSpecs) {
            const stepBtn = node("button", "rs-radar-step-button", label);
            stepBtn.type = "button";
            stepBtn.dataset.boundDisabled = String(boundDisabled);
            stepBtn.disabled = boundDisabled;
            stepBtn.addEventListener("click", handler);
            quickActions.append(stepBtn);
          }
          quickBar.append(quickActions);
          outputNodes.push(quickBar);
        }
        outputNodes.push(
          node("p", "rs-muted rs-small", isRadar
            ? "层号与图例中的系列对应，高度只表示类别。全图适合查看整体形状，原大视图可滚动核对标签和数据。"
            : "选择原大居中可在图内横向或纵向滚动。完整标签、原值和绘图值可在下方数据表核对。"),
          values,
          node("p", "rs-caption", chart.caption),
          node("p", "rs-muted rs-small", `忽略无效记录：${dropped.length}${dropped.length ? `（含表头的CSV记录号 ${dropped.join("、")}）` : ""}；归一化：${chart.transformations?.minmax_normalized ? "已执行" : "未执行"}。引号内换行仍属于同一条记录。`),
          downloads,
        );
        chartOutput.replaceChildren(...outputNodes);
        chartOutput.hidden = false;
        if (window.matchMedia("(max-width: 879px)").matches && !override) {
          chartOutput.scrollIntoView({block: "start", behavior: "auto"});
        }
        life.show("图表已按实际数据生成，转换记录与脚本可下载。");
        return true;
      } catch (error) { life.show(error.message, true); if (propagate) throw error; return false; }
      finally { state.chartPosting = false; if (life.alive) { create.disabled = !state.selected; syncRadarPresets(); } }
    }
    life.on(chartForm, "submit", (event) => { event.preventDefault(); generateChart(); });
    life.on(diagramForm, "submit", async (event) => {
      event.preventDefault(); makeDiagram.disabled = true;
      try {
        let spec; try { spec = { nodes: JSON.parse(nodes.value), edges: JSON.parse(edges.value || "[]") }; } catch { throw new Error("节点或连接不是有效JSON，请检查逗号、引号和数组格式。"); }
        if (!Array.isArray(spec.nodes) || !Array.isArray(spec.edges)) throw new Error("节点与连接均须为JSON数组。");
        const script = await life.api("/api/diagrams/script", jsonOptions(spec));
        const imageUrl = await life.svgBlob("/api/diagrams", jsonOptions(spec));
        if (!life.alive) { life.revoke(imageUrl); return; }
        if (state.diagramUrl) life.revoke(state.diagramUrl); if (state.diagramSpecUrl) life.revoke(state.diagramSpecUrl);
        if (state.diagramScriptUrl) life.revoke(state.diagramScriptUrl);
        state.diagramScriptUrl = life.blob(script.script, "text/x-python");
        state.diagramUrl = imageUrl; state.diagramSpecUrl = life.blob(JSON.stringify({ ...spec, layout_version: script.layout_version || "diagram-v1" }, null, 2), "application/json");
        const image = node("img", "rs-chart-image"); image.src = imageUrl; image.alt = "根据输入节点和连接实际渲染的结构图";
        const downloads = node("div", "rs-actions"); downloads.append(link("下载SVG图形源文件", imageUrl, "architecture.svg"), link("下载节点与连接JSON", state.diagramSpecUrl, "architecture.json"), link("下载Python复现脚本", state.diagramScriptUrl, "architecture.py"));
        image.style.width = `${script.layout?.width || 1000}px`;
        const viewport = node("div", "rs-chart-scroll"); viewport.tabIndex = 0;
        viewport.setAttribute("role", "region"); viewport.setAttribute("aria-label", "结构图预览，可横向和纵向滚动"); viewport.append(image);
        diagramOutput.replaceChildren(node("p", "rs-muted rs-small", "完整节点文字在图内换行显示，可滚动查看；密集连接可能交叉，请结合节点与连接JSON核对。"), viewport, downloads); life.show("结构图已生成。");
      } catch (error) { life.show(error.message, true); }
      finally { if (life.alive) makeDiagram.disabled = false; }
    });
    async function prepareExample(example) {
      if (!life.alive) throw new Error("页面已切换，请重新打开示例。");
      await refresh(example.datasetId);
      if (!life.alive || state.selected?.id !== example.datasetId) throw new Error("示例数据集未能加载，请重试。");
      const spec = example.chart || {}, headers = state.selected.headers || [];
      if (!["line", "bar", "radar3d"].includes(spec.kind) || !headers.includes(spec.x) || !Array.isArray(spec.y) || !spec.y.length || spec.y.length > 6 || spec.y.some(name => !state.selected.columns.some(col => col.name === name && col.numeric_count > 0))) {
        throw new Error("示例图表字段与导入的数据不一致，请检查示例文件。");
      }
      chartKind.value = spec.kind; chartKind.dispatchEvent(new Event("change")); x.value = spec.x;
      for (const check of yChoices.querySelectorAll('input[type="checkbox"]')) check.checked = spec.y.includes(check.value);
      state.units = {...spec.units}; renderUnits(); title.value = spec.title || "";
      missing.value = ["reject", "drop"].includes(spec.missing) ? spec.missing : "reject"; normalize.checked = Boolean(spec.normalize);
      let source = previewCard.querySelector(".rs-example-source");
      if (!source) { source = node("p", "rs-example-source rs-muted rs-small"); previewCard.append(source); }
      source.replaceChildren(node("span", "", "数据来源："));
      const sourceLink = link(example.sourceLabel || "论文原始表格", example.sourceUrl); sourceLink.target = "_blank"; sourceLink.rel = "noopener noreferrer";
      source.append(sourceLink, node("span", "", "。数值为论文报告结果，本项目用于真实数据绘图演示，未重新训练或复现实验。"));
      life.show("真实示例数据与图表设置已加载。");
      if (example.generate) { await generateChart(true); if (life.alive) chartOutput.scrollIntoView({block: "start", behavior: "auto"}); }
    }
    const ready = (async () => {
      await refresh(options.initialDatasetId || null);
      if (!life.alive || !options.initialDatasetId || state.selected?.id !== options.initialDatasetId) return;
      const spec = options.suggestedChart;
      if (!spec || typeof spec !== "object") return;
      const headers = state.selected.headers || [];
      if (["line", "bar", "radar3d"].includes(spec.kind)) {
        chartKind.value = spec.kind;
        chartKind.dispatchEvent(new Event("change"));
      }
      if (spec.x && headers.includes(spec.x)) x.value = spec.x;
      if (Array.isArray(spec.y) && spec.y.length) {
        for (const check of yChoices.querySelectorAll('input[type="checkbox"]')) {
          check.checked = !check.disabled && spec.y.includes(check.value);
        }
        renderUnits();
      }
      if (typeof spec.title === "string" && spec.title) title.value = spec.title;
      if (["reject", "drop"].includes(spec.missing)) missing.value = spec.missing;
      normalize.checked = Boolean(spec.normalize);
      if (selectedY().length) {
        life.show("已从原论文解析表格导入数据集，正在自动生成首张预览图表。");
        await generateChart(false);
      }
    })();
    return { ready, refresh, prepareExample, getReturnLabel: () => "返回数据与图表", destroy: () => life.destroy() };
  }

  window.ResearchTasks = Object.freeze({ mount: mountTasks });
  window.ResearchData = Object.freeze({ mount: mountData });
})();
