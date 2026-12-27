import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { DATA,runPath,readJSON,saveJSON } from './storage.mjs';
import { configuredPlanner } from './agent_tools.mjs';
import { isPreview } from './runtime_config.mjs';
import { standardizeBrief,briefValue } from './web/brief_contract.js';

export const briefFields={purpose:'用途与受众',theme:'主题与故事',style:'风格',mood:'情绪与发展',instruments:'配器',vocal:'演唱方式',song_plan:'歌曲计划（时长、节奏、调性、段落）',preserve:'希望保留',avoid:'避免内容',prompt:'模型提示词',lyric:'歌词'};
export function normalizeBrief(value){
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('信息卡格式无效');
  const card={};
  for(const key of Object.keys(briefFields)){
    const text=value[key]??'';
    if(typeof text!=='string'||text.length>(key==='lyric'?5000:key==='prompt'?3000:1000))throw new Error(`${briefFields[key]}过长或格式无效`);
    card[key]=['lyric','prompt'].includes(key)?text.trim():text.trim()?briefValue(text):'';
  }
  return card;
}
export function compileBrief(value){
  const card=normalizeBrief(value);
  const prompt=Object.entries(briefFields).filter(([k])=>!['lyric','prompt'].includes(k)).filter(([k])=>card[k]&&card[k]!=='待定').map(([k,label])=>`${label}：${card[k]}`).join('\n');
  const result=[prompt,card.prompt].filter(Boolean).join('\n');
  if(!result||result.length>3000)throw new Error('信息卡转换后的提示词需1—3000个字符，请精简');
  return {prompt:result,lyric:card.lyric};
}
function file(id){if(!/^[a-f\d-]{36}$/.test(id||''))throw new Error('信息卡ID无效');return path.join(DATA,'creative-briefs',`${id}.json`);}
const locks=new Map();
function locked(id,fn){const p=(locks.get(id)||Promise.resolve()).then(fn);locks.set(id,p.catch(()=>{}));return p;}
export async function saveBrief(data){
  const id=data.id||randomUUID();
  return locked(id,async()=>{
    const previous=await readJSON(file(id),null);
    if(previous&&data.revision!==previous.revision)throw new Error('信息卡已更新，请重新加载');
    const card=normalizeBrief(data.card);
    const saved={id,revision:(previous?.revision||0)+1,card,stage:previous?.stage||(Object.values(card).some(Boolean)?'review':'collecting'),messages:previous?.messages||[],preview:previous?.preview||false,updated_at:new Date().toISOString()};
    await saveJSON(file(id),saved);return saved;
  });
}
export async function confirmedBrief(id,revision){
  const draft=await readJSON(file(id));if(draft.revision!==revision)throw new Error('信息卡已变更，请重新确认');
  if(draft.stage==='collecting')throw new Error('请先完成引导并查看信息卡');
  return {...draft,request:compileBrief(draft.card)};
}
export async function versionBrief(id,visited=new Set()){
  if(visited.has(id)||visited.size>50)throw new Error('版本来源链异常');visited.add(id);
  const run=await runPath(id),snapshot=await readJSON(path.join(run,'creative-brief.json'),null);
  if(snapshot)return snapshot;
  const origin=await readJSON(path.join(run,'edit-origin.json'),null);
  if(origin?.parent_version)return versionBrief(origin.parent_version,visited);
  return {card:normalizeBrief({prompt:await readFile(path.join(run,'prompt.txt'),'utf8').catch(()=>''),lyric:await readFile(path.join(run,'provided-lyric.txt'),'utf8').catch(()=> '')}),legacy:true};
}
export async function converseBrief(data,planner=configuredPlanner()){
  const preview=isPreview();
  if(!planner&&!preview)throw new Error('请先连接 Agent，或在连接设置中进入预览');
  if(typeof data.instruction!=='string'||!data.instruction.trim()||data.instruction.length>3000)throw new Error('请填写1—3000字灵感或补充');
  return locked(data.id,async()=>{
    const draft=await readJSON(file(data.id));if(draft.revision!==data.revision)throw new Error('信息卡已更新，请重新加载');
    const turn=draft.messages.filter(m=>m.role==='user').length+1;
    const reviewing=(draft.stage||'review')==='review';
    let result;
    if(preview){
      result=turn===1&&!reviewing?{message:'这首歌准备送给谁、用在什么场景？你希望听完后留下怎样的情绪？没决定的部分可以先标为待定。'}:{call:{tool:'music_brief',arguments:standardizeBrief(normalizeBrief({...draft.card,theme:draft.card.theme||draft.messages.find(m=>m.role==='user')?.text||data.instruction,purpose:draft.card.purpose||(turn>1?data.instruction:'待定')}))},message:'已把你的描述放入示例信息卡。没决定的部分标为“待定”，可以确认当前方向或继续编辑。这是预览引导，未调用真实 Agent。'};
    }else{
      const guidance=reviewing?'根据本轮反馈更新卡片，保留用户未要求更改的内容；没决定的部分统一写“待定”。':turn===1?'这是用户最初的想法。先简短回应理解，再只问1—2个最值得补充的问题（例如用途、情绪、演唱），不要展示或调用music_brief，不要一次索要所有字段。':turn===2?'用户已补充一轮。通常现在用music_brief整理卡片，没决定的部分写“待定”。如仍有关键歧义，最多再问1—2个问题。':'用户已补充两轮，现在用music_brief整理卡片；没决定的部分写“待定”，不再继续追问。';
      const request={systemPrompt:`你是歌曲创作规划助手。${guidance} 不强制为每个字段做出具体选择；允许用户在部分字段待定的情况下确认当前方向。不要用“由Agent决定”“待细化”代替待定，不要为消除待定而编造用户偏好。用户明确授权你规划的部分可以提出具体方案供其确认。不要生成音频、乐谱或MIDI。歌词可协助写作；lyric只放歌词，未决定歌词内容时可留空。prompt只写补充描述，不重复其他字段，不把“待定”当作音乐风格要求。仅支持文本灵感，不能声称看过图片视频或听过音频。不要保证生成模型准确执行音乐参数。返回卡片时用music_brief。`,tools:[{name:'music_brief',description:'整理创作信息卡，未决定的字段标为待定，留待用户确认，不提交生成',parameters:{type:'object',properties:Object.fromEntries(Object.keys(briefFields).map(k=>[k,{type:'string'}])),required:Object.keys(briefFields),additionalProperties:false},available:true}],context:{card:draft.card,history:draft.messages.slice(-20),instruction:data.instruction,turn,stage:reviewing?'review':'collecting',max_followups:2}};
      result=await planner(request);
    }
    if(result.call&&result.call.tool!=='music_brief')throw new Error('Agent返回了不支持的信息卡工具');
    const first=!reviewing&&turn===1;
    if(!reviewing&&turn>=3&&!result.call)throw new Error('Agent未整理出信息卡，请重试本次补充');
    const card=result.call?standardizeBrief(normalizeBrief(result.call.arguments)):draft.card;
    const stage=reviewing||(!first&&!!result.call)?'review':'collecting';
    const message=first&&result.call?'我先记下这个方向。这首歌准备送给谁、用在什么场景？希望听完留下怎样的情绪？':result.message||(stage==='review'?'已整理信息卡，请确认或编辑。':'你希望怎样的情绪和演唱方式？');
    const saved={...draft,card,stage,preview,revision:draft.revision+1,messages:[...draft.messages,{role:'user',text:data.instruction},{role:'assistant',text:message}],updated_at:new Date().toISOString()};
    await saveJSON(file(data.id),saved);return saved;
  });
}
export async function handleBriefRoute(req,res,url,body){
  const send=value=>{res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(value));};
  if(url.pathname==='/api/brief'&&req.method==='GET'){send(await readJSON(file(url.searchParams.get('id'))));return true;}
  if(url.pathname==='/api/brief/version'&&req.method==='GET'){send(await versionBrief(url.searchParams.get('run')));return true;}
  if(url.pathname==='/api/brief'&&req.method==='POST'){send(await saveBrief(await body(req)));return true;}
  if(url.pathname==='/api/brief/chat'&&req.method==='POST'){send(await converseBrief(await body(req)));return true;}
  return false;
}
