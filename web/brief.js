import { briefValue } from './brief_contract.js';
export function initBrief({api}){
  const $=id=>document.getElementById(id);
  const fields={purpose:'用途与受众',theme:'主题与故事',style:'风格',mood:'情绪与发展',instruments:'配器',vocal:'演唱方式',song_plan:'歌曲计划（时长、节奏、调性、段落）',preserve:'希望保留',avoid:'避免内容'};
  const panel=document.createElement('section');panel.className='creative-brief';
  panel.innerHTML=`<div id="brief-welcome"><h3>先说说，你想做一首怎样的歌？</h3><p class="hint">一个故事、一种心情，或一句突然想到的话都可以。接下来一起把方向聊清楚。</p></div><p id="brief-preview-note" class="hint" hidden>预览引导 · 使用示例流程，不调用真实 Agent，也不会生成歌曲。</p><div id="brief-history" class="brief-history" aria-live="polite"></div><label id="brief-inspiration-label"><span id="brief-input-label">你的想法</span><textarea id="brief-inspiration" rows="4" maxlength="3000" placeholder="比如：想写一首毕业告别的歌，前半温柔，最后大家一起唱……"></textarea></label><div class="edit-actions"><button id="brief-chat" type="button">开始聊聊</button><button id="brief-new" type="button" class="text-button" hidden>重新开始</button></div><p id="brief-status" class="hint" role="status"></p><section id="brief-review" hidden><div class="section-head"><h3>这首歌的创作信息卡</h3><button id="brief-edit" type="button" class="secondary">编辑信息卡</button></div><p class="hint">先看看整体方向。确认后再生成；想调整细节，可以直接编辑或继续对话。</p><dl id="brief-summary" class="brief-summary"></dl><div id="brief-edit-fields" hidden><div id="brief-fields" class="brief-fields"></div></div><div class="edit-actions"><button id="brief-save" type="button" class="secondary">保存信息卡</button></div></section>`;
  for(const [key,label] of Object.entries(fields)){
    const l=document.createElement('label');l.textContent=label;const input=document.createElement('textarea');input.id=`brief-${key}`;input.rows=key==='song_plan'?3:2;input.maxLength=1000;l.append(input);panel.querySelector('#brief-fields').append(l);
  }
  $('generate-fields').prepend(panel);
  const promptLabel=$('prompt').closest('label');const lyricLabel=$('input-lyric-label');
  const advanced=document.createElement('details');advanced.id='brief-advanced';advanced.innerHTML='<summary>模型提示词与歌词</summary>';
  $('brief-review').append(advanced);advanced.append(promptLabel);
  const lyricAnchor=document.createComment('upload lyric position');lyricLabel.before(lyricAnchor);
  const confirmLabel=document.createElement('label');confirmLabel.className='checkbox-label';confirmLabel.innerHTML='<input id="brief-confirm" type="checkbox">确认这张信息卡，并同意消耗 API 余额生成一首';
  $('start-create').before(confirmLabel);
  const destinationLabel=$('destination-project').closest('label');const aside=$('create-view').querySelector('aside');
  const resume=document.createElement('button');resume.type='button';resume.id='brief-resume';resume.className='text-button';resume.textContent='继续上次的创作';resume.hidden=true;$('brief-chat').after(resume);
  const accept=document.createElement('button');accept.type='button';accept.id='brief-accept';accept.textContent='确认信息卡';$('brief-edit').before(accept);
  const connect=document.createElement('button');connect.type='button';connect.className='secondary';connect.id='brief-connect';connect.textContent='配置音频生成 API';connect.hidden=true;$('start-create').after(connect);connect.onclick=()=>$('connection-settings').click();
  let draft=null,restorable=null,busy=false,editing=false,accepted=false,currentMode='upload',connections=null;
  const post=(url,data)=>api(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  const card=()=>Object.fromEntries([...Object.keys(fields).map(k=>[k,$(`brief-${k}`).value]),['prompt',$('prompt').value],['lyric',$('input-lyric').value]]);
  const reviewing=()=>draft&&(draft.stage==='review'||(!draft.stage&&Object.values(draft.card||{}).some(Boolean)));
  function visibility(){
    const generate=currentMode==='generate',review=!!reviewing();
    $('brief-review').hidden=!review;$('brief-edit-fields').hidden=!editing;
    $('brief-edit').textContent=editing?'完成编辑':'编辑信息卡';
    $('brief-new').hidden=!draft?.messages?.length&&!review;
    resume.hidden=!restorable||!!draft;
    $('brief-chat').textContent=busy?'正在回复…':review?'继续调整':draft?.messages?.length?'发送补充':'开始聊聊';
    $('brief-input-label').textContent=review?'还想调整什么？':draft?.messages?.length?'补充你的想法':'你的想法';
    $('brief-welcome').hidden=!!draft?.messages?.length;
    $('brief-preview-note').hidden=!connections?.preview;
    accept.disabled=busy||accepted;accept.textContent=accepted?'已确认方向':'确认信息卡';
    connect.hidden=!generate||!review||!accepted||!!connections?.generation_configured;
    confirmLabel.hidden=!generate||!review||!accepted||!connections?.generation_configured;$('start-create').hidden=generate&&(!review||!accepted);
    destinationLabel.hidden=generate&&(!review||!accepted);
    $('project-name-label').hidden=generate&&(!review||!accepted)||!!$('destination-project').value;
    $('project-name').required=(!generate||review&&accepted)&&!$('destination-project').value;
    if(generate){if(lyricLabel.parentElement!==advanced)advanced.append(lyricLabel);lyricLabel.hidden=false;}
    else {if(lyricLabel.previousSibling!==lyricAnchor)lyricAnchor.after(lyricLabel);lyricLabel.hidden=$('instrumental').checked;}
    if(aside)aside.hidden=generate&&(!review||!accepted);
    $('create-view').classList.toggle('brief-flow',generate);
    $('create-view').classList.toggle('brief-collecting',generate&&!review);
    $('start-create').disabled=generate&&!connections?.generation_configured;
  }
  function summary(){
    $('brief-summary').replaceChildren();
    for(const [key,label] of Object.entries(fields)){
      const dt=document.createElement('dt');dt.textContent=label;const dd=document.createElement('dd');dd.textContent=briefValue($(`brief-${key}`).value);$('brief-summary').append(dt,dd);
    }
  }
  function render(){
    for(const [k,v] of Object.entries(draft?.card||{})){const input=$(k==='prompt'?'prompt':k==='lyric'?'input-lyric':`brief-${k}`);if(input)input.value=v;}
    accepted=false;$('brief-confirm').checked=false;$('brief-history').replaceChildren();
    for(const m of draft?.messages||[]){const p=document.createElement('p');p.className=`brief-message ${m.role}`;p.textContent=`${m.role==='user'?'你':'Agent'}：${m.text}`;$('brief-history').append(p);}
    $('brief-history').scrollTop=$('brief-history').scrollHeight;summary();visibility();
  }
  async function save(){draft=await post('/api/brief',{id:draft?.id,revision:draft?.revision,card:card()});localStorage.setItem('music-agent-brief',draft.id);return draft;}
  function setBusy(value){busy=value;$('brief-chat').disabled=value;$('brief-new').disabled=value;$('brief-save').disabled=value;$('brief-edit').disabled=value;$('brief-inspiration').disabled=value;$('brief-edit-fields').inert=value;visibility();}
  const ready=(async()=>{const id=localStorage.getItem('music-agent-brief');if(!id){visibility();return;}setBusy(true);try{restorable=await api(`/api/brief?id=${encodeURIComponent(id)}`);visibility();}catch(error){$('brief-status').textContent=`草稿未恢复：${error.message}`;}finally{setBusy(false);}})();
  resume.onclick=()=>{if(busy)return;draft=restorable;restorable=null;render();$('brief-status').textContent=reviewing()?'已恢复上次信息卡，未决定的部分显示为待定。':'已恢复上次对话，请继续补充。';};
  for(const input of [...panel.querySelectorAll('textarea'),$('prompt'),$('input-lyric')])input.addEventListener('input',()=>{accepted=false;$('brief-confirm').checked=false;summary();visibility();});
  async function action(fn){if(busy)return;setBusy(true);try{await fn();}catch(error){$('brief-status').textContent=error.message;}finally{setBusy(false);}}
  $('brief-edit').onclick=()=>{editing=!editing;if(!editing)summary();visibility();};
  accept.onclick=()=>action(async()=>{await save();accepted=true;editing=false;visibility();$('brief-status').textContent=connections?.generation_configured?'方向已确认。请选择保存项目，确认费用后生成。':connections?.preview?'方向已确认。预览不会生成歌曲，可在连接设置中补充音频 API。':'方向已确认。当前未配置音频 API，可以先保存卡片，之后在连接设置中补充。';});
  $('brief-save').onclick=()=>action(async()=>{await save();$('brief-status').textContent='信息卡已保存。生成前请确认方向。';});
  $('brief-chat').onclick=()=>action(async()=>{
    const instruction=$('brief-inspiration').value.trim();if(!instruction)throw new Error('先写下一点想法吧');
    await save();$('brief-status').textContent=connections?.preview?'正在整理预览引导…':'Agent 正在回复…';
    draft=await post('/api/brief/chat',{id:draft.id,revision:draft.revision,instruction});editing=false;render();$('brief-inspiration').value='';$('brief-status').textContent=reviewing()?'信息卡已整理好，未决定的部分标为待定；可以先确认方向或继续编辑。':'回答上面的问题即可，没决定的部分可以先标为待定。';if(reviewing())$('brief-review').scrollIntoView({behavior:'smooth',block:'start'});
  });
  $('brief-new').onclick=()=>{
    if(!confirm('开始一个新的想法？已保存的卡片仍保留在本机。'))return;
    draft={stage:'collecting',card:Object.fromEntries([...Object.keys(fields),'prompt','lyric'].map(k=>[k,''])),messages:[]};localStorage.removeItem('music-agent-brief');editing=false;render();draft=null;$('brief-inspiration').value='';$('brief-status').textContent='';visibility();
  };
  return {ready,mode(mode){currentMode=mode;visibility();},connections(value){connections=value;$('brief-confirm').checked=false;visibility();},async confirmation(){await ready;if(busy)throw new Error('请等待本轮对话完成');if(!reviewing()||!accepted||!$('brief-confirm').checked)throw new Error('请先查看并确认信息卡及费用');const saved=await save();return {brief_id:saved.id,brief_revision:saved.revision,confirm_brief:true};}};
}
