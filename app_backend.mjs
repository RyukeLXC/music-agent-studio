import path from 'node:path';
import { writeFile, open, rename } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { ROOT,RUNS,DATA,exists,readJSON,saveJSON,library,createProject,findVersion,addVersion,runPath,editLibrary } from './storage.mjs';
import { handleBriefRoute,confirmedBrief,versionBrief,normalizeBrief } from './creative_brief.mjs';
import { validateCall } from './agent_tools.mjs';
import { inheritChat } from './agent_chat.mjs';
import { generationConfigured,isPreview } from './runtime_config.mjs';

const python=process.env.MUSIC_AGENT_PYTHON||path.join(ROOT,'.venv/Scripts/python.exe');
const host=`http://127.0.0.1:${Number(process.env.MUSIC_AGENT_PORT||8791)}`;
const estimates={analysis:'约5—10分钟 / 3分钟歌曲',basis:'根据近期本机使用反馈，解析一首约3分钟的歌曲预计5—10分钟。自动识词、较长音频及首次下载模型可能增加用时。',generation:'约1—3分钟，随后进行音频解析；实际时间取决于服务排队。'};
const queue=[],jobs=new Map(),writes=new Map(),queueing=new Map();let working=false;
function json(res,status,value){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(value));}
function checkOrigin(req){if(req.headers.origin&&req.headers.origin!==host)throw new Error('请求来源不匹配');}
async function body(req){checkOrigin(req);if(!req.headers['content-type']?.startsWith('application/json'))throw new Error('需要JSON请求');let value='';for await(const chunk of req){value+=chunk;if(Buffer.byteLength(value)>200_000)throw new Error('请求过大');}return JSON.parse(value);}
async function setJob(id,patch){const job={...jobs.get(id),...patch,id,updated_at:new Date().toISOString()};jobs.set(id,job);const next=(writes.get(id)||Promise.resolve()).then(()=>saveJSON(path.join(RUNS,id,'job.json'),job));writes.set(id,next.catch(()=>{}));await next;return job;}
async function getJob(id){let job=jobs.get(id);if(!job){job=await readJSON(path.join(await runPath(id),'job.json'),{});if(['running','queued','uploading'].includes(job.status))job={...job,status:'interrupted',label:'上次处理已中断，可继续处理'};if(!job.status)job={id,status:await exists(path.join(RUNS,id,'analysis/project.json'))?'complete':'idle',stage:'idle'};jobs.set(id,job);}return {...job,elapsed_seconds:job.started_at?Math.round((Date.parse(job.finished_at||new Date().toISOString())-Date.parse(job.started_at))/1000):0};}
function child(command,args,run,onLine){return new Promise((resolve,reject)=>{
  const log=createWriteStream(path.join(run,'processing.log'),{flags:'a'});let buffer='';
  const proc=spawn(command,args,{cwd:ROOT,windowsHide:true,env:{...process.env,PYTHONIOENCODING:'utf-8'}});
  proc.stdout.on('data',chunk=>{log.write(chunk);buffer+=chunk.toString();const rows=buffer.split(/\r?\n/);buffer=rows.pop();for(const row of rows)onLine?.(row);});proc.stderr.on('data',chunk=>log.write(chunk));
  proc.on('error',error=>{log.end();reject(error);});proc.on('close',code=>{log.end();code===0?resolve():reject(new Error(`处理未完成（退出码${code}），可查看处理日志或继续任务。`));});
});}
function enqueue(id,kind='analyze'){
  if(queueing.has(id))return queueing.get(id);
  const request=enqueueOnce(id,kind);queueing.set(id,request);request.then(()=>queueing.delete(id),()=>queueing.delete(id));return request;
}
async function enqueueOnce(id,kind='analyze'){
  const current=await getJob(id);if(['queued','running','complete'].includes(current.status))return current;
  await setJob(id,{kind,status:'queued',stage:'queued',label:'等待本机解析队列',error:null,started_at:null,finished_at:null});queue.push({id,kind});void pump();return getJob(id);
}
async function pump(){if(working)return;working=true;
  while(queue.length){const {id,kind}=queue.shift();const run=await runPath(id);
    try{
      await setJob(id,{status:'running',started_at:new Date().toISOString(),stage:kind==='generate'?'generating':'preparing',label:kind==='generate'?'正在生成歌曲':'准备读取音频'});
      if(kind==='generate'||!await exists(path.join(run,'song-1.mp3'))&&!await exists(path.join(run,'upload.json'))){
        const state=await readJSON(path.join(run,'state.json'),{});
        const args=state.task_id?['--resume',run]:kind==='generate'&&!await exists(path.join(run,'state.json'))?['--prompt',path.join(run,'prompt.txt'),'--out',run,'--submit']:null;
        if(!args)throw new Error('没有可恢复的任务ID，请先核对生成服务控制台，勿重复提交。');if(!generationConfigured())throw new Error('请在连接设置中配置音频生成 API');
        if(!state.task_id)args.push('--model','v4.5');
        if(!state.task_id&&await exists(path.join(run,'provided-lyric.txt')))args.push('--lyric',path.join(run,'provided-lyric.txt'));
        await child(process.execPath,[path.join(ROOT,'generate.mjs'),...args],run);
      }
      await setJob(id,{stage:'preparing',label:'音频已就绪，开始解析'});
      await child(python,['-u',path.join(ROOT,'audio_pipeline.py'),'--run',run,'--stage','all'],run,line=>{if(line.startsWith('MUSIC_PROGRESS ')){try{void setJob(id,JSON.parse(line.slice(15))).catch(()=>{});}catch{}}});
      await setJob(id,{status:'complete',stage:'complete',label:'解析完成',finished_at:new Date().toISOString(),error:null});
    }catch(error){await setJob(id,{status:'failed',label:'处理暂停',error:error.message,finished_at:new Date().toISOString()});}
  }working=false;
}

