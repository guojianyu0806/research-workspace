"""Workspace-aware research routes; external calls require an explicit action."""
from __future__ import annotations

import asyncio
import json
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, UploadFile
from fastapi.responses import JSONResponse, Response, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from .accounts import Accounts, AuthenticationError
from .intelligence import IntelligenceService
from .jobs import JobStore
from .library import Library
from .research_scope import follow_up_preview
from .visualization import DataStudio, render_chart, render_diagram, export_diagram_script


def library_for(request: Request) -> Library:
    accounts = request.app.state.accounts
    try:
        user = accounts.resolve(request.cookies.get(Accounts.COOKIE))
    except AuthenticationError as exc:
        raise HTTPException(401,str(exc)) from None
    key = user['id'] or 'default'
    cache = request.app.state.libraries
    if key not in cache:
        with request.app.state.libraries_lock:
            if key not in cache:
                library = Library(accounts.directory(user))
                library.network_rate_path = accounts.root / '.arxiv-network.sqlite3'
                cache[key] = library
    return cache[key]


class StrictInput(BaseModel):
    model_config = ConfigDict(extra='forbid')


class Credentials(StrictInput):
    name: str = Field(min_length=2,max_length=40)
    password: str = Field(min_length=1,max_length=200)


class Metadata(StrictInput):
    title: str | None = Field(default=None,max_length=1000)
    authors: list[str] | None = None


class Relation(StrictInput):
    other_id: str
    action: Literal['keep_both','use_document','use_other'] = 'keep_both'


class DedupScan(StrictInput):
    document_id: str | None = Field(default=None,max_length=100)


class DedupDecision(StrictInput):
    pair_id: str = Field(min_length=1,max_length=100)
    decision: Literal['group','keep_separate']
    preferred_id: str | None = Field(default=None,max_length=100)


class ResearchTask(StrictInput):
    kind: Literal['qa','compare','translate','translate_text','review','future_work','future_filter','draft','discover_qa','agent_research']
    source_task_id: str | None = Field(default=None,max_length=100)
    paper_id: str | None = Field(default=None,max_length=150)
    document_ids: list[str] = Field(default_factory=list,max_length=20)
    document_id: str | None = None
    run_id: str | None = None
    question: str = Field(default='',max_length=4000)
    instruction: str = Field(default='',max_length=10000)
    text: str = Field(default='',max_length=60000)
    selected_text: str | None = Field(default=None,max_length=16000)
    page: int | None = Field(default=None,ge=1)
    block_ids: list[str] | None = Field(default=None,max_length=10000)
    target_language: Literal['zh','en'] = 'zh'
    glossary: dict[str,str] | None = Field(default=None,max_length=50)
    full_text_verify: bool = True
    assess_solved: bool = True
    refresh_search: bool = True
    research_days: int = Field(default=90,ge=1,le=3650)
    agent_mode: Literal['qa','compare'] | None = None
    agent_public_query: str | None = Field(default=None,max_length=300)
    agent_import_limit: int | None = Field(default=None,ge=0,le=1,strict=True)
    agent_subscription_id: str | None = Field(default=None,min_length=1,max_length=100)


class SubscriptionInput(StrictInput):
    query: str = Field(min_length=2,max_length=300)
    interval_hours: int = Field(default=24,ge=1,le=720)
    field: Literal['all','title'] = 'all'


class SubscriptionUpdate(StrictInput):
    enabled: bool | None = None
    interval_hours: int | None = Field(default=None,ge=1,le=720)


class FeedbackInput(StrictInput):
    value: int = Field(ge=-1,le=1,strict=True)


class CollaborationInput(StrictInput):
    enabled: bool = Field(strict=True)


class ChartInput(StrictInput):
    kind: Literal['line','bar','radar3d']
    x: str
    y: list[str] = Field(min_length=1,max_length=6)
    missing: Literal['reject','drop'] = 'reject'
    normalize: bool = False
    title: str = Field(default='',max_length=150)
    units: dict[str,str] = Field(default_factory=dict)
    yaw: float = Field(default=35,ge=-180,le=180,allow_inf_nan=False)
    elevation: float = Field(default=30,ge=15,le=75,allow_inf_nan=False)


class LayoutTableImportInput(StrictInput):
    document_id: str = Field(min_length=1,max_length=100)
    page: int = Field(ge=1)
    table_id: str = Field(min_length=1,max_length=80)
    run_id: str | None = Field(default=None,max_length=100)


class DiagramInput(StrictInput):
    nodes: list[dict] = Field(min_length=1,max_length=30)
    edges: list[dict] = Field(default_factory=list,max_length=100)
    layout_version: Literal['diagram-v1','diagram-v2'] = 'diagram-v2'


