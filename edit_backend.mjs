import path from 'node:path';
import { mkdir, copyFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { ROOT,RUNS,DATA,runPath,readJSON,saveJSON,findVersion,editLibrary } from './storage.mjs';
import { registry,interpret,configuredPlanner,validateCall } from './agent_tools.mjs';
import { readChat,manageSessions,chatTurn,inheritChat } from './agent_chat.mjs';
import { createIterationController } from './auto_iteration.mjs';
import { analyzeAudio } from './audio_analysis.mjs';
import { versionBrief } from './creative_brief.mjs';
import { generationConfigured } from './runtime_config.mjs';

const planner=configuredPlanner(),executions=new Map();
const iterations=createIterationController({planner,execute,savePlan:p=>saveJSON(planFile(p.id),p)});
const python=process.env.MUSIC_AGENT_PYTHON||path.join(ROOT,'.venv/Scripts/python.exe');
const json=(res,status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(value));};
async function body(req){
  const host=`http://127.0.0.1:${Number(process.env.MUSIC_AGENT_PORT||8791)}`;
  if(req.headers.origin&&req.headers.origin!==host)throw new Error('请求来源不匹配');
  if(!req.headers['content-type']?.startsWith('application/json'))throw new Error('需要JSON请求');
  let value='';for await(const chunk of req){value+=chunk;if(Buffer.byteLength(value)>30000)throw new Error('请求过大');}return JSON.parse(value);
}
function planFile(id){if(!/^[a-f\d-]{36}$/.test(id||''))throw new Error('无效计划ID');return path.join(DATA,'edit-plans',`${id}.json`);}
function child(args){return new Promise((resolve,reject)=>{
  let error='';const proc=spawn(python,[path.join(ROOT,'audio_edit.py'),...args],{cwd:ROOT,windowsHide:true,env:{...process.env,PYTHONIOENCODING:'utf-8'}});
  proc.stderr.on('data',v=>{error=(error+v).slice(-3000);});proc.on('error',reject);proc.on('close',code=>code===0?resolve():reject(new Error(error.trim().split('\n').at(-1)||'音频处理失败')));
});}
async function execute(id){
  const file=planFile(id),plan=await readJSON(file);
  if(plan.result)return plan.result;
  if(plan.status!=='ready')throw new Error('此计划不能执行');
  const tool=validateCall(plan.call,plan.duration);
  if(!tool.available)throw new Error(tool.reason);
  if(!plan.call.tool.startsWith('audio_'))throw new Error('此接口仅执行音频编辑；整首生成使用已有的费用确认入口');
  const {project}=await findVersion(plan.run_id),source=await runPath(plan.run_id);
  // Persist intent before starting. An interrupted local edit can be retried;
  // this path never submits a remote generation request.
  const versionId=plan.output_version||`edit-${randomUUID()}`;
  const destination=path.join(RUNS,versionId);
  await mkdir(destination,{recursive:true});
  plan.output_version=versionId;await saveJSON(file,plan);
  const config=path.join(destination,'edit.json');
  await saveJSON(config,{source,destination,tool:plan.call.tool.replace('_','.'),args:plan.call.arguments});
  await child(['--config',config]);
  const isCut=plan.call.tool==='audio_cut';
  for(const name of ['mix','vocals','manual']){
    const alignment=await readJSON(path.join(source,'analysis',`alignment-${name}.json`),null);
    if(alignment){await saveJSON(path.join(destination,'analysis',`alignment-${name}.json`),isCut?{...alignment,lines:[],needs_realign:true}:alignment);}
  }
  await saveJSON(path.join(destination,'analysis/alignment-comparison.json'),{lines:[]});
  for(const name of ['song-1-lyric.txt','provided-lyric.txt','creative-brief.json']){
    try{await copyFile(path.join(source,name),path.join(destination,name));}catch(error){if(error.code!=='ENOENT')throw error;}
  }
  const report=await readJSON(path.join(destination,'analysis/edit-report.json'));
  await saveJSON(path.join(destination,'task.json'),{task_type:'audio_edit',choices:[{id:versionId,status:'done',title:project.title,duration:plan.duration-report.removed_seconds}]});
  await saveJSON(path.join(destination,'edit-origin.json'),{parent_version:plan.run_id,plan_id:plan.id,call:plan.call,created_at:new Date().toISOString()});
  await inheritChat(source,destination,plan);
  await editLibrary(lib=>{
    const p=lib.projects.find(p=>p.id===project.id);if(!p)throw new Error('项目不存在');
    if(!p.versions.some(v=>v.id===versionId))p.versions.push({id:versionId,label:`版本 ${p.versions.length+1} · ${plan.iteration_id?'自动迭代 · ':''}${plan.call.tool}`,source:'edited',parent_version:plan.run_id,created_at:new Date().toISOString()});
  });
  plan.result={run_id:versionId,parent_version:plan.run_id,report};plan.status='complete';await saveJSON(file,plan);return plan.result;
}
export async function handleEditRoute(req,res,url){
  const planner=configuredPlanner();
  if(url.pathname==='/api/iterations'&&req.method==='GET'){
    json(res,200,await iterations.list(url.searchParams.get('run'),url.searchParams.get('session_id')));return true;
  }
  if(url.pathname==='/api/iterations/start'&&req.method==='POST'){
    await body(req);throw new Error('自动多轮修改已停用。请先分析并查看建议，确认后仅修改一次。');
  }
  if(url.pathname==='/api/iterations/stop'&&req.method==='POST'){
    json(res,200,await iterations.stop((await body(req)).id));return true;
  }
  if(url.pathname==='/api/iterations/job'&&req.method==='GET'){
    json(res,200,await iterations.get(url.searchParams.get('id')));return true;
  }
  if(url.pathname==='/api/agent/chat'&&req.method==='GET'){
    const id=url.searchParams.get('run');await findVersion(id);const source=await runPath(id);
    json(res,200,await readChat(source,url.searchParams.get('session_id')||undefined));return true;
  }
  if(url.pathname==='/api/agent/sessions'&&req.method==='POST'){
    json(res,200,await manageSessions(await body(req)));return true;
  }
  if(url.pathname==='/api/tools'&&req.method==='GET'){
    json(res,200,{tools:registry,planner:planner?'llm':'off',planner_provider:planner?(process.env.MUSIC_AGENT_PLANNER==='codex'?'codex':'api'):null,generation_configured:generationConfigured()});return true;
  }
  if(['/api/agent/plan','/api/agent/chat'].includes(url.pathname)&&req.method==='POST'){
    const data=await body(req);await findVersion(data.run_id);
    const source=await runPath(data.run_id),project=await readJSON(path.join(source,'analysis/project.json'));
    const duration=project.tracks[0].duration;
    if(!data.call&&!planner)throw new Error('Agent尚未连接，请使用“手动工具编辑”或先配置Agent服务');
    if(data.preferred_tool&&!registry.some(t=>t.name===data.preferred_tool))throw new Error('工具偏好无效');
    const alignment=await readJSON(path.join(source,'analysis/alignment-manual.json'),null)||await readJSON(path.join(source,'analysis/alignment-mix.json'),{lines:[]});
    if(data.range!==null&&data.range!==undefined&&(!Array.isArray(data.range)||data.range.length!==2||!data.range.every(Number.isFinite)||data.range[0]<0||data.range[1]>duration||data.range[0]>=data.range[1]))throw new Error('选区无效');
    if(data.selection_track!=null&&(!data.range||!['all','mix','vocals','drums','bass','other'].includes(data.selection_track)))throw new Error('选区音轨无效');
    const lyrics=(alignment.lines||[]).slice(0,120).map(l=>({start:l.start,end:l.end,text:String(l.text).slice(0,200)}));
    if(url.pathname==='/api/agent/chat'){
      if(!planner)throw new Error('Agent尚未连接');
      const result=await chatTurn({...data,duration,title:project.title,lyrics,brief:(await versionBrief(data.run_id)).card,call:undefined},planner,p=>saveJSON(planFile(p.id),p),()=>analyzeAudio(data.run_id,data.range||[0,project.checks?.duration_seconds||duration]));
      json(res,200,result);return true;
    }
    const result=await interpret({...data,duration,title:project.title,lyrics},planner);
    const plan={...result,id:randomUUID(),run_id:data.run_id,duration,instruction:data.instruction||'',created_at:new Date().toISOString()};
    await saveJSON(planFile(plan.id),plan);json(res,201,plan);return true;
  }
  if(url.pathname==='/api/agent/execute'&&req.method==='POST'){
    const data=await body(req);if(data.confirm!==true)throw new Error('请先查看并确认编辑计划');
    planFile(data.plan_id);
    if(!executions.has(data.plan_id)){
      const promise=execute(data.plan_id);executions.set(data.plan_id,promise);
      promise.then(()=>executions.delete(data.plan_id),()=>executions.delete(data.plan_id));
    }
    json(res,200,await executions.get(data.plan_id));return true;
  }
  return false;
}
