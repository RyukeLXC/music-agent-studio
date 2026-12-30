import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { DATA,runPath,readJSON,saveJSON } from './storage.mjs';
import { configuredPlanner } from './agent_tools.mjs';
import { isPreview } from './runtime_config.mjs';
import { standardizeBrief,briefValue,briefFields,briefText } from './web/brief_contract.js';

export { briefFields };
export function normalizeBrief(value){
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('创作草稿格式无效');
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
  const {prompt:result}=briefText(card);
  if(!result||result.length>3000)throw new Error('完整提示词需1—3000个字符，请精简');
  return {prompt:result,lyric:card.lyric};
}
function file(id){if(!/^[a-f\d-]{36}$/.test(id||''))throw new Error('创作草稿ID无效');return path.join(DATA,'creative-briefs',`${id}.json`);}
const locks=new Map();
function locked(id,fn){const p=(locks.get(id)||Promise.resolve()).then(fn);locks.set(id,p.catch(()=>{}));return p;}
export async function saveBrief(data){
  const id=data.id||randomUUID();
  return locked(id,async()=>{
    const previous=await readJSON(file(id),null);
    if(previous&&data.revision!==previous.revision)throw new Error('创作草稿已更新，请重新加载');
    const card=normalizeBrief(data.card);
    const saved={id,revision:(previous?.revision||0)+1,card,stage:previous?.stage||(Object.values(card).some(Boolean)?'review':'collecting'),messages:previous?.messages||[],preview:previous?.preview||false,updated_at:new Date().toISOString()};
    await saveJSON(file(id),saved);return saved;
  });
}
export async function confirmedBrief(id,revision){
  const draft=await readJSON(file(id));if(draft.revision!==revision)throw new Error('提示词与歌词已变更，请重新确认');
  if(draft.stage==='collecting')throw new Error('请先完成引导并查看提示词与歌词');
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
    const draft=await readJSON(file(data.id));if(draft.revision!==data.revision)throw new Error('创作草稿已更新，请重新加载');
    const turn=draft.messages.filter(m=>m.role==='user').length+1;
    const reviewing=(draft.stage||'review')==='review';
    let result;
    if(preview){
      result=turn===1&&!reviewing?{message:'这首歌准备送给谁、用在什么场景？你希望听完后留下怎样的情绪？没决定的部分可以先标为待定。'}:{call:{tool:'music_brief',arguments:standardizeBrief(normalizeBrief({...draft.card,theme:draft.card.theme||draft.messages.find(m=>m.role==='user')?.text||data.instruction,purpose:draft.card.purpose||(turn>1?data.instruction:'待定')}))},message:'已根据你的描述整理示例提示词，可以继续对话调整。这是预览引导，未调用真实 Agent。'};
    }else{
      const guidance=reviewing?'根据本轮反馈更新完整提示词和歌词，保留用户未要求更改的内容；未确定的要求不要编造。':turn===1?'这是用户最初的想法。先简短回应理解，再只问1—2个最值得补充的问题（例如用途、情绪、演唱），不要展示或调用music_brief，不要一次索要所有字段。':turn===2?'用户已补充一轮。通常现在用music_brief整理完整提示词和歌词，没决定的部分不写入提示词。如仍有关键歧义，最多再问1—2个问题。':'用户已补充两轮，现在用music_brief整理完整提示词和歌词；没决定的部分不写入提示词，不再继续追问。';
      const request={systemPrompt:`你是歌曲创作规划助手。${guidance} 不强制为每个字段做出具体选择；允许用户在部分字段待定的情况下确认当前方向。不要用“由Agent决定”“待细化”代替待定，不要为消除待定而编造用户偏好。用户明确授权你规划的部分可以提出具体方案供其确认。不要生成音频、乐谱或MIDI。歌词可协助写作；lyric只放歌词，未决定歌词内容时可留空。prompt必须是可直接交给音乐生成平台的完整提示词，合并当前已确定的主题、风格、情绪、编曲、演唱和结构要求；不要只写修改摘要，不把“待定”当作音乐风格要求。仅支持文本灵感，不能声称看过图片视频或听过音频。不要保证生成模型准确执行音乐参数。使用music_brief返回完整提示词和歌词。界面只展示prompt与lyric，不展示信息卡或分项字段，不要要求用户确认信息卡。`,tools:[{name:'music_brief',description:'整理对话迭代后的完整提示词与歌词，不提交生成',parameters:{type:'object',properties:{prompt:{type:'string',description:'合并已确定要求的完整音乐生成提示词'},lyric:{type:'string',description:'完整歌词，保留分段换行；未写歌词时留空'}},required:['prompt','lyric'],additionalProperties:false},available:true}],context:{...briefText(draft.card),card:draft.card,history:draft.messages.slice(-20),instruction:data.instruction,turn,stage:reviewing?'review':'collecting',max_followups:2}};
      result=await planner(request);
    }
    if(result.call&&result.call.tool!=='music_brief')throw new Error('Agent返回了不支持的创作工具');
    const first=!reviewing&&turn===1;
    if(!reviewing&&turn>=3&&!result.call)throw new Error('Agent未整理出提示词与歌词，请重试本次补充');
    const card=result.call?standardizeBrief(normalizeBrief(result.call.arguments)):draft.card;
    const stage=reviewing||(!first&&!!result.call)?'review':'collecting';
    const message=first&&result.call?'我先记下这个方向。这首歌准备送给谁、用在什么场景？希望听完留下怎样的情绪？':result.message||(stage==='review'?'已整理提示词与歌词，可以继续对话或直接编辑。':'你希望怎样的情绪和演唱方式？');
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