def task_markdown(job):
    from .discovery import arxiv_identifier

    def plain(value):
        value = ' '.join(str(value).split())
        for character in '\\`*_{}[]<>#!|':
            value = value.replace(character,'\\'+character)
        return value

    def official_source(source):
        source_id = source.get('source_id','')
        identifier = arxiv_identifier(source_id) if isinstance(source_id,str) else None
        url = source.get('url')
        label = plain(str(source_id)+' · '+str(source.get('title') or '官方论文页面'))
        if (identifier and source_id=='arxiv:'+identifier
                and url in ('https://arxiv.org/abs/'+identifier,'http://arxiv.org/abs/'+identifier)):
            return f'[{label}]({url})'
        return plain(source_id)+' · 官方论文链接未通过校验'

    def section_index(direction):
        index = direction.get('section_index')
        if isinstance(index,int) and not isinstance(index,bool) and index>=0:
            return index
        value = str(direction.get('direction_id',''))
        if value.startswith('direction-') and value[10:].isdigit():
            return int(value[10:])-1
        return -1

    saved = {item.get('stage'):item.get('result') for item in job.get('completed_items',[]) if isinstance(item,dict)}
    result = (job['result'] or saved.get('future_filter_result') or saved.get('future_fulltext') or saved.get('future_verification') or saved.get('future_synthesis') or {}) if job['kind'] in {'future_work','future_filter'} else (job['result'] or {'blocks':job.get('completed_items',[])})
    lines = [f'# {job["kind"]}',f'任务编号：{job["id"]}',f'状态：{job["status"]}','']
    glossary=result.get('glossary') or job.get('payload',{}).get('glossary')
    if glossary:
        lines.extend(['## 本任务统一术语']+[f'- {plain(source)} → {plain(target)}' for source,target in glossary.items()]+[''])
    usage=job.get('usage',{})
    if usage.get('calls'):
        lines.extend(['## 模型用量回执',f'实际请求：{usage["calls"]} 次；提供Token回执：{usage["usage_reported_calls"]} 次。',
            f'已报告总Tokens：{usage.get("total_tokens") if usage.get("total_tokens") is not None else "未知"}；金额未估算；不含未报告与历史用量。',''])
        for call in job.get('model_calls',[]):
            lines.append(f'- {plain(call["id"])} · {plain(call["model"])} · {plain(call["output_schema"])} · {plain(call["state"])} · Tokens：{call["usage"].get("total_tokens","未知")} · Prompt SHA-256：{plain(call["prompt_sha256"])}')
        lines.append('')
        if usage.get('cost'):
            cost=usage['cost']
            lines.extend([f'已报告调用的公开价格估算范围：USD {plain(cost["min"])} 至 {plain(cost["max"])}；{cost["estimated_calls"]}/{usage["calls"]} 次可估算，非实际账单。',
                f'价格快照：{plain(cost["price_checked_at"])}；[官方价格]({cost["price_source"]})',''])
    audit = result.get('future_verification')
    all_directions = audit.get('directions',[]) if isinstance(audit,dict) else []
    retained = result.get('retained_directions',[item for item in all_directions if not item.get('excluded')])
    excluded = result.get('excluded_directions',[item for item in all_directions if item.get('excluded')])
    awaiting_fulltext=bool(job['kind']=='future_work' and job.get('payload',{}).get('full_text_verify') and not result.get('future_direction_filter'))
    if awaiting_fulltext:
        retained=[{**item,'excluded':False} for item in all_directions];excluded=[]
        lines.append(f'全文核验或最终筛选尚未完成，全部原始方向继续保留（{len(retained)}项）；摘要初筛仅作为历史记录。')
    excluded_sections = {section_index(item) for item in excluded}
    if job['kind']=='future_work' and not job['result'] and result:
        lines.append('以下展示已保存的阶段结果；任务的完成或中断状态以上方记录为准。')
    if job['kind']=='future_work' and not isinstance(audit,dict):
        lines.append('**公开摘要核验尚未完成；以下研究设想不能据此认定为未解决方向。**')
    if result.get('answer'):
        lines.append(result['answer'])
    if isinstance(audit,dict):
        status_labels = {'completed':'本次有限核验已完成','partial':'部分方向已形成判定','evidence_insufficient':'证据不足'}
        direction_labels = {'potentially_addressed':'摘要可能已覆盖','not_found_in_search':'本次检索未发现明确覆盖','evidence_insufficient':'证据不足'}
        query_labels = {'completed':'检索完成','failed':'检索失败','not_attempted':'未执行','pending':'尚未执行'}
        sources = {source['source_id']:source for source in audit.get('sources',[])}
        status = audit.get('status','unknown')
        lines.extend(['## 公开研究摘要核验',f'核验状态：{status_labels.get(status,"状态未知")}（{plain(status)}）',
                      plain(audit.get('notice') or '仅对本次返回的公开摘要进行有限判定。'),
                      '暂移出的方向仍需全文确认；保留方向也不构成研究空白或新颖性证明。',
                      '### 实际查询与检索记录'])
        if not audit.get('queries'):
            lines.append('本次没有可展示的外部查询记录。')
        if audit.get('date_filter'):
            lines.append('论文提交时间范围：'+plain(audit['date_filter']['from'])+' 至 '+plain(audit['date_filter']['to'])+'；'+('强制实时检索。' if audit.get('live_refresh_requested') else '允许使用明确标记的缓存。'))
        for query in audit.get('queries',[]):
            cache = '使用缓存' if query.get('cached') is True else '非缓存返回' if query.get('cached') is False else '缓存状态未记录'
            lines.extend([f'#### {plain(query.get("query_id") or "查询")} · {query_labels.get(query.get("status"),"状态未知")}',
                          '查询词：'+plain(query.get('query') or '未记录'),
                          '检索记录时间：'+plain(query.get('retrieved_at') or '未取得返回记录')+'；'+cache])
            if query.get('attempted_at'):
                lines.append('本次尝试时间：'+plain(query['attempted_at']))
            if query.get('receipt'):
                lines.extend(['真实检索回执：'+plain(query['receipt']['id']),
                    '检索响应SHA-256：'+plain(query['receipt']['sha256'])])
            lines.append('字段：'+plain(query.get('field') or '未记录')+'；排序：'+plain(query.get('sort_by') or '未记录')
                         +'；返回上限：'+plain(query.get('limit','未记录')))
            if query.get('strategy')=='topic_only':
                lines.append('本条只使用文献题名中的主题词，尚未覆盖方向的全部表达。')
            if query.get('reason') or query.get('error'):
                lines.append(plain(query.get('reason') or '本次查询失败，未形成可靠证据。'))
            for source_id in query.get('source_ids',[]):
                source = sources.get(source_id)
                lines.append('- '+(official_source(source) if source else plain(source_id)+' · 来源记录缺失'))
        if result.get('future_fulltext') or awaiting_fulltext:
            lines.append('以下为摘要初筛历史；当前保留与筛选结果以全文条件覆盖审核为准。' if result.get('future_direction_filter') else '以下保留摘要初筛历史；正文阶段保留全部原始设想，未自动排除方向。')
        preliminary_retained=[d for d in all_directions if not d.get('excluded')] if result.get('future_fulltext') or awaiting_fulltext else retained
        preliminary_excluded=[d for d in all_directions if d.get('excluded')] if result.get('future_fulltext') or awaiting_fulltext else excluded
        for title,directions in [('保留为待验证方向',preliminary_retained),('暂移出重点候选（需全文确认）',preliminary_excluded)]:
            if result.get('future_fulltext') or awaiting_fulltext:title='摘要历史：曾提示可能覆盖（非当前排除结果）' if title.startswith('暂移出') else '摘要历史：未确认覆盖'
            lines.append(f'### {title} · {len(directions)}')
            if not directions:
                lines.append('本次没有列入此组的方向；这不构成已解决或研究空白的证明。')
            for direction in directions:
                lines.extend(['#### '+plain(direction.get('heading') or direction.get('direction_id') or '研究方向'),
                              '方向编号：'+plain(direction.get('direction_id',''))+'；判定：'
                              +direction_labels.get(direction.get('status'),'状态未知'),
                              '说明：'+plain(direction.get('reason') or '未返回判定说明。')])
                if direction.get('proposed_work'):
                    lines.append('原始设想：'+plain(direction['proposed_work']))
                if direction in preliminary_excluded:
                    lines.append('**暂移出重点候选，需阅读全文确认；不等于已解决。**')
                if not direction.get('citations'):
                    lines.append('本方向没有可展示的公开摘要引句。')
                for citation in direction.get('citations',[]):
                    source = sources.get(citation.get('source_id'))
                    lines.append('摘要来源：'+(official_source(source) if source else
                                 plain(citation.get('source_id') or '未知来源')+' · 不在本次核验来源清单中'))
                    if source:
                        lines.append('发表时间：'+plain(source.get('published') or '未记录')
                                     +'；来源记录时间：'+plain(source.get('retrieved_at') or '未记录'))
                    lines.append('> '+plain(citation.get('quote') or '未返回引句'))
        for error in audit.get('errors',[]):
            lines.append('核验提示：'+plain(error.get('code') or '未知状态')+'；'+plain(error.get('message') or '本次核验存在未完成步骤。'))
        lines.append('## 原始分节内容（保留供核对）')
    if isinstance(result.get('future_direction_filter'),dict):
        filtering=result['future_direction_filter']
        lines.extend(['## 全文条件覆盖与筛选',plain(filtering['notice'])])
        def add_filter_finding(finding,review):
            if not finding:return
            lines.extend(['结论编号：'+plain(finding['identity']['claim_id']),plain(finding['claim']['text'])])
            for cite in finding['identity']['citations']:
                lines.extend(['文献 '+plain(cite['document_id'])+'；解析 '+plain(cite['run_id'])+'；第 '+str(cite['page'])+' 页；文本块 '+plain(cite['block_id']),'> '+plain(cite['quote'])])
            if review:lines.append('本条审核：'+plain(review['verdict'])+'；'+plain(review['reason']))
        for direction in filtering['directions']:
            lines.extend(['### '+plain(direction['direction_id'])+' · '+plain(direction.get('heading','')),
                '判定：'+plain(direction['status'])+'；'+('移出重点候选' if direction['excluded'] else '保留原方向'),
                '原始设想：'+plain(direction['proposed_work']),'判定编号：'+plain(direction['decision_id']),plain(direction['reason'])])
            for condition in direction['conditions']:
                lines.extend(['#### '+plain(condition['condition_id'])+' · '+plain(condition['source_text']),
                    '条件状态：'+plain(condition['status'])])
                add_filter_finding(condition.get('finding'),condition.get('review'))
                if not condition.get('finding'):lines.append(plain(condition['reason']))
                if not condition.get('review'):lines.append('未形成可审核引句，未执行支持度审核；按保守规则保留。实际检索与补证记录见本方向逐步记录。')
            if direction['excluded']:
                lines.append('#### 全部条件的联合覆盖依据')
                add_filter_finding(direction.get('joint_finding'),direction.get('joint_review'))
            elif direction.get('joint_review'):
                lines.append('联合审核未确认全部条件共同满足：'+plain(direction['joint_review']['reason']))
            stages=[item for item in job.get('completed_items',[]) if str(item.get('stage','')).startswith('future_filter:'+direction['direction_id']+':')]
            lines.extend(['#### 本方向实际检索与逐步审核记录','```json\n'+json.dumps(stages,ensure_ascii=False,indent=2)+'\n```'])
    if isinstance(result.get('future_fulltext'),dict):
        full = result['future_fulltext']
        lines.extend(['## 公开论文正文核验',plain(full.get('notice',''))])
        for direction in full.get('directions',[]):
            lines.extend(['### '+plain(direction['direction_id'])+' · '+plain(direction.get('heading','')),
                          plain(direction.get('status',''))+'；'+plain(direction.get('reason',''))])
            answer=direction.get('answer',{})
            sources={s['evidence_id']:s for s in answer.get('sources',[])}
            for index,claim in enumerate(answer.get('claims',[])):
                catalog=answer.get('grounding',{}).get('claim_catalog',[])
                identity=next((c for c in catalog if c.get('claim_index')==index),{})
                lines.extend(['#### 结论 '+str(index+1)+' · '+plain(identity.get('claim_id','')),plain(claim.get('text',''))])
                for cite in claim.get('citations',[]):
                    source=sources.get(cite.get('evidence_id'),{})
                    lines.extend(['原文：文献 '+plain(source.get('document_id',''))+'；解析 '+plain(source.get('run_id',''))
                        +'；第 '+plain(source.get('page',''))+' 页；文本块 '+plain(source.get('block_id','')),
                        '> '+plain(cite.get('quote',''))])
                own=[r for r in answer.get('grounding',{}).get('claim_reviews',[]) if r.get('claim_id')==identity.get('claim_id') and r.get('claim_index')==index]
                lines.extend('审核：'+plain(r.get('verdict',''))+'；'+plain(r.get('reason','')) for r in own)
            if answer.get('message'):lines.append('模型保留的范围说明与证据缺口（不作为已核验事实结论）：'+plain(answer['message']))
    for index,section in enumerate(result.get('sections',[])):
        lines.append('## '+section.get('heading',''))
        if index in excluded_sections:
            lines.append('**本方向已有充分全文覆盖依据并通过联合审核，已移出重点候选；原始设想与记录保留。**' if result.get('future_direction_filter') else '**此方向暂移出重点候选，需全文确认。以下保留原章节供核对，不作为当前推荐方向。**')
        for claim in section.get('claims',[]):
            lines.append(claim.get('text','')+' '+ ' '.join('['+c['evidence_id']+']' for c in claim.get('citations',[])))
        if section.get('proposed_work'):
            lines.append('待验证的研究方案：'+section['proposed_work'])
    for block in result.get('blocks',[]):
        lines.extend([f'## 第{block.get("page", "—")}页 · {block.get("block_id", "")}',
                      str(block.get('source_text',block.get('text',''))), str(block.get('translated_text','')),''])
    if result.get('translated_text'):
        lines.append(result['translated_text'])
    if result.get('limitations'):
        lines.append('## 使用范围与限制\n\n'+'\n'.join('- '+str(value) for value in result['limitations']))
    lines.append('\n## 来源与任务记录\n')
    lines.append('```json\n'+json.dumps(result,ensure_ascii=False,indent=2)+'\n```')
    return '\n\n'.join(lines)


