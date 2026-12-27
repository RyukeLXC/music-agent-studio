// Shared contract for manual controls, LLM function calling, and future adapters.
import { createCodexPlanner } from './codex_planner.mjs';
import { isPreview } from './runtime_config.mjs';
const number=(minimum,maximum)=>({type:'number',minimum,maximum});
const range={type:'array',items:number(0,1200),minItems:2,maxItems:2};
const track={type:'string',enum:['mix','vocals','drums','bass','other']};
const object=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const generationParameters=object({prompt:{type:'string',minLength:1,maxLength:3000},lyric:{type:'string',maxLength:5000}});
generationParameters.properties.brief=object(Object.fromEntries(['purpose','theme','style','mood','instruments','vocal','song_plan','preserve','avoid'].map(k=>[k,{type:'string',maxLength:1000}])));
export const registry=[
  {name:'audio_gain',description:'调整指定时间窗和音轨的音量，单位dB；内部线性边缘过渡。人声使用分离估计，可能有串音。',parameters:object({range,track,gain_db:number(-24,12),edge_ms:number(0,500)}),available:true},
  {name:'audio_fade',description:'指定时间窗内线性淡入或淡出。淡入从静音到原音量，淡出反向；选区外保持。',parameters:object({range,track,direction:{type:'string',enum:['in','out']}}),available:true},
  {name:'audio_cut',description:'从全部音轨移除选区并交叉淡化接缝；时长减少选区长度加交叉淡化时长，后段时间位置前移。',parameters:object({range,crossfade_ms:number(0,200)}),available:true},
  {name:'audio_eq',description:'指定窗口和音轨的单频段峰值EQ；frequency_hz中心频率，q带宽，gain_db增益。无法替换旋律或歌词。',parameters:object({range,track,frequency_hz:number(30,16000),q:number(0.2,10),gain_db:number(-12,12),edge_ms:number(0,500)}),available:true},
  {name:'music_generate',description:'用音潮v4.5整首生成一个独立新版本，无法保证保留原曲内容。需用户确认消耗API余额。brief可携带更新后的完整结构化信息卡。',parameters:generationParameters,available:true,requires_cost_confirmation:true},
  {name:'music_regenerate',description:'修改原曲的旋律或歌词，需要支持源音频及局部生成的模型适配器。当前未接通，禁止自动替换为整曲生成。',parameters:object({range,instruction:{type:'string',minLength:1,maxLength:3000}}),available:false,reason:'尚未接入并验证局部重生成模型'}
];

