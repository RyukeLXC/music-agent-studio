import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { DATA,runPath,readJSON,saveJSON,findVersion,exists } from './storage.mjs';
import { interpret } from './agent_tools.mjs';

const running=new Map(),transactions=new Map();
const location=id=>path.join(DATA,'chat-sessions',`${id}.json`);
async function legacy(source){
  const saved=await readJSON(path.join(source,'agent-chat.json'),null);if(saved)return saved;
  const directory=path.join(DATA,'edit-plans'),plans=[];
  const names=await readdir(directory).catch(e=>{if(e.code==='ENOENT')return [];throw e;});
  for(const name of names){
    if(!/^[\da-f-]{36}\.json$/.test(name))continue;
    const p=await readJSON(path.join(directory,name),null);
    if(p?.run_id===path.basename(source)&&p.planner==='llm'&&p.instruction)plans.push(p);
  }
  plans.sort((a,b)=>a.created_at.localeCompare(b.created_at));
  return {messages:plans.slice(-12).flatMap(p=>[
    {id:`legacy-user-${p.id}`,role:'user',text:p.instruction,source_version:p.run_id,created_at:p.created_at},
    {id:`legacy-agent-${p.id}`,role:'assistant',text:p.explanation,plan:p,source_version:p.run_id,created_at:p.created_at}
  ])};
}
function newSession(store,run,title){
  const s={id:randomUUID(),title:title||`新对话 ${store.sessions.length+1}`,status:'active',origin_version:run,messages:[],created_at:new Date().toISOString(),updated_at:new Date().toISOString()};
  store.sessions.push(s);store.active_id=s.id;(store.version_active??={})[run]=s.id;return s;
}
async function transact(run_id,fn){
  const {project}=await findVersion(run_id),key=project.id;
  const promise=(transactions.get(key)||Promise.resolve()).then(async()=>{
    let store=await readJSON(location(key),null);
    if(!store){
      store={sessions:[],active_id:null};
      for(const version of project.versions){
        const old=await legacy(await runPath(version.id));if(!old.messages.length)continue;
        const s=newSession(store,version.id,`历史对话 · ${version.label||version.id}`);s.messages=old.messages;
      }
      store.active_id=store.sessions.find(s=>s.origin_version===run_id)?.id||store.active_id;
    }
    const value=await fn(store,project);await saveJSON(location(key),store);return value;
  });
  transactions.set(key,promise.catch(()=>{}));return promise;
}
function choose(store,run_id,id){
  if(id){const s=store.sessions.find(s=>s.id===id);if(!s||s.status==='deleted')throw new Error('会话不存在或已移入回收站');return s;}
  const selected=store.version_active?.[run_id];
  let s=store.sessions.find(s=>s.id===selected&&s.status==='active');
  if(!s)s=store.sessions.find(s=>s.origin_version===run_id&&s.status==='active');
  if(!s)s=newSession(store,run_id);
  (store.version_active??={})[run_id]=s.id;return s;
}
async function view(store,s,project){
  const messages=await Promise.all(s.messages.map(async message=>{
    if(!message.plan?.call)return message;
    const saved=/^[a-f\d-]{36}$/.test(message.plan.id||'')?await readJSON(path.join(DATA,'edit-plans',`${message.plan.id}.json`),null):null;
    const plan={...message.plan,...saved};
    const execution=s.messages.find(m=>m.execution?.plan_id===plan.id)?.execution;
    const result=plan.result?.run_id||execution?.result_version;
    let state='not_executed';
    if(result){
      state='version_created';
      const run=await runPath(result).catch(()=>null);
      if(run){
        const job=await readJSON(path.join(run,'job.json'),{});
        if(await exists(path.join(run,'analysis/project.json'))||await exists(path.join(run,'song-1.mp3')))state='generated';
        else if(['failed','interrupted'].includes(job.status))state=job.status;
      }
    }
    return {...message,plan:{...plan,provenance:{source_version:plan.run_id||message.source_version,result_version:result||null,state}}};
  }));
  return {messages,versions:project.versions.map(({id,label})=>({id,label})),session_id:s.id,session:{id:s.id,title:s.title,status:s.status},
  sessions:store.sessions.map(({messages,...info})=>({...info,message_count:messages.length,pending:running.has(info.id)})),pending:running.has(s.id)};}
