import test from 'node:test';
import assert from 'node:assert/strict';
import { interpret,validateCall,registry } from './agent_tools.mjs';
test('manual tools work offline; language requires a real agent',async()=>{
  const context={range:[1,2],duration:3,run_id:'fixture'};
  const result=await interpret({...context,call:{tool:'audio_gain',arguments:{range:[1,2],track:'vocals',gain_db:-3,edge_ms:20}}});
  assert.equal(result.status,'ready');assert.equal(result.call.arguments.gain_db,-3);
  for(const instruction of ['人声小一点','人声音量降低3dB','人声降低3dB，然后鼓提高2dB','鼓更有力量'])assert.equal((await interpret({...context,instruction})).planner,'off');
  assert.equal((await interpret({...context,instruction:'更换歌词'})).status,'unsupported');
});
test('current selection overrides model or language range; text-only and history stay usable',async()=>{
  const history=[{role:'user',text:'吉他更激进一些'},{role:'assistant',text:'是调整音量还是音色？'}];
  const context={range:[1,2],duration:3,run_id:'fixture',instruction:'用EQ，按0到0.5秒',history};
  const call={tool:'audio_eq',arguments:{range:[0,.5],track:'other',frequency_hz:3000,q:1,gain_db:2,edge_ms:20}};
  const selected=await interpret(context,async({context:received})=>{assert.deepEqual(received.history,history);return {call};});
  assert.deepEqual(selected.call.arguments.range,[1,2]);assert.equal(selected.selection_override,true);
  const language=await interpret({...context,range:null},async()=>({call}));
  assert.deepEqual(language.call.arguments.range,[0,.5]);assert.equal(language.range_source,'language');
  const generate=await interpret(context,async()=>({call:{tool:'music_generate',arguments:{prompt:'test',lyric:''}}}));
  assert.equal(generate.status,'needs_clarification');
});
test('single-track boundary overrides target; cutting cannot widen to all tracks',async()=>{
  const context={range:[1,2],selection_track:'drums',duration:3,run_id:'fixture',instruction:'降低人声音量'};
  const call={tool:'audio_gain',arguments:{range:[0,.5],track:'vocals',gain_db:-2,edge_ms:20}};
  const result=await interpret(context,async({context:c})=>{assert.equal(c.selection_track,'drums');return {call};});
  assert.equal(result.call.arguments.track,'drums');assert.deepEqual(result.call.arguments.range,[1,2]);assert.equal(result.track_override,true);
  const cut=await interpret(context,async()=>({call:{tool:'audio_cut',arguments:{range:[1,2],crossfade_ms:20}}}));
  assert.equal(cut.status,'needs_clarification');
});
test('LLM selection shares tool validation, cannot execute arbitrary code',async()=>{
  const context={range:[1,2],duration:3,run_id:'fixture',instruction:'修改'};
  const call={tool:'audio_gain',arguments:{range:[1,2],track:'vocals',gain_db:-2,edge_ms:20}};
  assert.equal((await interpret(context,async()=>({call}))).planner,'llm');
  assert.throws(()=>validateCall({...call,arguments:{...call.arguments,command:'anything'}},3));
  assert.throws(()=>validateCall({...call,arguments:{...call.arguments,range:[1,4]}},3));
  await assert.rejects(()=>interpret(context,async()=>({call:{tool:'shell',arguments:{}}})));
  const regeneration={tool:'music_regenerate',arguments:{range:[1,2],instruction:'更换旋律'}};
  assert.equal((await interpret(context,async()=>({call:regeneration}))).status,'unsupported');
  assert.equal(registry.find(t=>t.name==='music_generate').requires_cost_confirmation,true);
  const clarification=await interpret(context,async()=>({message:'请选中需要调整的片段'}));
  assert.equal(clarification.status,'needs_clarification');
  const preference=await interpret({...context,preferred_tool:'audio_eq'},async({context:received})=>{assert.equal(received.preferred_tool,'audio_eq');return {message:'请选择频段'};});
  assert.equal(preference.status,'needs_clarification');
});