function validate(value,schema,label){
  if(schema.type==='number'&&(!Number.isFinite(value)||value<schema.minimum||value>schema.maximum))throw new Error(`${label}数值超出范围`);
  if(schema.type==='string'&&(typeof value!=='string'||value.length<(schema.minLength||0)||value.length>(schema.maxLength||Infinity)||schema.enum&&!schema.enum.includes(value)))throw new Error(`${label}无效`);
  if(schema.type==='array'){
    if(!Array.isArray(value)||value.length!==2)throw new Error(`${label}需要起止秒数`);
    value.forEach(v=>validate(v,schema.items,label));if(value[0]>=value[1])throw new Error('结束时间必须晚于开始时间');
  }
  if(schema.type==='object'){
    if(!value||typeof value!=='object'||Array.isArray(value))throw new Error(`${label}需要对象`);
    for(const key of Object.keys(value))if(!schema.properties[key])throw new Error(`不允许参数 ${key}`);
    for(const key of schema.required)if(!(key in value))throw new Error(`缺少参数 ${key}`);
    for(const [key,s] of Object.entries(schema.properties))if(key in value)validate(value[key],s,key);
  }
}
export function validateCall(call,duration){
  const tool=registry.find(t=>t.name===call?.tool);if(!tool)throw new Error('未知工具');
  validate(call.arguments,tool.parameters,'arguments');
  if(call.arguments.range&&call.arguments.range[1]>duration)throw new Error('选区超出歌曲时长');
  return tool;
}
export const systemPrompt=`你是音乐编辑Agent。理解用户需求并选择一个工具，或用文本询问缺少的信息。
只能调用提供的工具。一次只做一个可审查步骤。上下文提供源版本、时长和选区。
不猜测副歌、歌词位置、音高、BPM或用户未指定的EQ频率；没有位置就澄清。
“一点”“更有力量”等要求需要澄清，或明确提出保守数值建议并等待用户执行。
选区内人声音量优先audio_gain。改歌词、换旋律需要music_regenerate。
music_regenerate不可用时报告能力缺口，禁止悄悄调用music_generate。
只有明确要求整首新生成才用music_generate。所有工具仅生成计划，由程序验证并等候执行。
brief是当前版本的信息卡。涉及演唱、歌词、旋律、整体编曲时，解释现有工具限制，可以提议整首重生成并询问用户是否接受；不要要求用户自己编写提示词。用户接受后，结合brief、历史反馈与本轮需求，返回music_generate的完整prompt和lyric。prompt须包含更新后的歌曲计划、风格、主题、情绪、配器、演唱及希望保留/避免的内容，lyric保留未要求更改的原歌词。歌词为空可交给生成模型写词。说明整首内容均可能变化，不能保证保留旋律或选区外音频。局部模型不可用时仍不可直接以整首生成替代；先取得用户同意并清除选区。
整首重生成时，还应在music_generate.arguments.brief中返回更新后的完整结构化卡片，包含purpose/theme/style/mood/instruments/vocal/song_plan/preserve/avoid九个字段，未要求修改的沿用原卡。不能只改prompt而让结构化卡片继续记录旧目标。
信息卡没决定的部分统一标为“待定”，不强制为每个字段指定参数；用户授权你规划时可以给出具体方案。保留已经明确且未要求修改的内容，不为消除待定而编造用户偏好。生成提示词只传已明确的条件，不将“待定”当作音乐要求。
如果原卡片的lyric为空但上下文lyrics包含已识别或已校正歌词，应沿用这些实际歌词的text（保留顺序、不含时间戳），除非用户要求重写歌词或改为纯音乐。不能因原卡留空就丢弃已生成的歌词。
preferred_tool是用户可选的工具偏好；未填写时自己选择。若偏好不适合目标，应解释并澄清。
history是按顺序的用户和助手对话，请结合先前问题与本次补充，不要每轮重新询问已经给出的信息。
信息足够才推荐工具；“吉他更激进”先区分音量、音色还是演奏方式。other是多种乐器混合，不能假装独立吉他轨。
本轮selection是用户明确框选的位置，优先级高于文字中的时间和历史范围。冲突时按本轮selection推荐并说明采用了框选。
selection_track表示本轮选区的音轨边界。all允许在全部音轨中根据目标选工具；具体音轨只允许修改该轨，优先级高于文字描述。mix是原混音，不是独立分轨。
audio_cut会移动所有音轨时间，仅适用于all范围；用户框选单轨后要求裁切时应解释并请其切换全部音轨，不能扩大范围。
没有框选时，允许理解文字里的秒数或分:秒；没有明确时间或可定位证据则继续询问，不能猜测副歌位置。
历史消息带有source_version。切换到新版本后以当前版本为准，之前的建议不代表已经执行，不能静默重放旧建议。
analysis是音频分析工具的实测结果，包括RMS、峰值、近满幅样本和采样频谱。只能根据这些结果给观察及可选建议，不直接听音频，不给虚构的音质评分。
analyze_only表示先分析并给建议。目标尚未明确时优先用中文概括2—4条有证据的观察、可考虑的修改方向与需要用户确认的信息，不必强行生成工具调用。
区分事实与建议：RMS不是感知响度，分离轨有串音，频谱不能证明吉他激进程度或情感。没有明显问题就说明，不能为了建议而虚构问题。
只有用户选定目标且信息充分时才推荐单次工具参数；即使返回工具调用也只是建议，程序不会在聊天中自动执行。
默认gain/eq的edge_ms为20；裁切crossfade_ms为20。所有时间单位为秒。`;

