import { briefText } from './brief_contract.js';
import { initEditor } from './edit.js';
import { initBrief } from './brief.js';
import { initConnections } from './connections.js';
const $ = id => document.getElementById(id);
const names = {mix:'原曲',vocals:'人声',drums:'鼓',bass:'贝斯',other:'其他乐器'};
const colors = {mix:'#7793bf',vocals:'#4d9b7d',drums:'#c89155',bass:'#a285b6',other:'#62a0b0'};
const player = $('player');
const brief=initBrief({api});
let project, runId, lines=[], comparison=[], activeTrack='mix', selectedRange=null, previewEnd=null;
let dirty=false, requestGeneration=0;
let selectionScope='all',selectionTrack='mix';
let songLibrary={projects:[]}, selectedProjectId='', createMode='upload', createRequestId='', pollToken=0;
const editor=initEditor({api,getContext:()=>({runId,range:selectedRange,selectionTrack:selectionScope==='all'?'all':selectionTrack,projectId:selectedProjectId,canLeave,clearRange:()=> $('clear-range').click()}),openVersion,refreshLibrary,pauseMain:()=>player.pause()});
const scopeLabel=document.createElement('label');scopeLabel.textContent='选区音轨';
const scopeSelect=document.createElement('select');scopeSelect.id='selection-scope';
for(const [id,title] of Object.entries({all:'全部音轨',mix:'整体混音（所有声音）',vocals:'仅人声',drums:'仅鼓',bass:'仅贝斯',other:'仅其他乐器',single:'单轨 · 在对应波形上拖选'}))scopeSelect.add(new Option(title,id));
scopeLabel.append(scopeSelect);$('range-start').closest('.range-controls').prepend(scopeLabel);
scopeSelect.onchange=()=>{selectionScope=scopeSelect.value==='all'?'all':'single';if(scopeSelect.value!=='all'&&scopeSelect.value!=='single')selectionTrack=scopeSelect.value;else if(scopeSelect.value==='single')selectionTrack=activeTrack;drawTracks();editor.selectionChanged();};
const fileUrl = relative => `/api/file?run=${encodeURIComponent(runId)}&path=${encodeURIComponent(relative)}`;
const clock = seconds => `${Math.floor(seconds/60)}:${String(Math.floor(seconds%60)).padStart(2,'0')}`;
const say = text => { $('message').textContent=text; $('global-notice').textContent=$('workspace-view').hidden?text:''; };
async function api(url, options) {
  const response=await fetch(url,options);const result=await response.json();
  if(!response.ok)throw new Error(result.error || '请求失败');return result;
}
function guarded(fn) {return async (...args)=>{try{await fn(...args);}catch(error){say(error.message);}};}
function markDirty(){dirty=true;}
window.addEventListener('beforeunload',event=>{if(dirty){event.preventDefault();event.returnValue='';}});