def build_router():
    router = APIRouter(prefix='/api')

    @router.get('/account')
    def account(request: Request):
        try:
            return {'user':request.app.state.accounts.resolve(request.cookies.get(Accounts.COOKIE))}
        except AuthenticationError as exc:
            raise HTTPException(401,str(exc)) from None

    def credentials_response(request,credentials,register=False):
        store = request.app.state.accounts
        try:
            token,user = (store.register if register else store.login)(credentials.name,credentials.password)
        except AuthenticationError as exc:
            raise HTTPException(401,str(exc)) from None
        response = JSONResponse({'user':user})
        response.set_cookie(Accounts.COOKIE,token,httponly=True,samesite='strict',secure=request.url.scheme=='https',max_age=7*86400)
        return response

    @router.post('/account/register')
    def register(credentials:Credentials,request:Request):
        return credentials_response(request,credentials,True)

    @router.post('/account/login')
    def login(credentials:Credentials,request:Request):
        return credentials_response(request,credentials)

    @router.post('/account/logout')
    def logout(request:Request):
        request.app.state.accounts.logout(request.cookies.get(Accounts.COOKIE))
        response = JSONResponse({'status':'logged_out'})
        response.delete_cookie(Accounts.COOKIE)
        return response

    @router.patch('/documents/{document_id}')
    def metadata(document_id:str,body:Metadata,library:Library=Depends(library_for)):
        return {'document':library.update_metadata(document_id,**body.model_dump(exclude_none=True))}

    @router.post('/documents/{document_id}/archive')
    def archive(document_id:str,library:Library=Depends(library_for)):
        return {'document':library.archive_document(document_id)}

    @router.post('/documents/{document_id}/restore')
    def restore(document_id:str,library:Library=Depends(library_for)):
        return {'document':library.restore_document(document_id)}

    @router.get('/dedup/scans')
    def dedup_history(library:Library=Depends(library_for)):
        from .dedup import DedupService
        return {'scans':DedupService(library).history()}

    @router.post('/dedup/scans',status_code=201)
    def dedup_scan(body:DedupScan,library:Library=Depends(library_for)):
        from .dedup import DedupService,DedupConflict
        try:return DedupService(library).scan(body.document_id)
        except DedupConflict as exc:raise HTTPException(409,str(exc)) from None

    @router.get('/dedup/scans/{scan_id}')
    def dedup_report(scan_id:str,library:Library=Depends(library_for)):
        from .dedup import DedupService
        return DedupService(library).get(scan_id)

    @router.post('/dedup/scans/{scan_id}/decisions')
    def dedup_decide(scan_id:str,body:DedupDecision,library:Library=Depends(library_for)):
        from .dedup import DedupService,DedupConflict
        try:return DedupService(library).decide(scan_id,body.pair_id,body.decision,body.preferred_id)
        except DedupConflict as exc:raise HTTPException(409,str(exc)) from None

    @router.post('/dedup/actions/{action_id}/undo')
    def dedup_undo(action_id:str,library:Library=Depends(library_for)):
        from .dedup import DedupService,DedupConflict
        try:return DedupService(library).undo(action_id)
        except DedupConflict as exc:raise HTTPException(409,str(exc)) from None

    @router.get('/documents/{document_id}/versions')
    def versions(document_id:str,library:Library=Depends(library_for)):
        return {'family':library.get_version_family(document_id),'candidates':library.find_version_candidates(document_id)}

    @router.post('/documents/{document_id}/versions')
    def confirm_version(document_id:str,body:Relation,library:Library=Depends(library_for)):
        return {'relation':library.confirm_version_relation(document_id,body.other_id,action=body.action)}

    @router.get('/documents/{document_id}/diff')
    def diff(document_id:str,other_id:str,run_id:str|None=Query(default=None,max_length=100),
             other_run_id:str|None=Query(default=None,max_length=100),library:Library=Depends(library_for)):
        return library.compare_versions(document_id,other_id,run_id=run_id,other_run_id=other_run_id)

    @router.get('/documents/{document_id}/structure')
    def structure(document_id:str,run_id:str|None=None,library:Library=Depends(library_for)):
        return library.get_structure(document_id,run_id=run_id)

    @router.post('/jobs/{run_id}/cancel')
    def cancel_parse(run_id:str,library:Library=Depends(library_for)):
        return {'run':library.cancel_run(run_id)}

    @router.post('/documents/{document_id}/pages/{page}/retry')
    def retry_page(document_id:str,page:int,run_id:str|None=None,library:Library=Depends(library_for)):
        return {'run':library.retry_page(document_id,page,run_id=run_id)}

    def create_task_locked(body:ResearchTask,library:Library):
        store = None
        follow_up = None
        if body.kind == 'agent_research' and body.source_task_id is not None:
            if body.model_fields_set - {'kind', 'source_task_id', 'question'}:
                raise HTTPException(400, '继续研究的文献、版本和模式由来源任务确定。')
            if not body.question.strip():
                raise HTTPException(400, '请填写研究问题。')
            store = JobStore(library)
            follow_up = follow_up_preview(store, store.saved_result(body.source_task_id))
            if follow_up is None:
                raise HTTPException(409, '来源任务尚未完成，或其原始文献与解析版本无法完整复用。')
        service = IntelligenceService(library)
        if not service.capabilities()['configured']:
            raise HTTPException(503,'尚未配置大模型服务。请先完成本机模型配置；此处不会生成模拟结果。')
        payload = body.model_dump(exclude_none=True)
        if body.glossary is not None:
            from .intelligence import validate_glossary
            if body.kind not in {'translate','translate_text'}:raise HTTPException(400,'术语表仅适用于翻译任务。')
            payload['glossary']=validate_glossary(body.glossary)
        if follow_up is not None:
            document_ids = [item['document_id'] for item in follow_up['documents']]
            payload.update(document_ids=document_ids, agent_mode=follow_up['mode'], refresh_search=False,
                           agent_scope={**follow_up, 'document_ids': document_ids, 'allow_arxiv': False,
                                        'public_query': '', 'subscription_id': None, 'import_limit': 0,
                                        'refresh_search': False, 'research_days': body.research_days})
        elif body.kind=='agent_research':
            from .agent_workflow import prepare_scope
            payload['agent_scope'] = prepare_scope(library, payload)
        elif body.kind=='future_filter':
            if not body.source_task_id:raise HTTPException(400,'请选择已完成正文核验的来源任务。')
            source=JobStore(library).get(body.source_task_id)
            if source['status']!='completed' or not (source.get('result') or {}).get('future_fulltext'):
                raise HTTPException(400,'来源任务需先完成正文核验。')
        elif body.kind=='discover_qa':
            from .discovery import DiscoveryService
            if not body.paper_id or not body.question.strip():raise HTTPException(400,'请选择公开论文并填写研究问题。')
            paper=DiscoveryService(library).get_paper(body.paper_id)
            if not paper.get('pdf_url'):raise HTTPException(400,'该论文暂时没有可核验的公开PDF。')
        elif body.kind=='translate':
            if not body.document_id:
                raise HTTPException(400,'请选择待翻译文献。')
            doc = library.get_document(body.document_id)
            run = doc['available_run']
            if not run:
                raise HTTPException(400,'该文献没有可用文字，需先完成解析或OCR。')
            payload['run_id'] = body.run_id or run['id']
            # Validate the exact selection before enqueuing a potentially long operation.
            selection = service.list_translation_blocks(body.document_id,run_id=payload['run_id'],page=body.page,block_ids=body.block_ids)
            if not selection['blocks']:
                raise HTTPException(400,'选定范围没有可翻译文本。')
            if body.selected_text is not None:
                if len(selection['blocks'])!=1 or not body.selected_text.strip() or body.selected_text not in selection['blocks'][0]['text']:
                    raise HTTPException(400,'所选文字必须是同一原文块中的连续片段。')
        elif body.kind=='translate_text':
            if not body.text.strip():
                raise HTTPException(400,'请输入需要翻译的文本。')
        else:
            if not body.document_ids:
                raise HTTPException(400,'请至少选择一篇文献。')
            for document_id in body.document_ids:
                library.get_document(document_id)
            if body.kind in {'qa','compare'} and not body.question.strip():
                raise HTTPException(400,'请输入问题。')
            if body.kind=='compare' and len(set(body.document_ids))<2:
                raise HTTPException(400,'比较需要至少两篇文献。')
        return {'job':(store or JobStore(library)).create(body.kind,payload)}

    @router.post('/research/tasks',status_code=202)
    def create_task(body:ResearchTask,request:Request,library:Library=Depends(library_for)):
        with request.app.state.model_settings_lock:
            return create_task_locked(body,library)

    @router.get('/research/tasks')
    def tasks(document_id:str|None=Query(default=None,min_length=1,max_length=100),
              status:Literal['queued','running','completed','failed','cancelled','interrupted']|None=None,
              library:Library=Depends(library_for)):
        store = JobStore(library)
        return {'jobs':store.list(document_id=document_id,status=status),
                'documents':store.history_documents()}

    @router.get('/research/tasks/{job_id}')
    def task(job_id:str,include_result:bool=True,library:Library=Depends(library_for)):
        store = JobStore(library)
        job = store.get(job_id,include_items=None,include_result=include_result)
        if include_result:
            job['follow_up'] = follow_up_preview(store, job)
        return {'job': job}

    @router.get('/research/tasks/{job_id}/translation-blocks')
    def translation_blocks(job_id:str,offset:int=Query(0,ge=0),limit:int=Query(100,ge=1,le=200),
                           revision:int|None=Query(None,ge=1),block_id:str|None=None,include_index:bool=False,
                           library:Library=Depends(library_for)):
        from .translation_pages import TranslationRevisionChanged
        try:return JobStore(library).translation_page(job_id,offset=offset,limit=limit,revision=revision,
                                                      block_id=block_id,include_index=include_index)
        except TranslationRevisionChanged as error:raise HTTPException(409,str(error)) from None

    @router.post('/research/tasks/{job_id}/cancel')
    def cancel(job_id:str,include_result:bool=True,library:Library=Depends(library_for)):
        return {'job':JobStore(library).cancel(job_id,include_result=include_result)}

    @router.post('/research/tasks/{job_id}/retry')
    def retry(job_id:str,request:Request,include_result:bool=True,library:Library=Depends(library_for)):
        with request.app.state.model_settings_lock:
            return {'job':JobStore(library).retry(job_id,include_result=include_result)}

    @router.get('/research/tasks/{job_id}/events')
    async def events(job_id:str,request:Request,library:Library=Depends(library_for)):
        store = JobStore(library)
        await run_in_threadpool(store.summary,job_id,include_history=False)
        async def stream():
            previous = None
            revision = None
            heartbeat = 0
            while not await request.is_disconnected():
                job = await run_in_threadpool(store.summary,job_id,include_stage_event=True,include_history=False)
                preview = await run_in_threadpool(store.live_stream,job_id)
                stamp = preview.get('revision') if preview else None
                if stamp != revision:
                    yield 'event: model_stream\ndata: '+json.dumps({'job_id':job_id,'preview':preview},ensure_ascii=False)+'\n\n'
                    revision = stamp
                status_stamp = (job['updated_at'],job['status'],job['cancel_requested'],
                                job['last_event'],job.get('last_stage_event'))
                if status_stamp != previous:
                    yield 'data: '+json.dumps(job,ensure_ascii=False)+'\n\n'
                    previous = status_stamp
                if job['status'] not in {'queued','running'}:
                    break
                heartbeat += 1
                if heartbeat % 150 == 0:
                    yield ': keepalive\n\n'
                await asyncio.sleep(.1)
        return StreamingResponse(stream(),media_type='text/event-stream',headers={
            'X-Accel-Buffering':'no','Cache-Control':'no-cache, no-transform'})

    @router.get('/research/tasks/{job_id}/export')
    def export_task(job_id:str,library:Library=Depends(library_for)):
        job = JobStore(library).get(job_id)
        return Response(task_markdown(job),media_type='text/markdown',headers={'Content-Disposition':f'attachment; filename="research-{job_id}.md"'})

    @router.get('/discover/search')
    def discovery_search(q:str=Query(min_length=2,max_length=300),field:Literal['all','title']='all',library:Library=Depends(library_for)):
        from .discovery import DiscoveryService
        return DiscoveryService(library).search(q,field=field)

    @router.post('/discover/import/{paper_id:path}')
    def discovery_import(paper_id:str,library:Library=Depends(library_for)):
        from .discovery import DiscoveryService
        return DiscoveryService(library).import_paper(paper_id)

    @router.get('/subscriptions')
    def subscriptions(library:Library=Depends(library_for)):
        from .discovery import DiscoveryService
        return {'subscriptions':DiscoveryService(library).list_subscriptions()}

    @router.post('/discover/code/{paper_id:path}')
    def verify_paper_code(paper_id:str,library:Library=Depends(library_for)):
        from .discovery import DiscoveryService
        return {'paper':DiscoveryService(library).verify_code(paper_id)}

    @router.post('/subscriptions')
    def subscribe(body:SubscriptionInput,library:Library=Depends(library_for)):
        from .discovery import DiscoveryService
        return {'subscription':DiscoveryService(library).create_subscription(**body.model_dump())}

    @router.patch('/subscriptions/{subscription_id}')
    def subscription_update(subscription_id:str,body:SubscriptionUpdate,library:Library=Depends(library_for)):
        from .discovery import DiscoveryService
        return {'subscription':DiscoveryService(library).update_subscription(subscription_id,**body.model_dump(exclude_none=True))}

    @router.post('/subscriptions/{subscription_id}/check')
    def check_subscription(subscription_id:str,library:Library=Depends(library_for)):
        from .discovery import DiscoveryService
        return DiscoveryService(library).check_subscription(subscription_id)

    @router.get('/recommendations')
    def recommendations(request:Request,q:str=Query(default='',max_length=300),library:Library=Depends(library_for)):
        from .discovery import DiscoveryService
        discovery=DiscoveryService(library)
        from .collaboration import CollaborativeRecommendations
        import sqlite3
        user=request.app.state.accounts.resolve(request.cookies.get(Accounts.COOKIE))
        cohort=CollaborativeRecommendations(request.app.state.accounts,user,library)
        # Rerank the full bounded local pool before applying the display limit.
        def optional_rerank(result,source):
            try:return cohort.rerank(result,source)
            except sqlite3.Error:
                result['collaboration']={'can_join':bool(user['id']),'enabled':None,'shared_feedback_count':None,
                    'status':'unavailable','network_used':False,
                    'policy':'协同服务暂不可用，当前保留本账号个人推荐；未披露其他账号资料。'}
                return result
        return discovery.recommendations(keywords=q,rerank=optional_rerank)

    @router.put('/recommendations/collaboration')
    def collaboration(request:Request,body:CollaborationInput,library:Library=Depends(library_for)):
        from .discovery import DiscoveryService
        from .collaboration import CollaborativeRecommendations
        user=request.app.state.accounts.resolve(request.cookies.get(Accounts.COOKIE))
        if not user['id']:raise HTTPException(403,'请登录独立账号后再加入协同推荐。')
        return {'collaboration':CollaborativeRecommendations(request.app.state.accounts,user,library).set_enabled(body.enabled,DiscoveryService(library))}

    @router.post('/discover/feedback/{paper_id:path}')
    def feedback(paper_id:str,body:FeedbackInput,request:Request,library:Library=Depends(library_for)):
        from .discovery import DiscoveryService
        from .collaboration import CollaborativeRecommendations
        import sqlite3
        discovery=DiscoveryService(library)
        result=discovery.feedback(paper_id,body.value)
        user=request.app.state.accounts.resolve(request.cookies.get(Accounts.COOKIE))
        try:
            result['collaboration']=CollaborativeRecommendations(request.app.state.accounts,user,library).sync(discovery)
            result['collaboration_sync']='completed'
        except sqlite3.Error:
            # The private vote is already saved. Do not report that it failed,
            # or erase it when an optional shared projection is temporarily busy.
            result['collaboration_sync']='pending'
        return result

    @router.get('/graph')
    def graph(document_id:list[str]=Query(default=[]),library:Library=Depends(library_for),
              layout:Literal['2d','3d']='2d'):
        from .graph import GraphService, citation_scene
        result = GraphService(library).build(document_id or None)
        if layout == '3d':
            result['scene'] = citation_scene(result['nodes'], result['edges'])
        return result

    @router.get('/datasets')
    def datasets(library:Library=Depends(library_for)):
        return {'datasets':DataStudio(library).list_datasets()}

    @router.post('/datasets',status_code=201)
    async def upload_csv(file:UploadFile,library:Library=Depends(library_for)):
        try:
            content = await file.read(5*1024*1024+1)
            return {'dataset':DataStudio(library).import_csv(content,file.filename or 'data.csv')}
        finally:
            await file.close()

    @router.post('/datasets/from-layout-table',status_code=201)
    def import_layout_table(body:LayoutTableImportInput,library:Library=Depends(library_for)):
        return DataStudio(library).import_layout_table(body.document_id,body.page,body.table_id,run_id=body.run_id)

    @router.get('/datasets/{dataset_id}')
    def dataset(dataset_id:str,library:Library=Depends(library_for)):
        return {'dataset':DataStudio(library).get_dataset(dataset_id)}

    @router.post('/datasets/{dataset_id}/charts')
    def create_chart(dataset_id:str,body:ChartInput,library:Library=Depends(library_for)):
        return {'chart':DataStudio(library).create_chart(dataset_id,**body.model_dump())}

    @router.get('/charts/{chart_id}/{format}')
    def chart_export(chart_id:str,format:Literal['svg','py','json'],library:Library=Depends(library_for)):
        studio = DataStudio(library)
        chart = studio.get_chart(chart_id)
        text = render_chart(chart['spec']) if format=='svg' else studio.export_script(chart_id) if format=='py' else json.dumps(chart,ensure_ascii=False,indent=2)
        return Response(text,media_type='image/svg+xml' if format=='svg' else 'text/plain',headers={'Content-Disposition':f'attachment; filename="chart-{chart_id}.{format}"'})

    @router.post('/diagrams')
    def diagram(body:DiagramInput,library:Library=Depends(library_for)):
        return Response(render_diagram(body.nodes,body.edges,layout_version=body.layout_version),media_type='image/svg+xml')

    @router.post('/diagrams/script')
    def diagram_script(body:DiagramInput,library:Library=Depends(library_for)):
        from .figure_layout import diagram_layout
        layout=diagram_layout(body.nodes,body.edges) if body.layout_version=='diagram-v2' else None
        return {'filename':'architecture.py','script':export_diagram_script(body.nodes,body.edges,layout_version=body.layout_version),
            'layout_version':body.layout_version,'layout':{'width':layout['width'],'height':layout['height']} if layout else {'width':1000},
            'runtime':'Python 3 standard library','output':'architecture.svg','overwrite_existing':False}

    return router
