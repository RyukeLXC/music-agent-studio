import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp,rm,readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

test('creation cards and whole-song regeneration, without contacting a music service',async t=>{
  const temporary=await mkdtemp(path.join(os.tmpdir(),'music-creation-'));
  process.env.MUSIC_AGENT_STORAGE_DIR=temporary;
  process.env.MUSIC_AGENT_PLANNER='off';
  const store=await import('./storage.mjs');
  const briefs=await import('./creative_brief.mjs');
  const {submitGeneration}=await import('./app_backend.mjs');
  const {interpret}=await import('./agent_tools.mjs');
  const {readChat}=await import('./agent_chat.mjs');
  try{
    await store.initStorage();const project=await store.createProject('接口测试');
    let draft=await briefs.saveBrief({card:{theme:'毕业告别',mood:'温柔到昂扬',song_plan:'约3分钟，主歌到合唱副歌',lyric:'示例歌词'}});
    const old=draft;
    await t.test('draft chat carries context and never generates audio',async()=>{
      draft=await briefs.converseBrief({id:draft.id,revision:draft.revision,instruction:'改成轻快的流行风格'},async({context,tools})=>{
        assert.equal(context.card.theme,'毕业告别');assert.equal(tools[0].name,'music_brief');
        return {call:{tool:'music_brief',arguments:{...context.card,style:'轻快流行'}},message:'已更新风格'};
      });
      assert.equal(draft.card.style,'轻快流行');assert.equal(draft.messages.length,2);
      assert.equal((await store.library()).projects[0].versions.length,0);
      await assert.rejects(briefs.saveBrief({id:old.id,revision:old.revision,card:old.card}),/已更新/);
      await assert.rejects(briefs.confirmedBrief(old.id,old.revision),/重新确认/);
    });
    let submitted=0;const enqueue=async()=>{submitted++;};
    const initial={project_id:project.id,request_id:randomUUID(),brief_id:draft.id,brief_revision:draft.revision,confirm_brief:true,confirm_cost:true};
    let first;
    await t.test('confirmation, compiled request, snapshot and duplicate-click protection',async()=>{
      await assert.rejects(submitGeneration({...initial,confirm_cost:false},enqueue),/确认/);
      await assert.rejects(submitGeneration({...initial,confirm_brief:false},enqueue),/确认提示词与歌词/);
      const results=await Promise.all([submitGeneration(initial,enqueue),submitGeneration(initial,enqueue)]);first=results[0];
      assert.equal(results[1].run_id,first.run_id);assert.equal(submitted,1);
      const run=await store.runPath(first.run_id);const prompt=await readFile(path.join(run,'prompt.txt'),'utf8');
      assert.match(prompt,/轻快流行/);assert.match(prompt,/歌曲计划/);
      assert.equal((await briefs.versionBrief(first.run_id)).card.theme,'毕业告别');
      await submitGeneration(initial,enqueue);assert.equal(submitted,1);
    });
    let plan;
    await t.test('edit planner sees original card; selection still prevents whole-song replacement',async()=>{
      const context={run_id:first.run_id,duration:180,instruction:'接受整首重生成，换成纯音乐',brief:draft.card};
      const planner=async({context})=>{assert.equal(context.brief.theme,'毕业告别');const {prompt,lyric,...card}=context.brief;return {call:{tool:'music_generate',arguments:{prompt:'毕业告别，轻快流行，纯音乐，主歌到合唱氛围副歌',lyric:'',brief:{...card,vocal:'纯音乐，无人声'}}},message:'整首内容均可能变化'};};
      plan={...await interpret(context,planner),id:randomUUID(),run_id:first.run_id,duration:180,instruction:context.instruction,session_id:(await readChat(await store.runPath(first.run_id))).session_id};
      assert.equal(plan.status,'ready');
      assert.equal((await interpret({...context,range:[1,3]},planner)).status,'needs_clarification');
      await store.saveJSON(path.join(store.DATA,'edit-plans',`${plan.id}.json`),plan);
    });
    await t.test('regeneration is bound to the reviewed plan, parent and project; retries reuse candidate',async()=>{
      const request={project_id:project.id,request_id:plan.id,plan_id:plan.id,source_run_id:first.run_id,confirm_cost:true};
      await assert.rejects(submitGeneration({...request,source_run_id:'wrong'},enqueue),/源版本/);
      await assert.rejects(submitGeneration({...request,project_id:randomUUID()},enqueue),/不匹配/);
      const [candidate,duplicate]=await Promise.all([submitGeneration({...request,prompt:'客户端伪造提示词'},enqueue),submitGeneration({...request,request_id:randomUUID()},enqueue)]);
      assert.equal(candidate.run_id,duplicate.run_id);assert.equal(submitted,2);assert.equal(candidate.parent_version,first.run_id);
      const run=await store.runPath(candidate.run_id);
      assert.match(await readFile(path.join(run,'prompt.txt'),'utf8'),/纯音乐/);
      const snapshot=await briefs.versionBrief(candidate.run_id);assert.equal(snapshot.parent_version,first.run_id);assert.equal(snapshot.card.lyric,'');assert.equal(snapshot.card.vocal,'纯音乐，无人声');assert.equal(snapshot.feedback,plan.instruction);
      const versions=(await store.library()).projects[0].versions;assert.equal(versions.length,2);assert.equal(versions[1].parent_version,first.run_id);
      const chat=await readChat(run);assert.deepEqual(chat.messages,[]);assert.notEqual(chat.session_id,plan.session_id);
      const history=await readChat(run,plan.session_id);assert.ok(history.messages.some(m=>m.execution?.plan_id===plan.id));
      await submitGeneration(request,enqueue);assert.equal(submitted,2);
    });
  }finally{await rm(temporary,{recursive:true,force:true});}
});