function drawTracks() {
  if(!project)return;
  for(const track of project.tracks) {
    const canvas=document.querySelector(`canvas[data-track="${track.id}"]`);
    if(!canvas)continue;
    const rect=canvas.getBoundingClientRect();const ratio=devicePixelRatio||1;
    canvas.width=Math.round(rect.width*ratio);canvas.height=Math.round(rect.height*ratio);
    const ctx=canvas.getContext('2d');ctx.scale(ratio,ratio);
    canvas.closest('.track').classList.toggle('selection-target',!!selectedRange&&(selectionScope==='all'||track.id===selectionTrack));
    const w=rect.width,h=rect.height;
    const max=Math.max(...track.peaks,.001);
    ctx.strokeStyle=colors[track.id];ctx.lineWidth=1;
    ctx.beginPath();
    for(let x=0;x<w;x++) {
      const index=Math.min(track.peaks.length-1,Math.floor(x/w*track.peaks.length));
      const a=track.peaks[index]/max*(h/2-5);
      ctx.moveTo(x,h/2-a);ctx.lineTo(x,h/2+a);
    }
    ctx.stroke();
    if(selectedRange&&(selectionScope==='all'||track.id===selectionTrack)) {
      const [a,b]=selectedRange.map(t=>t/track.duration*w);
      ctx.fillStyle='#8ad9bd30';ctx.fillRect(a,0,b-a,h);
      ctx.strokeStyle='#a7e9d0';ctx.strokeRect(a,1,b-a,h-2);
    }
    ctx.strokeStyle='#26364bcc';ctx.beginPath();
    const x=player.currentTime/track.duration*w;ctx.moveTo(x,0);ctx.lineTo(x,h);ctx.stroke();
  }
}
async function selectTrack(id, time=player.currentTime, play=false) {
  const track=project.tracks.find(t=>t.id===id);
  if(activeTrack!==id || !player.getAttribute('src')) {
    player.pause();activeTrack=id;player.src=fileUrl(track.file);
    await new Promise((resolve,reject)=>{
      player.addEventListener('loadedmetadata',resolve,{once:true});
      player.addEventListener('error',()=>reject(new Error('音频读取失败')),{once:true});
      player.load();
    });
  }
  player.currentTime=Math.min(Math.max(time,0),track.duration);
  $('track-name').textContent=`${names[id]} · ${clock(track.duration)}`;
  document.querySelectorAll('.track').forEach(row=>row.classList.toggle('active',row.dataset.track===id));
  if(play)await player.play();drawTracks();
}
function setRange(start,end,writeInputs=true) {
  const duration=project.tracks[0].duration;
  start=Math.max(0,Math.min(duration,start));end=Math.max(start,Math.min(duration,end));
  selectedRange=end-start>.05?[start,end]:null;
  if(selectedRange&&writeInputs){$('range-start').value=start.toFixed(2);$('range-end').value=end.toFixed(2);}
  $('range-label').textContent=selectedRange?`${clock(start)} — ${clock(end)} · ${(end-start).toFixed(1)} 秒`:'未选时间窗';
  drawTracks();
  editor.selectionChanged();
}
function renderTracks() {
  $('tracks').replaceChildren();
  for(const track of project.tracks) {
    const row=document.createElement('div');row.className='track';row.dataset.track=track.id;
    const button=document.createElement('button');button.className='secondary';button.textContent=names[track.id];
    button.onclick=guarded(()=>selectTrack(track.id,player.currentTime,!player.paused));
    const canvas=document.createElement('canvas');canvas.dataset.track=track.id;
    canvas.setAttribute('aria-label',`${names[track.id]}波形，点击跳转，拖动选择时间窗`);
    let startX=null;
    const timeAt=event=>Math.max(0,Math.min(track.duration,(event.clientX-canvas.getBoundingClientRect().left)/canvas.getBoundingClientRect().width*track.duration));
    canvas.onpointerdown=event=>{canvas.setPointerCapture(event.pointerId);startX=timeAt(event);if(selectionScope==='single'){selectionTrack=track.id;scopeSelect.value=track.id;drawTracks();editor.selectionChanged();}};
    canvas.onpointermove=event=>{if(startX!==null){const time=timeAt(event);if(Math.abs(time-startX)>.5)setRange(Math.min(startX,time),Math.max(startX,time));}};
    canvas.onpointerup=guarded(async event=>{if(startX===null)return;const end=timeAt(event),start=startX;startX=null;
      if(Math.abs(end-start)<.5){previewEnd=null;await selectTrack(track.id,end,false);}
      else setRange(Math.min(start,end),Math.max(start,end));});
    canvas.onpointercancel=()=>{startX=null;};
    row.append(button,canvas);$('tracks').append(row);
  }
  drawTracks();
}
function renderLyrics() {
  const holder=$('lyrics');holder.replaceChildren();
  if(!lines.length){const empty=document.createElement('p');empty.className='hint';empty.textContent='未提供或未识别到歌词。纯音乐仍可使用四轨、时间窗与项目导出。';holder.append(empty);return;}
  const header=document.createElement('div');header.className='lyric lyric-header';
  for(const text of ['起点 / 秒','终点 / 秒','歌词 · 点击试听']){const span=document.createElement('span');span.textContent=text;header.append(span);}holder.append(header);
  lines.forEach((line,index)=>{
    const row=document.createElement('div');row.className='lyric';row.dataset.index=index;
    if(comparison[index]?.needs_review) {row.classList.add('review');row.title='两路起点不一致、单行过长或时长异常，请试听确认';}
    for(const field of ['start','end']) {
      const input=document.createElement('input');input.type='number';input.min=0;input.step=.01;input.value=line[field].toFixed(2);
      input.setAttribute('aria-label',`第${index+1}行${field==='start'?'开始':'结束'}秒数`);
      input.onchange=()=>{line[field]=Number(input.value);markDirty();};row.append(input);
    }
    const button=document.createElement('button');button.textContent=line.text;
    button.onclick=guarded(async()=>{previewEnd=null;await selectTrack(activeTrack,line.start,true);});
    row.append(button);holder.append(row);
  });
}
async function loadAlignment(name, confirmDirty=true) {
  if(confirmDirty&&dirty&&!confirm('切换会丢失尚未保存的时间校正，继续吗？'))return false;
  const previous=lines;
  try {
    const data=await api(fileUrl(`analysis/alignment-${name}.json`));
    lines=data.lines.map(line=>({...line}));dirty=false;renderLyrics();
    say(name==='manual'?'已加载手动校正版。':'已加载自动对齐，时间戳需试听校正。');
    return true;
  } catch(error){lines=previous;say(name==='manual'?'还没有手动校正版，请先保存一次校正。':error.message);return false;}
}
async function loadProject(id) {
  showView('workspace');
  $('workspace-view').inert=true;$('workspace-view').setAttribute('aria-busy','true');
  $('title').textContent='正在读取作品…';$('tracks').replaceChildren();$('lyrics').replaceChildren();
  const generation=++requestGeneration;
  player.pause();player.removeAttribute('src');player.load();activeTrack='mix';previewEnd=null;selectedRange=null;
  const data=await api(`/api/project?run=${encodeURIComponent(id)}`);
  if(generation!==requestGeneration)return;
  project=data;runId=id;dirty=false;
  selectionScope='all';selectionTrack='mix';scopeSelect.value='all';
  document.querySelector('.intro .pill').textContent=project.model==='edited'?'音频编辑版本':project.model==='uploaded'?'上传音频':'音乐生成版本';
  $('title').textContent=project.title;
  $('summary').textContent=`${clock(project.tracks[0].duration)} · 原曲 + 四条分离音轨 · 自动歌词待校正`;
  $('download').href=fileUrl(project.tracks.find(t=>t.id==='mix').file);$('range-label').textContent='未选时间窗';
  comparison=await api(fileUrl('analysis/alignment-comparison.json')).then(r=>r.lines,()=>[]);
  renderTracks();await selectTrack('mix',0,false);
  $('alignment').value='mix';alignmentName='mix';await loadAlignment('mix',false);
  if(project.lyrics_source==='transcribed')say('歌词来自自动识别，内容与时间戳均需试听校正。');
  const checks=project.checks;
  $('checks').replaceChildren();
  for(const [name,value] of [ ['时长',`${checks.duration_seconds.toFixed(2)} 秒`],['采样率',`${checks.sample_rate} Hz`],
    ['声道',checks.channels],['四轨长度一致',checks.stem_frame_counts_match?'是':'需检查'],
    ['疑似满幅样本',`${(checks.near_full_scale_sample_ratio*100).toFixed(4)}%`],
    ['低能量区间 ≥2秒',`${checks.quiet_intervals_below_minus60db_longer_than_2s.length} 处`]]) {
    const row=document.createElement('div');row.className='check';const label=document.createElement('span');label.textContent=name;
    const val=document.createElement('strong');val.textContent=value;row.append(label,val);$('checks').append(row);
  }
  $('workspace-view').inert=false;$('workspace-view').setAttribute('aria-busy','false');
  await editor.load({runId:id,project});
  let cardView=$('version-brief');
  if(!cardView){cardView=document.createElement('details');cardView.id='version-brief';cardView.className='panel';$('workspace-view').append(cardView);}
  const snapshot=await api(`/api/brief/version?run=${encodeURIComponent(id)}`).catch(()=>null);
  if(generation!==requestGeneration)return;
  cardView.replaceChildren();const cardTitle=document.createElement('summary');cardTitle.textContent='当前版本的提示词与歌词';cardView.append(cardTitle);
  const text=snapshot?.request||briefText(snapshot?.card);
  for(const [label,value] of [['提示词',text.prompt],['歌词',text.lyric]]){
    const heading=document.createElement('h4');heading.textContent=label;
    const content=document.createElement('pre');content.className='brief-snapshot';content.textContent=value||(label==='提示词'?'此版本暂无提示词':'未提供歌词');cardView.append(heading,content);
  }
}
player.addEventListener('timeupdate',()=>{
  if(previewEnd!==null&&player.currentTime>=previewEnd){player.pause();previewEnd=null;}
  document.querySelectorAll('.lyric[data-index]').forEach(row=>{const line=lines[Number(row.dataset.index)];const active=player.currentTime>=line.start&&player.currentTime<line.end;row.classList.toggle('current',active);
    if(active&&$('follow-lyrics').checked&&!$('lyrics').contains(document.activeElement)){const box=$('lyrics');if(row.offsetTop<box.scrollTop+40||row.offsetTop+row.offsetHeight>box.scrollTop+box.clientHeight)box.scrollTop=Math.max(0,row.offsetTop-70);}});
  drawTracks();
});
window.addEventListener('resize',drawTracks);
$('clear-range').onclick=()=>{selectedRange=null;previewEnd=null;$('range-label').textContent='未选时间窗';drawTracks();editor.selectionChanged();};
for(const [index,id] of ['range-start','range-end'].entries()){
  const input=$(id);
  input.oninput=()=>setRange(Number($('range-start').value),Number($('range-end').value),false);
  input.onchange=()=>{setRange(Number($('range-start').value),Number($('range-end').value),false);if(selectedRange)input.value=selectedRange[index].toFixed(2);};
}
$('preview-range').onclick=guarded(async()=>{if(!selectedRange)setRange(Number($('range-start').value),Number($('range-end').value));if(!selectedRange)throw new Error('请先选择有效时间窗');previewEnd=selectedRange[1];await selectTrack(activeTrack,selectedRange[0],true);});
let alignmentName='mix';
$('alignment').onchange=guarded(async()=>{const name=$('alignment').value;if(await loadAlignment(name))alignmentName=name;else $('alignment').value=alignmentName;});
$('apply-offset').onclick=()=>{const offset=Number($('offset').value);if(!Number.isFinite(offset))return;lines=lines.map(l=>({...l,start:Math.max(0,l.start+offset),end:Math.min(project.tracks[0].duration,l.end+offset)}));markDirty();renderLyrics();say('已应用偏移，保存前请检查边界。');};
$('save-lyrics').onclick=guarded(async()=>{
  await api('/api/lyrics',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({run_id:runId,source_alignment:$('alignment').value,lines})});
  dirty=false;$('alignment').value='manual';alignmentName='manual';say('已保存手动校正，原始两份对齐结果保留。');
});
$('export-lrc').onclick=()=>{
  const stamp=seconds=>{const ticks=Math.max(0,Math.round(seconds*100));return `[${String(Math.floor(ticks/6000)).padStart(2,'0')}:${String(Math.floor(ticks%6000/100)).padStart(2,'0')}.${String(ticks%100).padStart(2,'0')}]`;};
  const blob=new Blob([lines.map(l=>stamp(l.start)+l.text).join('\n')+'\n'],{type:'text/plain;charset=utf-8'});
  const link=document.createElement('a');link.href=URL.createObjectURL(blob);link.download=`${project.title}-${$('alignment').value}.lrc`;link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
};
$('save-edit').onclick=guarded(async()=>{
  await api('/api/edit-requests',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({run_id:runId,range:selectedRange,instruction:$('instruction').value})});
  $('edit-status').textContent='意见已保存，尚未调用 Agent 或修改音频。点击“让 Agent 推荐修改”可继续。';
});
function showView(name){
  editor.pause();
  pollToken++;
  for(const view of ['home','create','progress','workspace'])$(`${view}-view`).hidden=view!==name;
  $('global-notice').textContent='';
  if(name!=='workspace')player.pause();
  window.scrollTo(0,0);
}
function canLeave(){return !dirty||confirm('当前歌词校正尚未保存，仍要离开吗？');}
function renderHeader(){
  const select=$('project-select');select.replaceChildren(new Option('选择项目',''));
  for(const item of songLibrary.projects)select.add(new Option(item.title,item.id));
  select.value=selectedProjectId;
  const versions=$('version-select');versions.replaceChildren(new Option('选择版本',''));
  const item=songLibrary.projects.find(p=>p.id===selectedProjectId);
  for(const version of item?.versions||[])versions.add(new Option(`${version.label}${version.ready?'':' · 待解析'}`,version.id));
  versions.value=runId||'';$('add-version').disabled=!item;
}
async function refreshLibrary(){songLibrary=await api('/api/library');renderHeader();renderCards();}
function renderCards(){
  const holder=$('project-cards');holder.replaceChildren();
  if(!songLibrary.projects.length){const p=document.createElement('div');p.className='empty-library';p.textContent='还没有歌曲项目，从上传音频或输入提示词开始。';holder.append(p);return;}
  for(const item of songLibrary.projects){const card=document.createElement('button');card.className='project-card';
    const tag=document.createElement('span');tag.className='project-tag';tag.textContent=`${item.versions.length} 个版本`;
    const title=document.createElement('strong');title.textContent=item.title;
    const details=document.createElement('small');const ready=item.versions.filter(v=>v.ready).length;details.textContent=`${ready} 个已解析 · 点击打开项目`;
    card.append(tag,title,details);card.onclick=guarded(()=>openSongProject(item.id));holder.append(card);}
}
async function openSongProject(id){
  if(!canLeave()){renderHeader();return;}dirty=false;selectedProjectId=id;renderHeader();
  const item=songLibrary.projects.find(p=>p.id===id);
  if(!item?.versions.length){openCreator('upload',id);return;}
  const version=item.versions.at(-1);await openVersion(version.id);
}
async function openVersion(id){
  if(!canLeave()){renderHeader();return;}dirty=false;runId=id;renderHeader();
  const version=songLibrary.projects.find(p=>p.id===selectedProjectId)?.versions.find(v=>v.id===id);
  history.replaceState(null,'',`#run=${encodeURIComponent(id)}`);
  if(version?.ready){await loadProject(id);return;}
  showProgress(version?.source==='generated'?'generate':'upload');
  beginPolling(id);
}
function openCreator(mode,projectId=''){
  if(!canLeave())return;dirty=false;showView('create');history.replaceState(null,'',location.pathname);
  createRequestId=crypto.randomUUID();$('create-error').textContent='';$('audio-file').value='';$('instrumental').checked=false;
  const destination=$('destination-project');destination.replaceChildren(new Option('＋ 新建歌曲项目',''));
  for(const p of songLibrary.projects)destination.add(new Option(p.title,p.id));destination.value=projectId;
  $('project-name').value='';updateDestination();setMode(mode);
}
function updateDestination(){$('project-name-label').hidden=!!$('destination-project').value;$('project-name').required=!$('destination-project').value;}
function setMode(mode){
  if(createMode!==mode)createRequestId=crypto.randomUUID();
  createMode=mode;$('upload-fields').hidden=mode!=='upload';$('generate-fields').hidden=mode!=='generate';
  $('mode-upload').classList.toggle('active',mode==='upload');$('mode-generate').classList.toggle('active',mode==='generate');
  $('start-create').textContent=mode==='upload'?'上传并解析':'生成一首并解析（消耗 API 余额）';
  $('key-status').textContent=songLibrary.generation_configured?'音频 API 已配置，每次仅生成一首。':'当前不能生成歌曲，可在右上角“连接设置”中配置自己的音频 API。';
  $('start-create').disabled=mode==='generate'&&!songLibrary.generation_configured;
  $('input-lyric-label').hidden=mode==='upload'&&$('instrumental').checked;
  brief.mode(mode);
}
function showProgress(mode){
  showView('progress');$('progress-source').textContent=mode==='generate'?'提示词生成 → 音频解析':'上传音频 → 音频解析';
  $('progress-title').textContent=songLibrary.projects.find(p=>p.id===selectedProjectId)?.title||'准备你的歌曲';
  $('progress-label').textContent=mode==='generate'?'正在提交生成任务…':'正在上传音频…';$('progress-error').textContent='';$('progress-elapsed').textContent='';
  $('retry-analysis').hidden=true;$('progress-spinner').hidden=false;
  $('progress-background-note').textContent='可以先打开其他项目，本机任务会继续运行。';
  const labels=[mode==='generate'?'歌曲生成':'上传音频','四轨分离','歌词识别与对齐','波形与基础检查'];$('progress-steps').replaceChildren();
  for(const text of labels){const li=document.createElement('li');li.textContent=text;$('progress-steps').append(li);}
}
function updateProgress(job){
  const idle=job.status==='idle';
  $('progress-label').textContent=idle?'这个版本尚未解析，是否开始解析？':job.label||'准备处理';
  $('progress-elapsed').textContent=idle?'点击“开始解析”后，将分离四轨并生成歌词时间轴。':job.elapsed_seconds?`已经过 ${clock(job.elapsed_seconds)} · 可返回项目列表，处理会继续`:'任务准备中';
  const stage=job.stage;const index=['checking','complete'].includes(stage)?3:stage?.startsWith('aligning')||stage==='transcribing'?2:stage==='separating'?1:0;
  [...$('progress-steps').children].forEach((li,i)=>{li.className=idle?'':i<index?'done':i===index?'active':'';});
  const failed=['failed','interrupted','idle','awaiting_upload'].includes(job.status);
  $('progress-spinner').hidden=failed;$('retry-analysis').hidden=!['failed','interrupted','idle'].includes(job.status);
  $('retry-analysis').textContent=idle?'开始解析':job.status==='failed'?'重试解析':'继续解析';
  $('progress-background-note').textContent=idle?'确认开始后会使用本机处理，也可以返回项目列表。':'可以先打开其他项目，本机任务会继续运行。';
  $('progress-error').textContent=job.error|| (job.status==='awaiting_upload'?'还未完成上传，请返回入口重新选择文件。':'');
}
function beginPolling(id){
  const token=pollToken;
  const check=async()=>{try{
    const job=await api(`/api/job?run=${encodeURIComponent(id)}`);if(token!==pollToken)return;updateProgress(job);
    if(job.status==='complete'){await refreshLibrary();if(token!==pollToken)return;await loadProject(id);return;}
    if(['failed','interrupted','idle'].includes(job.status))return;
    setTimeout(check,1800);
  }catch(error){if(token===pollToken){$('progress-error').textContent=`暂时无法查询：${error.message}。稍后会继续查询。`;setTimeout(check,4000);}}};void check();
}
$('create-form').onsubmit=async event=>{
  event.preventDefault();$('create-error').textContent='';const button=$('start-create');if(button.disabled)return;
  let file;
  try{
    if(createMode==='upload'){file=$('audio-file').files[0];if(!file)throw new Error('请先选择音频文件');if(file.size>150*1024*1024)throw new Error('文件需小于150MB');}
    let briefConfirmation;
    if(createMode==='generate')briefConfirmation=await brief.confirmation();
    if(!$('destination-project').value&&!$('project-name').value.trim())throw new Error('请填写项目名称');
    button.disabled=true;let projectId=$('destination-project').value;
    if(!projectId){const created=await api('/api/projects',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:$('project-name').value.trim()})});projectId=created.id;await refreshLibrary();$('destination-project').add(new Option(created.title,created.id));$('destination-project').value=created.id;updateDestination();}
    selectedProjectId=projectId;
    const payload={project_id:projectId,request_id:createRequestId,lyric:$('input-lyric').value};
    if(createMode==='generate'){
      const result=await api('/api/generate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...payload,...briefConfirmation,confirm_cost:true})});runId=result.run_id;await refreshLibrary();showProgress('generate');
    }else{
      const result=await api('/api/upload-init',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...payload,filename:file.name,instrumental:$('instrumental').checked,lyric:$('instrumental').checked?'':payload.lyric})});
      runId=result.run_id;await refreshLibrary();showProgress('upload');
      if(result.job.status==='awaiting_upload')await api(`/api/upload?run=${encodeURIComponent(runId)}`,{method:'PUT',headers:{'Content-Type':'application/octet-stream'},body:file});
    }
    renderHeader();history.replaceState(null,'',`#run=${encodeURIComponent(runId)}`);beginPolling(runId);
  }catch(error){if(!$('progress-view').hidden){$('progress-error').textContent=error.message;$('progress-spinner').hidden=true;}else $('create-error').textContent=error.message;}
  finally{button.disabled=createMode==='generate'&&!songLibrary.generation_configured;}
};
function home(){if(!canLeave())return;dirty=false;showView('home');history.replaceState(null,'',location.pathname);void refreshLibrary().catch(error=>say(error.message));}
for(const id of ['home-button','back-home','progress-home'])$(id).onclick=home;
$('entry-upload').onclick=()=>openCreator('upload');$('entry-generate').onclick=()=>openCreator('generate');
$('mode-upload').onclick=()=>setMode('upload');$('mode-generate').onclick=()=>setMode('generate');
$('destination-project').onchange=updateDestination;$('instrumental').onchange=()=>setMode(createMode);
$('new-project').onclick=()=>openCreator('upload');$('add-version').onclick=()=>openCreator('upload',selectedProjectId);
$('project-select').onchange=guarded(()=>{const value=$('project-select').value;return value?openSongProject(value):home();});
$('version-select').onchange=guarded(()=>{const value=$('version-select').value;if(value)return openVersion(value);});
$('retry-analysis').onclick=guarded(async()=>{
  const id=runId,token=pollToken,button=$('retry-analysis');button.disabled=true;
  try{const job=await api('/api/analyze',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({run_id:id})});if(id!==runId||token!==pollToken)return;$('progress-error').textContent='';updateProgress(job);beginPolling(id);}
  finally{button.disabled=false;}
});
$('export-project').onclick=()=>{$('export-status').textContent='';$('export-dialog').showModal();};
$('confirm-export').onclick=async()=>{
  const button=$('confirm-export');button.disabled=true;$('export-status').textContent='正在整理分轨并打包，较大项目可能需要一些时间…';
  try{const result=await api('/api/export',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({project_id:selectedProjectId,run_id:runId,scope:$('export-scope').value})});const link=document.createElement('a');link.href=result.url;link.download=result.filename;link.click();$('export-status').textContent=`已打包 ${result.versions} 个版本，开始下载。`;}catch(error){$('export-status').textContent=error.message;}finally{button.disabled=false;}
};
const connections=initConnections({api,onChanged:async state=>{brief.connections(state);await refreshLibrary();setMode(createMode);await editor.connectionsChanged();}});
await connections.ready;
await guarded(async()=>{
  await refreshLibrary();const hash=new URLSearchParams(location.hash.slice(1));const target=hash.get('run');
  const item=songLibrary.projects.find(p=>p.versions.some(v=>v.id===target));
  if(item){selectedProjectId=item.id;await openVersion(target);}else showView('home');
})();