export async function interpret({instruction,range:selection,selection_track,duration,run_id,call,preferred_tool,lyrics,title,brief,history=[],analysis,analyze_only=false}, modelPlanner){
  if(call){const tool=validateCall(call,duration);return {status:tool.available?'ready':'unsupported',call,explanation:tool.reason||tool.description,planner:'manual'};}
  if(typeof instruction!=='string'||!instruction.trim()||instruction.length>3000)throw new Error('请填写1—3000字修改要求');
  if(modelPlanner){
    const result=await modelPlanner({systemPrompt,tools:registry,context:{run_id,duration,selection,selection_track,instruction,preferred_tool,lyrics,title,brief,history,...(analysis?{analysis,analyze_only}: {})}});
    if(!result.call)return {status:result.status==='unsupported'?'unsupported':'needs_clarification',explanation:result.message||'请补充具体参数',planner:'llm'};
    const proposed=result.call;
    if(selection&&proposed.tool==='music_generate')return {status:'needs_clarification',explanation:'当前附有框选范围，但整首生成不能保证只修改选区。请继续说明局部目标，或移除选区后明确要求整首生成。',planner:'llm'};
    const hasRange=!!registry.find(t=>t.name===proposed.tool)?.parameters.properties.range;
    const overridden=selection&&hasRange&&JSON.stringify(proposed.arguments?.range)!==JSON.stringify(selection);
    let selectedCall=selection&&hasRange?{...proposed,arguments:{...proposed.arguments,range:[...selection]}}:proposed;
    const single=selection&&selection_track&&selection_track!=='all';
    if(single&&['audio_cut','music_regenerate'].includes(proposed.tool))return {status:'needs_clarification',explanation:'当前只框选了单条音轨，该工具不能保证只修改这一轨。请切换“全部音轨”再操作，或选择音量、淡化、EQ。',planner:'llm'};
    const usesTrack=!!registry.find(t=>t.name===proposed.tool)?.parameters.properties.track;
    const trackOverride=single&&usesTrack&&proposed.arguments?.track!==selection_track;
    if(single&&usesTrack)selectedCall={...selectedCall,arguments:{...selectedCall.arguments,track:selection_track}};
    const tool=validateCall(selectedCall,duration);
    const explanation=tool.reason||result.message||tool.description;
    return {status:tool.available?'ready':'unsupported',call:selectedCall,explanation:overridden||trackOverride?`本次以框选 ${selection[0]}—${selection[1]} 秒${single?'及所选音轨':''}为准。${explanation}`:explanation,planner:'llm',range_source:selection?'selection':'language',selection_override:!!overridden,selection_track:selection_track||null,track_override:!!trackOverride};
  }
  return {status:'unsupported',explanation:'Agent尚未连接，请使用手动工具编辑。',planner:'off'};
}

export function configuredPlanner(){
  if(isPreview())return null;
  if(process.env.MUSIC_AGENT_PLANNER==='codex')return createCodexPlanner();
  if(process.env.MUSIC_AGENT_PLANNER==='off')return null;
  const key=process.env.MUSIC_AGENT_LLM_API_KEY,base=process.env.MUSIC_AGENT_LLM_BASE_URL,model=process.env.MUSIC_AGENT_LLM_MODEL;
  if(!base||!model)return null;
  return async({systemPrompt,tools,context})=>{
    const response=await fetch(`${base.replace(/\/$/,'')}/chat/completions`,{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(60000),headers:{...(key?{Authorization:`Bearer ${key}`} :{}),'Content-Type':'application/json'},
      body:JSON.stringify({model,messages:[{role:'system',content:systemPrompt},{role:'user',content:JSON.stringify(context)}],
        tools:tools.map(t=>({type:'function',function:{name:t.name,description:t.description,parameters:t.parameters}})),tool_choice:'auto',parallel_tool_calls:false})
    });
    if(!response.ok)throw new Error(`语言模型请求失败（HTTP ${response.status}）`);
    const data=await response.json(),message=data.choices?.[0]?.message,calls=message?.tool_calls;
    if(calls?.length>1)throw new Error('当前一次只接受一个工具调用');
    return calls?.length?{call:{tool:calls[0].function.name,arguments:JSON.parse(calls[0].function.arguments)},message:message?.content}:{message:message?.content};
  };
}