export async function readChat(source,session_id){
  const run_id=path.basename(source);return transact(run_id,(store,project)=>{const s=session_id?store.sessions.find(s=>s.id===session_id):choose(store,run_id);if(!s)throw new Error('会话不存在');return view(store,s,project);});
}
export async function manageSessions({run_id,session_id,action}){
  return transact(run_id,(store,project)=>{
    let s;
    if(action==='create')s=newSession(store,run_id);
    else{
      s=store.sessions.find(s=>s.id===session_id);if(!s)throw new Error('会话不存在');
      if(running.has(s.id)&&action!=='select')throw new Error('这段对话仍在回复，请等待结束后再归档或删除');
      if(action==='select'){if(s.status==='deleted')throw new Error('请先从回收站恢复');if(s.status==='active'){store.active_id=s.id;(store.version_active??={})[run_id]=s.id;}}
      else if(action==='archive'){if(s.status!=='active')throw new Error('仅可归档进行中的对话');s.status='archived';}
      else if(action==='delete')s.status='deleted';
      else if(action==='restore'){s.status='active';store.active_id=s.id;(store.version_active??={})[run_id]=s.id;}
      else throw new Error('无效会话操作');
      s.updated_at=new Date().toISOString();
    }
    if(['archive','delete'].includes(action))s=choose(store,run_id);
    return view(store,s,project);
  });
}
export async function chatTurn(context,planner,savePlan,analyze){
  const source=await runPath(context.run_id),snapshot=await readChat(source,context.session_id),id=snapshot.session_id;
  if(snapshot.session.status!=='active')throw new Error('请先恢复归档对话，或新建对话');
  const active=running.get(id);
  if(active){if(active.id===context.request_id)return active.promise;throw new Error('这段对话正在回复，请稍候');}
  const promise=runTurn({...context,session_id:id},planner,savePlan,analyze);running.set(id,{id:context.request_id,promise});
  promise.then(()=>running.delete(id),()=>running.delete(id));return promise;
}
async function runTurn(context,planner,savePlan,analyze){
  const {run_id,session_id,request_id,instruction,range,selection_track,preferred_tool}=context;
  if(typeof request_id!=='string'||!/^[\w-]{8,100}$/.test(request_id))throw new Error('缺少有效消息标识');
  if(typeof instruction!=='string'||!instruction.trim()||instruction.length>3000)throw new Error('消息需1—3000个字符');
  const prepared=await transact(run_id,async(store,project)=>{
    const s=choose(store,run_id,session_id),existing=s.messages.find(m=>m.reply_to===request_id);
    if(existing)return {done:{chat:await view(store,s,project),reply:existing}};
    let user=s.messages.find(m=>m.id===request_id);
    if(user&&(user.text!==instruction.trim()||JSON.stringify(user.selection)!==JSON.stringify(range||null)||user.selection_track!==(selection_track||null)))throw new Error('消息标识已用于另一条内容');
    if(!user){
      user={id:request_id,role:'user',text:instruction.trim(),selection:range||null,selection_track:selection_track||null,kind:context.analyze_only?'analysis':'message',preferred_tool:preferred_tool||null,source_version:run_id,created_at:new Date().toISOString()};s.messages.push(user);
      if(s.messages.length===1)s.title=instruction.trim().slice(0,22);
    }
    const history=s.messages.slice(-40).map(m=>({role:m.role,text:m.text,selection:m.selection,selection_track:m.selection_track,source_version:m.source_version,...(m.analysis?{analysis:m.analysis}:{}),...(m.plan?.call?{suggested_call:m.plan.call}:{}),...(m.execution?{execution:m.execution}:{})}));
    return {user,history};
  });
  if(prepared.done){prepared.done.chat.pending=false;for(const s of prepared.done.chat.sessions)if(s.id===session_id)s.pending=false;return prepared.done;}
  let reply;
  try{
    const analysis=context.analyze_only&&analyze?await analyze():undefined;
    const result=await interpret({...context,analysis,history:prepared.history},planner);
    if(analysis&&!result.call)result.status='analysis_ready';
    const plan={...result,id:randomUUID(),run_id,session_id,duration:context.duration,instruction:prepared.user.text,created_at:new Date().toISOString(),...(analysis?{analysis}: {})};await savePlan(plan);
    reply={id:randomUUID(),role:'assistant',text:plan.explanation,plan,...(analysis?{analysis}:{}),reply_to:request_id,source_version:run_id,created_at:new Date().toISOString()};
  }catch(error){reply={id:randomUUID(),role:'assistant',text:`这轮未完成：${error.message}。可以继续发送消息重试。`,error:true,reply_to:request_id,source_version:run_id,created_at:new Date().toISOString()};}
  return transact(run_id,async(store,project)=>{const s=choose(store,run_id,session_id);s.messages.push(reply);s.updated_at=new Date().toISOString();const chat=await view(store,s,project);chat.pending=false;for(const item of chat.sessions)if(item.id===session_id)item.pending=false;return {chat,reply};});
}
export async function inheritChat(source,destination,plan){
  if(!plan.session_id)return;
  return transact(path.basename(source),store=>{
    const s=store.sessions.find(s=>s.id===plan.session_id);if(!s||s.status==='deleted')return;
    if(!s.messages.some(m=>m.execution?.plan_id===plan.id))s.messages.push({id:randomUUID(),role:'assistant',text:plan.call?.tool==='music_generate'?'已确认整首重生成并创建候选版本，等待生成与解析。所有部分均可能变化；新版本默认打开新对话，历史对话可手动切换。':'已执行修改并生成新版本。新版本默认打开新对话，历史对话可手动切换；旧建议仍绑定原版本。',execution:{plan_id:plan.id,source_version:plan.run_id,result_version:path.basename(destination)},source_version:path.basename(destination),created_at:new Date().toISOString()});
    const resultVersion=path.basename(destination);
    if(!store.version_active?.[resultVersion])newSession(store,resultVersion);
    s.updated_at=new Date().toISOString();
  });
}
