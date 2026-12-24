export function initIteration({api,post,getContext,getSession,refreshLibrary,openVersion,setResult,onStateChange}){
  const config=document.createElement('div');config.className='auto-iteration-config';
  config.innerHTML=`<label class="checkbox-label"><input id="auto-iterate" type="checkbox">自动迭代：允许 Agent 在限定范围内连续修改并复查</label>
    <div id="auto-iteration-options" hidden><div class="edit-fields"><label>最多修改轮数<select id="auto-max-rounds"><option value="1">1轮</option><option value="2" selected>2轮</option><option value="3">3轮</option></select></label><label>停止判断<select id="auto-criterion"><option value="gain_target">按本条音量建议检查 RMS 变化</option><option value="agent_review">Agent依据分析结果判断，最终待试听</option></select></label></div>
    <p class="hint">锁定建议中的时间和音轨；支持音量、EQ、淡化。每轮另存版本，可随时停止。最多调用 Agent 与修改各3次，使用 Codex / LLM 额度；不调用音乐生成。RMS、峰值和频谱指标不等于听感评分。</p></div>`;
  document.getElementById('execute-edit').before(config);
  const panel=document.createElement('section');panel.className='iteration-report';panel.hidden=true;
  panel.innerHTML=`<div class="section-head"><h4>自动迭代记录</h4><span id="iteration-state" class="pill"></span></div><p id="iteration-progress" role="status"></p><p id="iteration-measures" class="hint"></p><p id="iteration-reason" class="hint"></p><ol id="iteration-rounds"></ol><div class="edit-actions"><button id="stop-auto-iteration" class="secondary">停止自动迭代</button><button id="open-iteration-version">打开推荐版本试听</button></div><details><summary>查看分析数据和每轮记录</summary><pre id="iteration-json" class="edit-plan"></pre></details>`;
  document.getElementById('agent-suggestion').after(panel);
  const $=id=>document.getElementById(id);
  let plan=null,job=null,epoch=0,finishedId=null;
  const running=()=>job&&['queued','running'].includes(job.status);
  const supported=()=>plan?.status==='ready'&&['audio_gain','audio_eq','audio_fade'].includes(plan.call?.tool);
  function sync(){
    config.hidden=!supported();$('auto-iteration-options').hidden=!$('auto-iterate').checked;
    $('auto-iterate').disabled=!!running();$('auto-max-rounds').disabled=!!running();$('auto-criterion').disabled=!!running();
    if(supported())$('execute-edit').textContent=$('auto-iterate').checked?'启动自动修改与复查':'按这个建议修改';
    if(running()){$('execute-edit').disabled=true;document.getElementById('agent-plan').disabled=true;}
  }
  $('auto-iterate').onchange=sync;
  function render(value){
    job=value;panel.hidden=false;
    const names={queued:'排队',running:'进行中',completed:'数值目标已达到',stopped:'已停止',cancelled:'已停止',interrupted:'任务中断',failed:'未完成'};
    const stages={queued:'准备任务',analyzing:'读取音频分析工具结果',reasoning:'Agent依据分析结果推理',editing:'执行音频修改',checking:'分析新版本并检查修改范围',finished:'本次迭代已结束'};
    const tracks={mix:'整体混音',vocals:'人声',drums:'鼓',bass:'贝斯',other:'其他乐器'},tools={audio_gain:'音量调整',audio_eq:'EQ',audio_fade:'淡入 / 淡出'};
    $('iteration-state').textContent=names[job.status]||job.status;
    $('iteration-progress').textContent=`${stages[job.stage]||job.stage} · 已执行 ${job.rounds.length}/${job.max_rounds} 轮 · 仅修改${tracks[job.track]}的 ${job.range[0]}—${job.range[1]} 秒`;
    const before=job.baseline?.tracks[job.track]?.rms_dbfs,after=job.latest?.tracks[job.track]?.rms_dbfs;
    $('iteration-measures').textContent=Number.isFinite(before)&&Number.isFinite(after)?`${tracks[job.track]} RMS：${before.toFixed(2)} → ${after.toFixed(2)} dBFS，变化 ${(after-before).toFixed(2)} dB${job.gain_objective?`；目标 ${job.gain_objective.target_delta_db} dB（容差 ±${job.gain_objective.tolerance_db}）`:''}。这些数值不代表听感验收。`:'';
    $('iteration-reason').textContent=job.cancel_requested&&running()?'已请求停止，会在当前步骤结束后停下。':job.reason||'目标和范围已锁定，每轮结果会保留。如需改变目标，请先停止本次迭代。';
    $('stop-auto-iteration').hidden=!running();$('stop-auto-iteration').disabled=!!job.cancel_requested;
    $('open-iteration-version').hidden=running();
    const rounds=$('iteration-rounds');rounds.replaceChildren();
    for(const round of job.rounds){const row=document.createElement('li');const db=round.analysis?.tracks[job.track]?.rms_dbfs;row.textContent=`第${round.number}轮 · ${tools[round.call.tool]}${round.call.arguments.gain_db!==undefined?' '+round.call.arguments.gain_db.toFixed(2)+' dB':''} · ${round.accepted?'保留此版本':'候选版本'}${Number.isFinite(db)?' · 轨道 RMS '+db.toFixed(2)+' dBFS':''}`;rounds.append(row);}
    $('iteration-json').textContent=JSON.stringify(job,null,2);onStateChange?.();sync();
  }
  async function poll(id,token){
    const value=await api(`/api/iterations/job?id=${encodeURIComponent(id)}`);if(token!==epoch)return;render(value);
    if(running())setTimeout(()=>poll(id,token).catch(e=>setResult(e.message)),1200);
    else if(finishedId!==id){finishedId=id;await refreshLibrary();}
  }
  $('stop-auto-iteration').onclick=async()=>{if(job){try{render(await post('/api/iterations/stop',{id:job.id}));}catch(e){setResult(e.message);}}};
  $('open-iteration-version').onclick=async()=>{if(job){await refreshLibrary();await openVersion(job.final_version);}};
  return {
    enabled:()=>$('auto-iterate').checked&&supported(),sync,
    setPlan(value){if(plan?.id!==value?.id){$('auto-iterate').checked=false;$('auto-criterion').value=value?.call?.tool==='audio_gain'?'gain_target':'agent_review';}plan=value;$('auto-criterion').options[0].disabled=value?.call?.tool!=='audio_gain';sync();},
    async start(value){
      if(running())throw new Error('已有自动迭代任务正在运行');
      const result=await post('/api/iterations/start',{plan_id:value.id,max_rounds:Number($('auto-max-rounds').value),criterion:$('auto-criterion').value,confirm_auto:true});
      const token=++epoch;finishedId=null;render(result);void poll(result.id,token).catch(e=>setResult(e.message));
    },
    async load(){
      const token=++epoch;job=null;panel.hidden=true;finishedId=null;onStateChange?.();
      const session=getSession();if(!session)return;
      const jobs=await api(`/api/iterations?run=${encodeURIComponent(getContext().runId)}&session_id=${encodeURIComponent(session)}`);
      if(token!==epoch||!jobs.length)return;render(jobs[0]);if(running())void poll(job.id,token).catch(e=>setResult(e.message));
    }
  };
}
