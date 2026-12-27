let onboarded=false;
export const isPreview=()=>process.env.MUSIC_AGENT_PREVIEW==='1';
export const generationConfigured=()=>!isPreview()&&!!process.env.YINCHAO_API_KEY;
export function serviceUrl(value,label){
  let url;try{url=new URL(value);}catch{throw new Error(`${label}地址无效`);}
  const local=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  if(url.protocol!=='https:'&&!(url.protocol==='http:'&&local))throw new Error(`${label}请使用 HTTPS，本机服务可用 HTTP`);
  if(url.username||url.password||url.search||url.hash)throw new Error(`${label}地址不能包含凭据、查询参数或片段`);
  return url.href.replace(/\/$/,'');
}
export function connectionStatus(){
  return {onboarded,preview:isPreview(),generation_configured:generationConfigured(),audio:{provider:'yinchao',model:'v4.5',base_url:process.env.YINCHAO_BASE_URL||'https://open.yinchaoyongxian.com',key_set:!!process.env.YINCHAO_API_KEY},agent:{mode:process.env.MUSIC_AGENT_PLANNER==='codex'?'codex':process.env.MUSIC_AGENT_PLANNER==='off'?'off':process.env.MUSIC_AGENT_LLM_BASE_URL?'api':'off',base_url:process.env.MUSIC_AGENT_LLM_BASE_URL||'',model:process.env.MUSIC_AGENT_LLM_MODEL||'',key_set:!!process.env.MUSIC_AGENT_LLM_API_KEY}};
}
function secret(value,label){if(typeof value!=='string'||value.length>4096||/[\r\n\0]/.test(value))throw new Error(`${label}格式无效`);return value.trim();}
export function configureConnections(data){
  if(data.action==='preview'){process.env.MUSIC_AGENT_PREVIEW='1';onboarded=true;return connectionStatus();}
  if(data.action!=='configure')throw new Error('无效配置操作');
  const audio=data.audio||{},agent=data.agent||{};
  const audioUrl=serviceUrl(audio.base_url||'https://open.yinchaoyongxian.com','音频 API');
  const audioKey=secret(audio.api_key||'','音频 API Key');
  if(audioUrl!==(process.env.YINCHAO_BASE_URL||'https://open.yinchaoyongxian.com')&&!audioKey&&process.env.YINCHAO_API_KEY)throw new Error('更换音频 API 地址时请重新输入对应 Key');
  if(!['codex','api','off'].includes(agent.mode))throw new Error('请选择 Agent 连接方式');
  let agentUrl,agentKey,model;
  if(agent.mode==='api'){
    agentUrl=serviceUrl(agent.base_url,'Agent API');agentKey=secret(agent.api_key||'','Agent API Key');
    model=secret(agent.model||'','Agent 模型');if(!model||model.length>200)throw new Error('请填写 Agent 模型名称');
    if(agentUrl!==process.env.MUSIC_AGENT_LLM_BASE_URL&&!agentKey&&process.env.MUSIC_AGENT_LLM_API_KEY)throw new Error('更换 Agent API 地址时请重新输入对应 Key');
    // Local OpenAI-compatible deployments may not require authentication.
    if(!agentKey&&!process.env.MUSIC_AGENT_LLM_API_KEY&&!['localhost','127.0.0.1','[::1]'].includes(new URL(agentUrl).hostname))throw new Error('请填写 Agent API Key');
  }
  // Validate the whole request before applying changes. Keys remain in this process only.
  process.env.YINCHAO_BASE_URL=audioUrl;
  if(audio.clear_key===true)delete process.env.YINCHAO_API_KEY;
  if(audioKey)process.env.YINCHAO_API_KEY=audioKey;
  process.env.MUSIC_AGENT_PLANNER=agent.mode;
  if(agent.mode==='api'){
    process.env.MUSIC_AGENT_LLM_BASE_URL=agentUrl;process.env.MUSIC_AGENT_LLM_MODEL=model;
    if(agentKey)process.env.MUSIC_AGENT_LLM_API_KEY=agentKey;
  }
  process.env.MUSIC_AGENT_PREVIEW='0';onboarded=true;return connectionStatus();
}