export async function handleAppRoute(req,res,url,sendFile){
  if(await handleBriefRoute(req,res,url,body))return true;
  if(url.pathname==='/api/library'&&req.method==='GET'){
    const projects=[];for(const p of (await library()).projects){const versions=[];for(const v of p.versions){const run=await runPath(v.id),task=await readJSON(path.join(run,'task.json'),{});versions.push({...v,title:task.choices?.[0]?.title||v.label,duration:task.choices?.[0]?.duration||0,ready:await exists(path.join(run,'analysis/project.json')),job:await getJob(v.id)});}projects.push({...p,versions});}
    json(res,200,{projects,estimates,generation_configured:generationConfigured(),preview:isPreview()});return true;
  }
  if(url.pathname==='/api/projects'&&req.method==='POST'){json(res,201,await createProject((await body(req)).title));return true;}
  if(url.pathname==='/api/generate'&&req.method==='POST'){
    const data=await body(req);if(!generationConfigured())throw new Error('预览或未配置音频 API，无法生成。请打开连接设置。');if(data.confirm_cost!==true)throw new Error('请明确选择消耗API余额生成一首');
    const result=await submitGeneration(data);json(res,202,result);return true;
  }
  if(url.pathname==='/api/upload-init'&&req.method==='POST'){
    const data=await body(req),ext=path.extname(data.filename||'').toLowerCase();if(!['.mp3','.wav','.flac','.m4a','.ogg'].includes(ext))throw new Error('请选择MP3、WAV、FLAC、M4A或OGG音频');if(typeof data.lyric!=='string'||data.lyric.length>20000)throw new Error('歌词格式或长度异常');
    const v=await addVersion(data.project_id,'uploaded',data.request_id),run=await runPath(v.id);
    if(!v.reused){await saveJSON(path.join(run,'upload.json'),{file:`uploaded${ext}`,original_name:path.basename(data.filename),instrumental:data.instrumental===true});await saveJSON(path.join(run,'task.json'),{id:v.id,task_type:'upload',choices:[{id:v.id,status:'done',title:path.basename(data.filename,ext).slice(0,80),duration:0}]});if(data.lyric.trim())await writeFile(path.join(run,'song-1-lyric.txt'),data.lyric.trim(),'utf8');await setJob(v.id,{status:'awaiting_upload',stage:'uploading',label:'等待音频上传'});}
    json(res,201,{run_id:v.id,job:await getJob(v.id)});return true;
  }
  if(url.pathname==='/api/upload'&&req.method==='PUT'){
    checkOrigin(req);const id=url.searchParams.get('run');await findVersion(id);const run=await runPath(id),job=await getJob(id);if(job.status!=='awaiting_upload')throw new Error('该版本已上传或开始处理，请创建新版本');
    const meta=await readJSON(path.join(run,'upload.json')),file=path.join(run,meta.file);if(await exists(file))throw new Error('文件已存在，禁止覆盖');await setJob(id,{status:'uploading',stage:'uploading',label:'正在上传音频'});
    const handle=await open(`${file}.part`,'w');let size=0;try{for await(const chunk of req){size+=chunk.length;if(size>150*1024*1024)throw new Error('当前单文件上限150MB');await handle.write(chunk);}if(!size)throw new Error('上传文件为空');}catch(error){await setJob(id,{status:'awaiting_upload',error:error.message});throw error;}finally{await handle.close();}
    await rename(`${file}.part`,file);await setJob(id,{status:'idle',stage:'uploaded',label:'上传完成'});await enqueue(id);json(res,202,{run_id:id});return true;
  }
  if(url.pathname==='/api/analyze'&&req.method==='POST'){
    const data=await body(req);await findVersion(data.run_id);const run=await runPath(data.run_id),current=await getJob(data.run_id);if(['awaiting_upload','uploading'].includes(current.status))throw new Error('请先完成音频上传');
    if(!await exists(path.join(run,'song-1.mp3'))&&!await exists(path.join(run,'upload.json'))){if(!(await readJSON(path.join(run,'state.json'),{})).task_id)throw new Error('没有任务ID，无法自动重提。请核对生成服务控制台。');}
    json(res,202,await enqueue(data.run_id));return true;
  }
  if(url.pathname==='/api/job'&&req.method==='GET'){json(res,200,await getJob(url.searchParams.get('run')));return true;}
  if(url.pathname==='/api/export'&&req.method==='POST'){
    const data=await body(req),project=(await library()).projects.find(p=>p.id===data.project_id);if(!project)throw new Error('项目不存在');if(!['current','all'].includes(data.scope))throw new Error('导出范围无效');
    const selected=[];for(const v of project.versions.filter(v=>data.scope==='all'||v.id===data.run_id)){const run=await runPath(v.id);if(await exists(path.join(run,'analysis/project.json')))selected.push({...v,run});}if(!selected.length)throw new Error('没有已解析完成的版本可导出');
    const id=randomUUID(),config=path.join(DATA,'exports',`${id}.json`);await saveJSON(config,{id,project:{id:project.id,title:project.title},versions:selected});await child(python,[path.join(ROOT,'export_project.py'),'--config',config],selected[0].run);json(res,200,{url:`/api/export-download?id=${id}`,filename:`${project.title}-DAW.zip`,versions:selected.length});return true;
  }
  if(url.pathname==='/api/export-download'&&['GET','HEAD'].includes(req.method)){
    const id=url.searchParams.get('id');if(!/^[\da-f-]{36}$/.test(id||''))throw new Error('无效导出ID');const config=await readJSON(path.join(DATA,'exports',`${id}.json`));await sendFile(req,res,path.join(DATA,'exports',`${id}.zip`),{'Content-Disposition':`attachment; filename="music-project-DAW.zip"; filename*=UTF-8''${encodeURIComponent(config.project.title+'-DAW.zip')}`});return true;
  }
  return false;
}

