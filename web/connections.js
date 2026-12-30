export function initConnections({api,onChanged}){
  const dialog=document.createElement('dialog');dialog.id='connections-dialog';dialog.className='connections-dialog';
  dialog.innerHTML=`<form id="connections-form"><span class="eyebrow">WELCOME TO MUSIC WORKSPACE</span><h2>连接你的创作工具</h2><p>接入自己的音频生成 API 和 Agent，也可以先跳过，看看作品试听、编辑和创作流程。</p>
    <fieldset><legend>音频生成 API</legend><p class="hint">当前适配音潮 v4.5 协议。兼容此协议的服务可更换 API 地址与 Key；其他协议需要适配器。</p><label>音潮 API Key<input id="setup-audio-key" type="password" autocomplete="off" placeholder="输入自己的 API Key；可暂时留空"></label><p id="setup-audio-state" class="hint"></p><details><summary>API 地址</summary><label>音潮协议服务地址<input id="setup-audio-url" type="url" value="https://open.yinchaoyongxian.com"></label></details></fieldset>
    <fieldset><legend>Agent 连接方式</legend><label>选择已部署的 Agent<select id="setup-agent-mode"><option value="codex">本机 Codex CLI（使用本机登录）</option><option value="api">兼容 OpenAI 的 API／本地部署</option><option value="off">暂不连接 Agent</option></select></label><p id="setup-codex-note" class="hint">需在本机安装 Codex CLI 并完成登录。</p><div id="setup-agent-api" hidden><label>Agent Base URL<input id="setup-agent-url" type="url" placeholder="https://你的服务/v1 或 http://127.0.0.1:8000/v1"></label><label>模型名称<input id="setup-agent-model" type="text" maxlength="200" placeholder="填写部署的模型 ID"></label><label>Agent API Key<input id="setup-agent-key" type="password" autocomplete="off" placeholder="本地无鉴权服务可留空"></label><p id="setup-agent-state" class="hint"></p></div></fieldset>
    <p class="hint">密钥只用于本机服务端，本次运行有效；重启后需重新填写。保存不会提交生歌任务。</p><p id="setup-error" class="form-error" role="alert"></p><div class="edit-actions"><button type="submit" id="setup-save">保存并进入工作台</button><button type="button" id="setup-skip" class="secondary">跳过，先预览</button><button type="button" id="setup-cancel" class="text-button" hidden>返回</button></div></form>`;
  document.body.append(dialog);
  const $=id=>document.getElementById(id);let state=null;
  const button=document.createElement('button');button.id='connection-settings';button.className='secondary';button.textContent='连接设置';document.querySelector('.header-actions').append(button);
  const badge=document.createElement('span');badge.id='connection-badge';badge.className='hint';button.before(badge);
  const post=data=>api('/api/connections',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  function mode(){const apiMode=$('setup-agent-mode').value==='api';$('setup-agent-api').hidden=!apiMode;$('setup-codex-note').hidden=$('setup-agent-mode').value!=='codex';for(const id of ['setup-agent-url','setup-agent-model','setup-agent-key'])$(id).disabled=!apiMode;$('setup-agent-url').required=apiMode;$('setup-agent-model').required=apiMode;}
  function render(){
    $('setup-audio-url').value=state.audio.base_url;$('setup-agent-mode').value=state.agent.mode;
    $('setup-agent-url').value=state.agent.base_url;$('setup-agent-model').value=state.agent.model;
    $('setup-audio-state').textContent=state.audio.key_set?'本次服务已有 Key，留空可沿用。':'未配置时可以预览，不能生成歌曲。';
    $('setup-agent-state').textContent=state.agent.key_set?'本次服务已有 Key，留空可沿用。':'';
    $('setup-cancel').hidden=!state.onboarded;
    badge.textContent=state.preview?'预览模式':state.generation_configured?'生成 API 已配置':'生成 API 待配置';mode();
  }
  async function open(){try{state=await api('/api/connections');render();$('setup-error').textContent='';dialog.showModal();}catch(error){badge.textContent=error.message;}}
  button.onclick=open;$('setup-agent-mode').onchange=mode;
  dialog.addEventListener('cancel',event=>{if(!state?.onboarded)event.preventDefault();});
  $('setup-cancel').onclick=()=>dialog.close();
  async function apply(data){
    $('setup-save').disabled=true;$('setup-skip').disabled=true;$('setup-error').textContent='';
    try{state=await post(data);$('setup-audio-key').value='';$('setup-agent-key').value='';render();dialog.close();await onChanged(state);}
    catch(error){$('setup-error').textContent=error.message;}
    finally{$('setup-save').disabled=false;$('setup-skip').disabled=false;}
  }
  $('connections-form').onsubmit=event=>{event.preventDefault();void apply({action:'configure',audio:{base_url:$('setup-audio-url').value,api_key:$('setup-audio-key').value},agent:{mode:$('setup-agent-mode').value,base_url:$('setup-agent-url').value,model:$('setup-agent-model').value,api_key:$('setup-agent-key').value}});};
  $('setup-skip').onclick=()=>apply({action:'preview'});
  const ready=(async()=>{state=await api('/api/connections');render();await onChanged(state);if(!state.onboarded)dialog.showModal();})();
  return {ready,open,get state(){return state;}};
}
