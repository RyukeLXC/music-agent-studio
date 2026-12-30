import { briefText } from './brief_contract.js';
export function initBrief({api}){
  const $=id=>document.getElementById(id);
  const panel=document.createElement('section');panel.className='creative-brief';
  panel.innerHTML=`<div id="brief-welcome"><h3>先说说，你想做一首怎样的歌？</h3><p class="hint">一个故事、一种心情，或一句突然想到的话都可以。接下来一起把方向聊清楚。</p></div><p id="brief-preview-note" class="hint" hidden>预览引导 · 使用示例流程，不调用真实 Agent，也不会生成歌曲。</p><div id="brief-history" class="brief-history" aria-live="polite"></div><label><span id="brief-input-label">你的想法</span><textarea id="brief-inspiration" rows="4" maxlength="3000" placeholder="比如：想写一首毕业告别的歌，前半温柔，最后大家一起唱……"></textarea></label><div class="edit-actions"><button id="brief-chat" type="button">开始聊聊</button><button id="brief-resume" type="button" class="text-button" hidden>继续上次的创作</button><button id="brief-new" type="button" class="text-button" hidden>重新开始</button></div><p id="brief-status" class="hint" role="status"></p><section id="brief-review" hidden><h3>这轮整理的提示词与歌词</h3><p class="hint">可以继续对话调整，也可以直接编辑。复制到其他平台，或检查内容与费用后在这里生成。</p><div id="brief-output"></div><div class="edit-actions brief-footer"><button id="brief-save" type="button" class="secondary">保存草稿</button><div class="brief-copy-actions"><button id="brief-copy-prompt" type="button" class="secondary">复制完整提示词</button><button id="brief-copy-lyric" type="button" class="secondary" hidden>复制歌词</button></div></div><p id="brief-copy-status" class="hint" role="status"></p></section>`;
  $('generate-fields').prepend(panel);
  const typing=document.createElement('div');typing.id='brief-replying';typing.className='agent-typing';typing.setAttribute('role','status');
  typing.innerHTML='<div class="replying-heading"><span class="reply-dots" aria-hidden="true"><span></span><span></span><span></span></span><strong>Agent 正在回复…</strong></div><p>正在结合前面的对话整理提示词与歌词，请稍候。</p>';
  const promptLabel=$('prompt').closest('label'),lyricLabel=$('input-lyric-label');
  $('brief-output').append(promptLabel);
  const lyricAnchor=document.createComment('upload lyric position');lyricLabel.before(lyricAnchor);
  const confirmLabel=document.createElement('label');confirmLabel.className='checkbox-label';
  confirmLabel.innerHTML='<input id="brief-confirm" type="checkbox">已检查提示词与歌词，同意消耗 API 余额生成一首';
  $('start-create').before(confirmLabel);
  const destinationLabel=$('destination-project').closest('label'),aside=$('create-view').querySelector('aside');
  const connect=document.createElement('button');connect.type='button';connect.className='secondary';connect.textContent='配置音频生成 API';connect.hidden=true;
  const generationActions=document.createElement('div');generationActions.className='edit-actions generation-actions';
  $('start-create').before(generationActions);generationActions.append($('start-create'),connect);
  connect.onclick=()=>$('connection-settings').click();
  let draft=null,restorable=null,busy=false,pendingMessage=null,replying=false,currentMode='upload',connections=null;
  const post=(url,data)=>api(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  const card=()=>({prompt:$('prompt').value,lyric:$('input-lyric').value});
  const reviewing=()=>!!draft&&(draft.stage==='review'||(!draft.stage&&Object.values(draft.card||{}).some(Boolean)));
  function visibility(){
    const generate=currentMode==='generate',review=reviewing();
    $('brief-review').hidden=!review;
    $('brief-copy-prompt').disabled=busy||!$('prompt').value.trim();
    $('brief-copy-lyric').hidden=!$('input-lyric').value.trim();$('brief-copy-lyric').disabled=busy;
    $('brief-new').hidden=!draft?.messages?.length&&!review;
    $('brief-resume').hidden=!restorable||!!draft;
    $('brief-chat').textContent=replying?'Agent 正在回复…':busy?'处理中…':review?'继续调整':draft?.messages?.length?'发送补充':'开始聊聊';
    $('brief-input-label').textContent=review?'还想调整什么？':draft?.messages?.length?'补充你的想法':'你的想法';
    $('brief-welcome').hidden=!!draft?.messages?.length||replying;
    $('brief-preview-note').hidden=!connections?.preview;
    connect.hidden=!generate||!review||!!connections?.generation_configured;
    confirmLabel.hidden=!generate||!review||!connections?.generation_configured;
    $('start-create').hidden=generate&&!review;
    destinationLabel.hidden=generate&&!review;
    $('project-name-label').hidden=(generate&&!review)||!!$('destination-project').value;
    $('project-name').required=(!generate||review)&&!$('destination-project').value;
    if(generate){if(lyricLabel.parentElement!==$('brief-output'))$('brief-output').append(lyricLabel);lyricLabel.hidden=false;}
    else{if(lyricLabel.previousSibling!==lyricAnchor)lyricAnchor.after(lyricLabel);lyricLabel.hidden=$('instrumental').checked;}
    if(aside)aside.hidden=generate&&!review;
    $('create-view').classList.toggle('brief-flow',generate);
    $('create-view').classList.toggle('brief-collecting',generate&&!review);
    $('start-create').disabled=busy||generate&&(!connections?.generation_configured||!$('prompt').value.trim());
  }
  function renderHistory(){
    const history=$('brief-history');history.replaceChildren();history.setAttribute('aria-busy',String(replying));
    const messages=[...(draft?.messages||[]),...(pendingMessage===null?[]:[{role:'user',text:pendingMessage}])];
    for(const m of messages){const p=document.createElement('p');p.className=`brief-message ${m.role}`;p.textContent=`${m.role==='user'?'你':'Agent'}：${m.text}`;history.append(p);}
    if(replying)history.append(typing);
    history.scrollTop=history.scrollHeight;
  }
  function render(){
    // Flatten older saved fields once, so editing the full prompt never duplicates them.
    const text=briefText(draft?.card);$('prompt').value=text.prompt;$('input-lyric').value=text.lyric;
    $('brief-confirm').checked=false;$('brief-copy-status').textContent='';renderHistory();visibility();
  }
  async function save(){draft=await post('/api/brief',{id:draft?.id,revision:draft?.revision,card:card()});localStorage.setItem('music-agent-brief',draft.id);return draft;}
  function setBusy(value){busy=value;for(const id of ['brief-chat','brief-new','brief-resume','brief-save','brief-inspiration','prompt','input-lyric'])$(id).disabled=value;visibility();}
  const ready=(async()=>{const id=localStorage.getItem('music-agent-brief');if(!id){visibility();return;}setBusy(true);try{restorable=await api(`/api/brief?id=${encodeURIComponent(id)}`);}catch(error){$('brief-status').textContent=`草稿未恢复：${error.message}`;}finally{setBusy(false);}})();
  $('brief-resume').onclick=()=>{if(busy)return;draft=restorable;restorable=null;render();$('brief-status').textContent=reviewing()?'已恢复上次的提示词与歌词，可以继续对话调整。':'已恢复上次对话，请继续补充。';};
  for(const input of [$('prompt'),$('input-lyric')])input.addEventListener('input',()=>{$('brief-confirm').checked=false;$('brief-copy-status').textContent='';visibility();});
  async function action(fn){if(busy)return;setBusy(true);try{await fn();}catch(error){$('brief-status').textContent=error.message;}finally{setBusy(false);}}
  $('brief-save').onclick=()=>action(async()=>{await save();$('brief-status').textContent='提示词与歌词草稿已保存。';});
  async function copyText(kind){
    const text=card()[kind];if(!text.trim())return;
    try{if(!navigator.clipboard?.writeText)throw new Error('clipboard unavailable');await navigator.clipboard.writeText(text);$('brief-copy-status').textContent=kind==='prompt'?'完整提示词已复制':'歌词已复制';}
    catch{$('brief-copy-status').textContent='复制失败，请检查浏览器剪贴板权限，或手动选择内容复制。';}
  }
  $('brief-copy-prompt').onclick=()=>copyText('prompt');$('brief-copy-lyric').onclick=()=>copyText('lyric');
  $('brief-chat').onclick=()=>action(async()=>{
    const instruction=$('brief-inspiration').value.trim();if(!instruction)throw new Error('先写下一点想法吧');
    pendingMessage=instruction;replying=true;$('brief-inspiration').value='';$('brief-status').textContent='';$('brief-confirm').checked=false;
    renderHistory();visibility();
    try{
      await save();
      draft=await post('/api/brief/chat',{id:draft.id,revision:draft.revision,instruction});
      pendingMessage=null;replying=false;render();
    }catch(error){$('brief-inspiration').value=instruction;throw error;}
    finally{pendingMessage=null;replying=false;renderHistory();visibility();}
    $('brief-status').textContent=reviewing()?'提示词与歌词已更新，可以继续对话、直接编辑或复制。':'回答上面的问题即可，没决定的部分可以先留空。';
    if(reviewing())$('brief-review').scrollIntoView({behavior:'smooth',block:'start'});
  });
  $('brief-new').onclick=()=>{
    if(!confirm('开始一个新的想法？已保存的草稿仍保留在本机。'))return;
    draft=null;restorable=null;localStorage.removeItem('music-agent-brief');render();$('brief-inspiration').value='';$('brief-status').textContent='';visibility();
  };
  return {ready,mode(mode){currentMode=mode;visibility();},connections(value){connections=value;$('brief-confirm').checked=false;visibility();},async confirmation(){await ready;if(busy)throw new Error('请等待本轮对话完成');if(!reviewing()||!$('brief-confirm').checked)throw new Error('请先检查提示词与歌词，并确认费用');const saved=await save();return {brief_id:saved.id,brief_revision:saved.revision,confirm_brief:true};}};
}
