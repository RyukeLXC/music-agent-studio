export function initEditor({api,getContext,openVersion,refreshLibrary,pauseMain}){
  const section=document.createElement('section');section.className='panel editor-panel';
  section.innerHTML=`<div class="section-head"><h3>修改歌曲</h3><span class="pill">每次另存新版本</span></div>
    <div class="edit-mode-tabs" role="tablist" aria-label="编辑方式">
      <button id="mode-agent-edit" role="tab" aria-selected="true" class="secondary active">Agent 按意见修改</button>
      <button id="mode-manual-edit" role="tab" aria-selected="false" class="secondary">手动工具编辑</button>
    </div>
    <div id="manual-edit-panel" role="tabpanel" aria-labelledby="mode-manual-edit" hidden>
      <p class="hint">你选择工具和参数，直接应用到上方选区。此方式不调用 Agent。</p>
      <label>编辑工具<select id="edit-tool"><option value="audio_gain">音轨音量</option><option value="audio_fade">淡入 / 淡出</option><option value="audio_cut">移除选区与交叉淡化</option><option value="audio_eq">单频段 EQ</option></select></label>
      <p id="tool-description" class="tool-description"></p>
      <div class="edit-fields"><label>目标音轨<select id="edit-track"><option value="vocals">人声</option><option value="mix">混音</option><option value="drums">鼓</option><option value="bass">贝斯</option><option value="other">其他乐器</option></select></label>
      <label data-field="gain">增益 / dB<input id="edit-gain" type="number" min="-24" max="12" step="0.5" value="-3"></label>
      <label data-field="fade">方向<select id="edit-direction"><option value="out">淡出</option><option value="in">淡入</option></select></label>
      <label data-field="eq">中心频率 / Hz<input id="edit-frequency" type="number" value="3000" min="30" max="16000"></label>
      <label data-field="eq">Q<input id="edit-q" type="number" value="1" min="0.2" max="10" step="0.1"></label>
      <label data-field="edge">边缘过渡 / ms<input id="edit-edge" type="number" value="20" min="0" max="500"></label>
      <label data-field="cut">交叉淡化 / ms<input id="edit-crossfade" type="number" value="20" min="0" max="200"></label></div>
      <div class="edit-actions"><button id="manual-apply">应用工具，保存新版本</button></div>
    </div>
    <div id="agent-edit-panel" role="tabpanel" aria-labelledby="mode-agent-edit">
      <div class="agent-flow-guide"><strong>先聊需求，再决定是否修改</strong><ol><li>可以先分析音频获取提示，也可以直接说想改什么。</li><li>信息足够后，下方会出现“可执行的修改建议”。</li><li>你确认后只修改一次，保存为新版本；聊天和分析不会修改音频。</li></ol><a href="#agent-suggestion" id="jump-to-suggestion">查看下方建议区域 ↓</a></div>
      <div class="chat-session-toolbar"><label>对话分类<select id="chat-session-filter"><option value="active">进行中</option><option value="archived">已归档</option><option value="deleted">回收站</option></select></label><label class="session-picker">对话窗口<select id="chat-session-select" aria-label="对话窗口"></select></label><button id="new-chat-session" class="secondary">＋ 新建对话</button><button id="archive-chat-session" class="secondary">归档</button><button id="restore-chat-session" class="secondary" hidden>恢复</button><button id="delete-chat-session" class="text-button">删除</button></div>
      <p id="chat-session-notice" class="hint"></p>
      <div id="agent-chat-log" class="agent-chat-log" role="log" aria-label="音乐编辑对话" aria-live="polite" hidden></div>
      <div class="agent-composer"><div class="composer-heading"><span>告诉 Agent 你的需求</span><button type="button" id="analysis-prompt" class="analysis-prompt">先分析音频并给我建议 ↙</button></div><div id="agent-request-slot"></div><div id="agent-range-context" class="agent-range-context"></div>
      <div class="edit-actions"><button id="agent-plan">发送给 Agent</button><button id="save-edit" class="secondary">仅保存意见</button></div>
      <div id="agent-examples" class="agent-examples" aria-label="可填入的示例"></div>
      <details class="tool-preference"><summary>指定工具偏好（可选）</summary><label>工具<select id="agent-preferred-tool"><option value="">由 Agent 选择工具</option><option value="audio_gain">优先调整音量</option><option value="audio_fade">优先淡入 / 淡出</option><option value="audio_cut">优先裁切</option><option value="audio_eq">优先 EQ</option></select></label><p class="hint">不选时由 Agent 推荐；手动面板参数不会带入对话。</p></details>
      <p id="edit-status" class="hint"></p></div>
      <div id="agent-suggestion" class="agent-suggestion suggestion-empty" aria-live="polite"><h4 id="suggestion-title">可执行的修改建议</h4><p id="suggestion-summary">暂时还没有建议</p><p id="suggestion-explanation" class="hint">发送需求并补充必要信息后，Agent会在这里给出建议。你可以选择是否执行；聊天和获取建议不会直接修改音频。</p>
        <label id="suggestion-history-label" hidden>本对话的修改建议<select id="suggestion-history" aria-label="本对话的修改建议"></select></label>
        <p id="suggestion-provenance" class="hint"></p><button id="suggestion-open-result" type="button" class="secondary" hidden>打开对应版本</button>
        <button id="execute-edit" disabled>按这个建议修改</button>
        <details id="suggestion-data" hidden><summary>查看工具调用数据</summary><pre id="edit-plan" class="edit-plan"></pre></details>
        <div id="suggestion-copy-actions" class="edit-actions brief-footer" hidden><div class="brief-copy-actions"><button id="suggestion-copy-prompt" type="button" class="secondary">复制完整提示词</button><button id="suggestion-copy-lyric" type="button" class="secondary" hidden>复制歌词</button></div></div>
        <p id="suggestion-copy-status" class="hint" role="status"></p>
      </div>
    </div>
    <details class="edit-help"><summary>这些工具能修改什么？</summary><ul>
      <li>音量：调整人声或乐器的大小，不能改变唱法与旋律。</li>
      <li>淡入 / 淡出：让选区逐渐变响或变轻，适合开头、结尾。</li>
      <li>裁切：删除选区并衔接两侧，后段时间会前移，歌词时间需重新校正。</li>
      <li>EQ：增强或减弱某个频段；提亮音色等需求可先让 Agent 推荐参数。</li>
      <li>改歌词、换旋律：需要生成编辑模型，目前尚未接入局部重生成。</li>
    </ul><p class="hint">分离音轨可能有串音。Agent目前读取文字、选区和歌词时间信息，不直接听音频。</p></details>
    <p id="edit-result" class="hint" role="status"></p>
    <div id="edit-comparison" hidden><h3>新旧版本试听</h3><p id="compare-note" class="hint"></p>
      <audio id="compare-player" controls preload="metadata"></audio>
      <div class="edit-actions"><button id="compare-a" class="secondary">A · 修改前</button><button id="compare-b" class="secondary">B · 修改后</button><button id="undo-edit" class="secondary">撤销 · 返回父版本</button></div>
    </div>`;
  document.querySelector('#workspace-view .columns').before(section);
  const oldInstruction=document.getElementById('instruction'),oldSection=oldInstruction.closest('section');
  const oldSave=document.querySelector('#workspace-view .columns #save-edit');
  const label=document.createElement('label');label.append(oldInstruction);
  oldInstruction.setAttribute('aria-label','告诉 Agent 你的需求');oldInstruction.rows=5;oldInstruction.placeholder='描述你想改的内容，或先分析音频获取建议。\n也可以在这里回答 Agent 的问题。\nCtrl+Enter 发送。';
  section.querySelector('#agent-request-slot').append(label);oldSave?.remove();oldSection.remove();
  const $=id=>document.getElementById(id),audio=$('compare-player');
  const typing=document.createElement('div');typing.id='agent-replying';typing.className='agent-typing';typing.hidden=true;typing.setAttribute('role','status');
  typing.innerHTML='<div class="replying-heading"><span class="reply-dots" aria-hidden="true"><span></span><span></span><span></span></span><strong>Agent 正在回复…</strong></div><p>正在结合前面的对话整理需求，请稍候。回复后可继续补充，音频尚未修改。</p>';
  let plan=null,context=null,busy=false,side='B',metadata=null,comparisonToken=0,caps=null,conversationEpoch=0;
  let chat={messages:[]},exampleTexts=[];
  const selectedSuggestions=new Map(),latestSuggestions=new Map();
  const versionName=id=>chat.versions?.find(v=>v.id===id)?.label||id;
  function suggestionState(p){
    const state=p.provenance?.state;
    return state==='generated'?(p.call?.tool==='music_generate'?'已生成':'已执行'):state==='failed'?'处理失败':state==='interrupted'?'处理中断':p.provenance?.result_version?'候选版本待完成':p.call?.tool==='music_generate'?'未生成':'未执行';
  }
  const drafts=new Map();
  const draftKey=()=>chat.session_id||context?.runId;
  const setResult=text=>$('edit-result').textContent=text;
  const file=(run,relative)=>`/api/file?run=${encodeURIComponent(run)}&path=${encodeURIComponent(relative)}`;
  const post=(url,data)=>api(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  const suggestionText=()=>{
    const args=plan?.call?.tool==='music_generate'?plan.call.arguments:null;
    return {prompt:args?.prompt||'',lyric:args?.lyric||''};
  };
  async function copySuggestion(kind){
    const text=suggestionText()[kind];if(!text.trim())return;
    try{
      if(!navigator.clipboard?.writeText)throw new Error('clipboard unavailable');
      await navigator.clipboard.writeText(text);
      $('suggestion-copy-status').textContent=kind==='prompt'?'完整提示词已复制':'歌词已复制';
    }catch{
      $('suggestion-copy-status').textContent='复制失败，请检查浏览器剪贴板权限，或手动选择内容复制。';
    }
  }
  $('suggestion-copy-prompt').onclick=()=>copySuggestion('prompt');
  $('suggestion-copy-lyric').onclick=()=>copySuggestion('lyric');
  const current=id=>getContext().runId===id;
  const rangeShortcut=document.createElement('div');rangeShortcut.className='range-agent-shortcut';rangeShortcut.hidden=true;
  const rangeText=document.createElement('span');rangeText.className='hint';
  const rangeAction=document.createElement('button');rangeAction.className='secondary';rangeAction.textContent='描述这段修改';
  rangeAction.onclick=()=>{switchMode('agent');$('agent-edit-panel').scrollIntoView({behavior:'smooth',block:'center'});$('instruction').focus({preventScroll:true});};
  rangeShortcut.append(rangeText,rangeAction);document.querySelector('.range-controls').after(rangeShortcut);
  const titles={audio_gain:'音轨音量',audio_fade:'淡入 / 淡出',audio_cut:'裁切与交叉淡化',audio_eq:'单频段 EQ',music_generate:'整首生成',music_regenerate:'局部重生成'};
  const names={mix:'混音',vocals:'人声',drums:'鼓',bass:'贝斯',other:'其他乐器'};
  function switchMode(next){
    $('manual-edit-panel').hidden=next!=='manual';$('agent-edit-panel').hidden=next!=='agent';
    for(const value of ['manual','agent']){const button=$(`mode-${value}-edit`);button.classList.toggle('active',next===value);button.setAttribute('aria-selected',String(next===value));}
    setResult('');
  }
  $('mode-manual-edit').onclick=()=>switchMode('manual');$('mode-agent-edit').onclick=()=>switchMode('agent');
  $('jump-to-suggestion').onclick=event=>{event.preventDefault();$('agent-suggestion').scrollIntoView({behavior:'smooth',block:'center'});};
  function fields(){
    const tool=$('edit-tool').value;
    const descriptions={audio_gain:'调整选区内某条音轨的音量。负数减小，正数增大；边缘过渡用于缓和修改边界。',audio_fade:'在整个选区内从静音淡入，或淡出到静音。放在歌曲中间时请试听边界。',audio_cut:'删除选区，交叉淡化衔接两侧；时长减少选区长度加交叉淡化时长。',audio_eq:'调整一个频段的强弱。中心频率决定改哪里，Q越大影响频带越窄，增益决定增强或减弱。'};
    $('tool-description').textContent=descriptions[tool];
    for(const tag of ['gain','fade','eq','edge','cut'])section.querySelectorAll(`[data-field="${tag}"]`).forEach(e=>e.hidden=!({gain:['audio_gain','audio_eq'],fade:['audio_fade'],eq:['audio_eq'],edge:['audio_gain','audio_eq'],cut:['audio_cut']}[tag].includes(tool)));
    $('edit-track').closest('label').hidden=tool==='audio_cut';
  }
  $('edit-tool').onchange=fields;fields();
  function invalidate(){
    $('suggestion-history-label').hidden=true;$('suggestion-provenance').textContent='';$('suggestion-open-result').hidden=true;
    $('suggestion-copy-actions').hidden=true;$('suggestion-copy-status').textContent='';
    plan=null;$('agent-suggestion').hidden=false;$('agent-suggestion').classList.add('suggestion-empty');
    $('suggestion-title').textContent='可执行的修改建议';$('suggestion-summary').textContent='暂时还没有建议';
    $('suggestion-explanation').textContent='发送需求并补充必要信息后，Agent会在这里给出建议。你可以选择是否执行；聊天和获取建议不会直接修改音频。';
    $('execute-edit').hidden=true;$('execute-edit').disabled=true;$('suggestion-data').hidden=true;
  }
  function setReplying(value,analyzing=false){
    typing.hidden=!value;$('agent-chat-log').setAttribute('aria-busy',String(value));
    typing.querySelector('strong').textContent=analyzing?'正在分析音频并整理建议…':'Agent 正在回复…';
    $('agent-chat-log').hidden=!chat.messages.length&&!value;
    $('agent-plan').textContent=value?(analyzing?'分析并回复中…':'Agent 正在回复…'):'发送给 Agent';
    if(value)$('agent-chat-log').scrollTop=$('agent-chat-log').scrollHeight;
  }
  $('instruction').addEventListener('input',()=>{if(context)drafts.set(draftKey(),$('instruction').value);setBusy(busy);});
  function setBusy(value){
    busy=value;const writable=chat.session?.status==='active';
    $('manual-apply').disabled=value;$('agent-plan').disabled=value||caps?.planner!=='llm'||!writable;
    $('archive-chat-session').disabled=value;$('delete-chat-session').disabled=value;
    $('instruction').disabled=!writable;$('save-edit').disabled=!writable;$('agent-preferred-tool').disabled=!writable;
    $('execute-edit').disabled=value||!writable||plan?.status!=='ready'||!!plan?.provenance?.result_version||plan?.run_id!==getContext().runId||!!$('instruction').value.trim()||plan?.call?.tool==='music_generate'&&!caps?.generation_configured;
  }
  function rangeLabel(range){return `${range[0].toFixed(2)}—${range[1].toFixed(2)} 秒`;}
  function updateRange(){
    const holder=$('agent-range-context');holder.replaceChildren();const c=getContext(),range=c.range;
    const trackLabel=c.selectionTrack==='all'?'全部音轨':names[c.selectionTrack];
    $('edit-track').disabled=c.selectionTrack!=='all';if(c.selectionTrack!=='all')$('edit-track').value=c.selectionTrack;
    rangeShortcut.hidden=!range;rangeText.textContent=range?`已框选 ${trackLabel} · ${rangeLabel(range)}，可附到对话中。`:'';
    if(range){
      const chip=document.createElement('span');chip.className='selection-chip';chip.textContent=`选区 1 · ${trackLabel} · ${rangeLabel(range)}`;
      const clear=document.createElement('button');clear.className='text-button';clear.type='button';clear.textContent='×';clear.setAttribute('aria-label','移除本轮选区');clear.onclick=()=>getContext().clearRange();
      chip.append(clear);holder.append(chip);
      const note=document.createElement('span');note.className='hint';note.textContent='发送时绑定此范围；与文字时间冲突时优先使用框选。';holder.append(note);
    }else{const note=document.createElement('span');note.className='hint';note.textContent='未附选区：可用文字描述时间，也可先拖动上方波形框选。';holder.append(note);}
    renderExamples();
  }
  function useExample(text){if(chat.session?.status!=='active')return;$('instruction').value=text;drafts.set(draftKey(),text);$('instruction').focus();setBusy(busy);}
  const analysisPrompt='先分析音频并给我建议';
  $('analysis-prompt').onclick=()=>useExample(analysisPrompt);
  function renderExamples(){
    const last=chat.messages.filter(m=>m.role==='assistant').at(-1),range=getContext().range;
    if(last?.plan?.status==='needs_clarification'&&/音色|激进|吉他|演奏/.test(last.text))exampleTexts=['我指的是音量更突出，先推荐一个保守的调整。','我想改变音色；请先解释EQ能做什么、会影响哪些乐器。','我想改变演奏方式。现有工具能做到吗？'];
    else exampleTexts=[range?`把选区内的${getContext().selectionTrack==='all'?'人声':names[getContext().selectionTrack]}音量降低2dB，其他位置保持。`:'我想把人声稍微调小，请先问我需要修改的时间段。',range?'让选区逐渐淡出，其他位置保持。':'我想让歌曲结尾慢慢淡出，先帮我确定修改范围。'];
    const holder=$('agent-examples');holder.replaceChildren();
    const label=document.createElement('span');label.className='hint';label.textContent='可用示例 · 点击填入；空输入框按 Tab 使用第一条';holder.append(label);
    for(const [i,text] of exampleTexts.entries()){const button=document.createElement('button');button.type='button';button.className='example-prompt secondary';button.textContent=`${i===0?'Tab · ':''}${text}`;button.onclick=()=>useExample(text);holder.append(button);}
  }
  function renderChat(){
    const holder=$('agent-chat-log');holder.replaceChildren();
    holder.hidden=!chat.messages.length;
    for(const message of chat.messages){
      const article=document.createElement('article');article.className=`chat-message ${message.role==='user'?'chat-user':'chat-assistant'}`;article.dataset.messageId=message.id;
      const heading=document.createElement('div');heading.className='chat-message-heading';heading.textContent=message.role==='user'?'你':'音乐 Agent';article.append(heading);
      if(message.selection){const tag=document.createElement('span');tag.className='selection-chip';tag.textContent=`附选区 · ${message.selection_track==='all'?'全部音轨':names[message.selection_track]||'时间窗'} · ${rangeLabel(message.selection)}`;article.append(tag);}
      const text=document.createElement('p');text.textContent=message.text;article.append(text);
      if(message.analysis){const details=document.createElement('details');const summary=document.createElement('summary');summary.textContent='查看本次音频分析依据';const pre=document.createElement('pre');pre.className='edit-plan';pre.textContent=JSON.stringify(message.analysis,null,2);details.append(summary,pre);article.append(details);}
      if(message.plan?.call){
        const p=message.plan,hint=document.createElement('small');hint.className='hint';hint.textContent=`${titles[p.call.tool]} · ${suggestionState(p)} · 基于 ${versionName(p.run_id||message.source_version)}${p.provenance?.result_version?' → '+versionName(p.provenance.result_version):''}`;article.append(hint);
        const inspect=document.createElement('button');inspect.type='button';inspect.className='text-button';inspect.textContent='查看这条修改建议';
        inspect.onclick=()=>{selectedSuggestions.set(chat.session_id,p.id);showSuggestion(p);setBusy(busy);$('agent-suggestion').scrollIntoView({behavior:'smooth',block:'start'});};article.append(inspect);
      }
      holder.append(article);
    }
    holder.append(typing);holder.scrollTop=holder.scrollHeight;
    renderExamples();
    const suggestions=chat.messages.filter(m=>m.plan?.call).map(m=>m.plan),latest=suggestions.at(-1);
    if(latest){
      if(latestSuggestions.get(chat.session_id)!==latest.id){latestSuggestions.set(chat.session_id,latest.id);selectedSuggestions.set(chat.session_id,latest.id);}
      showSuggestion(suggestions.find(p=>p.id===selectedSuggestions.get(chat.session_id))||latest);
    }else{const last=chat.messages.filter(m=>m.role==='assistant').at(-1);if(last?.plan)showSuggestion(last.plan);else invalidate();}
    setBusy(busy);
  }
  function renderSessionToolbar(){
    const filter=$('chat-session-filter').value,select=$('chat-session-select');select.replaceChildren();
    const visible=(chat.sessions||[]).filter(s=>s.status===filter);
    if(!visible.length)select.add(new Option('此分类暂无对话',''));
    for(const s of visible)select.add(new Option(`${s.title}${s.pending?' · 回复中':''}`,s.id));
    select.value=chat.session_id||'';
    const status=chat.session?.status;
    $('archive-chat-session').hidden=status!=='active';$('restore-chat-session').hidden=!status||status==='active';
    $('delete-chat-session').hidden=!status||status==='deleted';
    $('chat-session-notice').textContent=status==='archived'?'这段对话已归档，可查看历史；点击“恢复”后继续聊天。':status==='deleted'?'这段对话在回收站中，点击“恢复”可重新打开。':status?'':'此分类暂无对话，可以切换分类或新建对话。';
    $('chat-session-notice').hidden=!$('chat-session-notice').textContent;
  }
  function acceptSession(response){
    chat=response;$('instruction').value=drafts.get(chat.session_id)||'';
    renderSessionToolbar();renderChat();setReplying(!!response.pending);setBusy(!!response.pending);
  }
  async function sessionAction(action,id=chat.session_id){
    const c=getContext(),epoch=++conversationEpoch;
    try{
      const response=await post('/api/agent/sessions',{run_id:c.runId,session_id:id,action});
      if(!current(c.runId)||epoch!==conversationEpoch)return;
      $('chat-session-filter').value=response.session.status;acceptSession(response);
      if(response.pending)setTimeout(()=>refreshChat(c.runId,epoch,response.session_id).catch(e=>setResult(e.message)),1600);
    }catch(error){setResult(error.message);}
  }
  $('new-chat-session').onclick=()=>sessionAction('create');
  $('archive-chat-session').onclick=()=>sessionAction('archive');
  $('delete-chat-session').onclick=()=>sessionAction('delete');
  $('restore-chat-session').onclick=()=>sessionAction('restore');
  $('chat-session-select').onchange=async()=>{
    const id=$('chat-session-select').value;if(!id)return;
    if($('chat-session-filter').value!=='deleted'){await sessionAction('select',id);return;}
    const epoch=++conversationEpoch;await refreshChat(getContext().runId,epoch,id);
  };
  $('chat-session-filter').onchange=async()=>{
    const candidate=(chat.sessions||[]).find(s=>s.status===$('chat-session-filter').value);
    if(candidate){const epoch=++conversationEpoch;await refreshChat(getContext().runId,epoch,candidate.id);}
    else{conversationEpoch++;chat={...chat,messages:[],session:null,session_id:null,pending:false};acceptSession(chat);}
  };
  async function refreshChat(id,epoch,session_id=chat.session_id){
    const response=await api(`/api/agent/chat?run=${encodeURIComponent(id)}${session_id?'&session_id='+encodeURIComponent(session_id):''}`);
    if(epoch!==conversationEpoch||!current(id))return;
    if(response.session_id!==chat.session_id){if(chat.session_id)drafts.set(chat.session_id,$('instruction').value);$('instruction').value=drafts.get(response.session_id)||'';}
    else if(!$('instruction').value.trim())$('instruction').value=drafts.get(response.session_id)||'';
    chat=response;$('chat-session-filter').value=response.session.status;renderSessionToolbar();renderChat();setReplying(!!response.pending);
    if(response.pending){setReplying(true,response.messages.at(-1)?.kind==='analysis');setBusy(true);setTimeout(()=>refreshChat(id,epoch,response.session_id).catch(e=>{setReplying(false);setBusy(false);setResult(e.message);}),1600);}else setBusy(false);
  }
  function manualCall(){
    const c=getContext(),tool=$('edit-tool').value,args={range:c.range};
    if(!c.range)throw new Error('请先在上方选择有效时间窗');
    if(tool==='audio_cut'&&c.selectionTrack!=='all')throw new Error('裁切会移动全部音轨，请先切换为“全部音轨”选区');
    if(tool!=='audio_cut')args.track=$('edit-track').value;
    if(['audio_gain','audio_eq'].includes(tool)){args.gain_db=Number($('edit-gain').value);args.edge_ms=Number($('edit-edge').value);}
    if(tool==='audio_fade')args.direction=$('edit-direction').value;
    if(tool==='audio_cut')args.crossfade_ms=Number($('edit-crossfade').value);
    if(tool==='audio_eq'){args.frequency_hz=Number($('edit-frequency').value);args.q=Number($('edit-q').value);}
    return {tool,arguments:args};
  }
  function showSuggestion(result){
    plan=result;$('agent-suggestion').hidden=false;
    const suggestions=chat.messages.filter(m=>m.plan?.call).map(m=>m.plan),picker=$('suggestion-history');picker.replaceChildren();
    for(const [i,p] of suggestions.entries())picker.add(new Option(`建议 ${i+1} · ${titles[p.call.tool]} · ${suggestionState(p)}`,p.id));
    picker.value=result.id||'';$('suggestion-history-label').hidden=!suggestions.length;
    const provenance=result.provenance,source=result.run_id||provenance?.source_version;
    $('suggestion-provenance').textContent=result.call?`基于版本：${versionName(source)}（${source}）\n状态：${suggestionState(result)}${provenance?.result_version?'\n对应版本：'+versionName(provenance.result_version)+'（'+provenance.result_version+'）':''}${source!==getContext().runId?'\n这是其他版本的历史建议，仅供查看和复制；执行需返回来源版本。':''}${chat.session?.status!=='active'?'\n历史对话为只读，恢复后才能执行未完成的建议。':''}`:'';
    $('suggestion-provenance').style.whiteSpace='pre-wrap';
    $('suggestion-open-result').hidden=!provenance?.result_version;
    const copy=suggestionText();
    $('suggestion-copy-actions').hidden=result.call?.tool!=='music_generate';
    $('suggestion-copy-prompt').disabled=!copy.prompt;
    $('suggestion-copy-lyric').hidden=!copy.lyric.trim();
    $('suggestion-copy-status').textContent='';
    $('agent-suggestion').classList.remove('suggestion-empty');$('suggestion-data').hidden=false;
    $('suggestion-title').textContent=provenance?.result_version?'修改建议与执行记录':result.status==='ready'?(source!==getContext().runId||chat.session?.status!=='active'?'历史修改建议':'可执行的修改建议'):result.status==='analysis_ready'?'音频分析提示':result.status==='unsupported'?'当前能力无法完成':'继续补充即可';
    const a=result.call?.arguments,parts=[];
    if(result.call)parts.push(titles[result.call.tool]);
    if(a?.range)parts.push(`${a.range[0]}—${a.range[1]} 秒`);
    if(a?.track)parts.push(names[a.track]);
    if(a?.gain_db!==undefined)parts.push(`${a.gain_db>0?'+':''}${a.gain_db} dB`);
    if(a?.direction)parts.push(a.direction==='in'?'淡入':'淡出');
    if(a?.frequency_hz)parts.push(`${a.frequency_hz} Hz · Q ${a.q}`);
    if(a?.crossfade_ms!==undefined)parts.push(`交叉淡化 ${a.crossfade_ms} ms`);
    $('suggestion-summary').textContent=parts.join(' · ')||(result.status==='analysis_ready'?'分析完成，音频尚未修改':result.status==='needs_clarification'?'还需要补充信息':'暂无可执行的修改方案');$('suggestion-explanation').textContent=result.status==='ready'?'建议尚未执行。点击下方按钮后只修改一次，另存新版本；也可以继续对话调整建议。':result.status==='analysis_ready'?'分析提示已保存在上方对话中。你可以选择感兴趣的方向继续聊，再确认是否修改。':'请在输入框继续回答，前面的回复会保留；信息足够后这里会显示可执行建议。';
    if(result.call?.tool==='music_generate'){
      const text=suggestionText();
      const note=provenance?.result_version?'这是已用于创建候选版本的历史生成指令。处理状态与对应版本见下方记录。':'整首重生成：所有部分均可能变化，不能保证保留原旋律或选区外内容。将使用音乐生成 API 余额，约1—3分钟，随后解析。';
      $('suggestion-explanation').textContent=`${note}\n\n完整提示词：\n${text.prompt}\n\n歌词：\n${text.lyric||'交给生成模型写词'}`;
      $('suggestion-explanation').style.whiteSpace='pre-wrap';
    }else $('suggestion-explanation').style.whiteSpace='';
    if(provenance?.result_version&&result.call?.tool!=='music_generate')$('suggestion-explanation').textContent='这条工具指令已有对应版本，执行记录和参数保留在本对话中。';
    $('edit-plan').textContent=JSON.stringify(result,null,2);$('execute-edit').hidden=result.status!=='ready'||!!provenance?.result_version;
    $('execute-edit').textContent=result.call?.tool==='music_generate'?'确认费用并生成整首':'按这个建议修改';
  }
  $('suggestion-history').onchange=()=>{const p=chat.messages.find(m=>m.plan?.id===$('suggestion-history').value)?.plan;if(p){selectedSuggestions.set(chat.session_id,p.id);showSuggestion(p);setBusy(busy);}};
  $('suggestion-open-result').onclick=()=>{if(plan?.provenance?.result_version)openVersion(plan.provenance.result_version).catch(e=>setResult(e.message));};
  async function apply(activePlan,c){
    let result;setResult('正在应用修改并检查窗外保持…');
    if(activePlan.call.tool==='music_generate'){
      if(!confirm('确认已检查更新后的计划与歌词？将消耗音乐生成 API 余额整首重生成，原曲所有部分均可能变化。结果另存候选版本。'))return;
      result=await post('/api/generate',{project_id:c.projectId,request_id:activePlan.id,plan_id:activePlan.id,source_run_id:c.runId,confirm_cost:true});
    }else result=await post('/api/agent/execute',{plan_id:activePlan.id,confirm:true});
    await refreshLibrary();if(current(c.runId))await openVersion(result.run_id);
  }
  $('manual-apply').onclick=async()=>{
    if(busy)return;const c=getContext();if(!c.canLeave())return;setBusy(true);
    try{const call=manualCall();const result=await post('/api/agent/plan',{run_id:c.runId,call});if(current(c.runId))await apply(result,c);}
    catch(error){if(current(c.runId))setResult(error.message);}finally{setBusy(false);}
  };
  $('agent-plan').onclick=async()=>{
    if(busy||caps?.planner!=='llm')return;const c=getContext(),instruction=$('instruction').value.trim();
    if(!instruction){setResult('请先输入消息');return;}
    const epoch=conversationEpoch,range=c.range?[...c.range]:null,request_id=crypto.randomUUID(),session_id=chat.session_id;
    const analyze_only=instruction===analysisPrompt||/^先分析|^请(?:先)?分析(?:音频|歌曲|选区|这段)/.test(instruction);
    setBusy(true);setReplying(true,analyze_only);setResult('');
    const outgoing={id:request_id,role:'user',text:instruction,kind:analyze_only?'analysis':'message',selection:range,selection_track:range?c.selectionTrack:null,source_version:c.runId};
    chat.messages.push(outgoing);$('instruction').value='';drafts.delete(session_id);renderChat();
    try{
      const result=await post('/api/agent/chat',{run_id:c.runId,session_id,range,selection_track:range?c.selectionTrack:null,instruction,analyze_only,request_id,preferred_tool:$('agent-preferred-tool').value||null});
      if(current(c.runId)&&epoch===conversationEpoch){chat=result.chat;renderSessionToolbar();renderChat();setResult('');}
    }catch(error){if(current(c.runId)&&epoch===conversationEpoch){setResult(error.message);try{await refreshChat(c.runId,epoch,session_id);}catch{}if(!$('instruction').value){$('instruction').value=instruction;drafts.set(session_id,instruction);}}}
    finally{if(current(c.runId)&&epoch===conversationEpoch){setReplying(!!chat.pending);setBusy(!!chat.pending);}}
  };
  $('instruction').addEventListener('keydown',event=>{
    if(event.key==='Tab'&&!event.shiftKey&&!event.ctrlKey&&!event.altKey&&!event.isComposing&&!$('instruction').value.trim()&&exampleTexts.length){event.preventDefault();useExample(exampleTexts[0]);}
    if(event.ctrlKey&&event.key==='Enter'){event.preventDefault();$('agent-plan').click();}
  });
  $('execute-edit').onclick=async()=>{
    if(busy||!plan||plan.status!=='ready'||plan.run_id!==getContext().runId)return;
    const c=getContext();if(!c.canLeave())return;const activePlan=plan;setBusy(true);
    try{await apply(activePlan,c);}catch(error){if(current(c.runId))setResult(error.message);}finally{setBusy(false);}
  };
  async function compare(next){
    if(!context?.project.parent_version)return;
    const token=++comparisonToken,c=context,oldSide=side,wasPlaying=!audio.paused;
    let time=audio.currentTime||0;audio.pause();pauseMain();
    const report=c.project.edit_report||{};
    if(report.removed_seconds){const [a,b]=report.source_range,j=report.crossfade_seconds;
      if(oldSide==='A'&&next==='B')time=time<a-j?time:time>=b+j?time-report.removed_seconds:a-j;
      if(oldSide==='B'&&next==='A')time=time<a-j?time:time>=a?time+report.removed_seconds:a-j;
    }
    side=next;
    let relative;
    if(next==='A'){
      const parentData=metadata||await api(`/api/project?run=${encodeURIComponent(c.project.parent_version)}`);
      if(token!==comparisonToken)return;metadata=parentData;relative=metadata.tracks.find(t=>t.id==='mix').file;
    }else relative=c.project.tracks.find(t=>t.id==='mix').file;
    audio.src=file(next==='A'?c.project.parent_version:c.runId,relative);
    await new Promise((resolve,reject)=>{audio.addEventListener('loadedmetadata',resolve,{once:true});audio.addEventListener('error',()=>reject(new Error('试听音频读取失败')),{once:true});audio.load();});
    if(token!==comparisonToken)return;
    audio.currentTime=Math.max(0,Math.min(time,audio.duration));
    $('compare-a').classList.toggle('active',next==='A');$('compare-b').classList.toggle('active',next==='B');
    if(wasPlaying)await audio.play();
  }
  for(const [id,next] of [['compare-a','A'],['compare-b','B']])$(id).onclick=()=>compare(next).catch(e=>setResult(e.message));
  $('undo-edit').onclick=async()=>{if(context?.project.parent_version)await openVersion(context.project.parent_version);};
  audio.addEventListener('play',pauseMain);
  document.getElementById('player').addEventListener('play',()=>audio.pause());

  return {
    async connectionsChanged(){caps=await api('/api/tools');setBusy(busy);},
    selectionChanged:updateRange,
    pause(){comparisonToken++;audio.pause();},
    async load(value){
      const epoch=++conversationEpoch;
      switchMode('agent');
      setReplying(false);
      comparisonToken++;audio.pause();audio.removeAttribute('src');audio.load();context=value;metadata=null;side='B';invalidate();
      chat={messages:[]};$('instruction').value=drafts.get(value.runId)||'';renderChat();updateRange();
      $('edit-comparison').hidden=!value.project.parent_version;
      setResult(value.project.edit_report?`窗外保持：已通过无损PCM逐样本检查。${value.project.lyrics_need_review?'裁切后的歌词时间需重新校正。':''}`:'');
      const response=await api('/api/tools');if(!current(value.runId))return;caps=response;setBusy(busy);
      await refreshChat(value.runId,epoch);
      if(value.project.parent_version){
        $('compare-note').textContent=value.project.regenerated?'这是两次整首生成，段落和时长可能不同。A/B保持秒数便于试听，不代表音乐段落对齐。':value.project.edit_report?.removed_seconds?'裁切后按保留内容映射时间；接缝处切回编辑边界。':'切换A/B保持播放秒数。检查通过不代表主观听感已验收。';
        await compare('B');
      }
    }
  };
}