const submissions=new Map();
export function submitGeneration(data,enqueueJob=enqueue){
  const key=`${data.project_id}:${data.plan_id||data.request_id}`;
  if(submissions.has(key))return submissions.get(key);
  const p=submitOnce(data,enqueueJob);submissions.set(key,p);
  p.finally(()=>submissions.delete(key)).catch(()=>{});return p;
}
async function submitOnce(data,enqueueJob){
  if(data.confirm_cost!==true)throw new Error('请确认消耗API余额');
  let snapshot,plan;
  if(data.plan_id){
    if(!/^[a-f\d-]{36}$/.test(data.plan_id))throw new Error('无效计划ID');
    plan=await readJSON(path.join(DATA,'edit-plans',`${data.plan_id}.json`));
    if(plan.call?.tool!=='music_generate'||!['ready','complete'].includes(plan.status))throw new Error('不是可执行的整首生成计划');
    if(plan.run_id!==data.source_run_id)throw new Error('源版本已切换，请重新规划');
    const {project}=await findVersion(plan.run_id);if(project.id!==data.project_id)throw new Error('源版本与项目不匹配');
    validateCall(plan.call,plan.duration);
    if(plan.result)return {...plan.result,job:await getJob(plan.result.run_id)};
    const original=await versionBrief(plan.run_id);
    const {prompt,lyric,brief}=plan.call.arguments;
    snapshot={card:normalizeBrief({...original.card,...brief,prompt,lyric}),original_card:original.card,request:{prompt,lyric},parent_version:plan.run_id,feedback:plan.instruction,plan_id:plan.id};
    data={...data,request_id:plan.id,...plan.call.arguments};
  }else if(data.brief_id){
    if(data.confirm_brief!==true)throw new Error('请确认提示词与歌词');
    snapshot=await confirmedBrief(data.brief_id,data.brief_revision);data={...data,...snapshot.request};
  }
  validateCall({tool:'music_generate',arguments:{prompt:data.prompt,lyric:data.lyric||''}},1200);
  const v=await addVersion(data.project_id,'generated',data.request_id),run=await runPath(v.id);
  if(v.reused){
    const previous=await readJSON(path.join(run,'creative-brief.json'),null);
    if(previous?.request&&(previous.request.prompt!==data.prompt.trim()||(previous.request.lyric||'')!==(data.lyric||'')))throw new Error('请求标识已用于另一份生成内容，请创建新的生成请求');
  }
  // Once allocated, an interrupted submission is never automatically re-submitted.
  if(!v.reused){
    await writeFile(path.join(run,'prompt.txt'),data.prompt.trim(),'utf8');
    if(data.lyric?.trim())await writeFile(path.join(run,'provided-lyric.txt'),data.lyric.trim(),'utf8');
    await saveJSON(path.join(run,'creative-brief.json'),snapshot||{card:normalizeBrief({prompt:data.prompt,lyric:data.lyric}),request:{prompt:data.prompt,lyric:data.lyric||''}});
    if(plan){
      await saveJSON(path.join(run,'generation-origin.json'),{parent_version:plan.run_id,plan_id:plan.id,feedback:plan.instruction,whole_song:true});
      await editLibrary(lib=>{const version=lib.projects.find(p=>p.id===data.project_id).versions.find(x=>x.id===v.id);version.parent_version=plan.run_id;version.label=version.label.replace('提示词生成','整首重生成');});
      await inheritChat(await runPath(plan.run_id),run,plan);
    }
    await enqueueJob(v.id,'generate');
  }
  const result={run_id:v.id,...(plan?{parent_version:plan.run_id}: {})};
  if(plan){plan.result=result;plan.status='complete';await saveJSON(path.join(DATA,'edit-plans',`${plan.id}.json`),plan);}
  return {...result,job:await getJob(v.id)};
}
