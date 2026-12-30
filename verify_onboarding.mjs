import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp,rm } from 'node:fs/promises';

test('connection setup and progressive creation, without external calls',async t=>{
  const temporary=await mkdtemp(path.join(os.tmpdir(),'music-onboarding-'));
  process.env.MUSIC_AGENT_STORAGE_DIR=temporary;
  process.env.MUSIC_AGENT_PLANNER='off';delete process.env.YINCHAO_API_KEY;delete process.env.MUSIC_AGENT_LLM_API_KEY;
  delete process.env.MUSIC_AGENT_LLM_BASE_URL;delete process.env.MUSIC_AGENT_LLM_MODEL;delete process.env.YINCHAO_BASE_URL;
  process.env.MUSIC_AGENT_PREVIEW='0';
  const config=await import('./runtime_config.mjs');
  const store=await import('./storage.mjs');
  const briefs=await import('./creative_brief.mjs');
  const {configuredPlanner}=await import('./agent_tools.mjs');
  const {handleEditRoute}=await import('./edit_backend.mjs');
  const {handleAppRoute}=await import('./app_backend.mjs');
  function response(){return {writeHead(){},end(body){this.data=JSON.parse(body);}};}
  try{
    await store.initStorage();
    await t.test('configuration validates atomically, exposes no keys, and switches planners live',async()=>{
      assert.equal(config.connectionStatus().onboarded,false);
      assert.throws(()=>config.configureConnections({action:'configure',audio:{api_key:'dummy-audio-secret'},agent:{mode:'api',base_url:'http://remote.invalid/v1',model:'mock'}}),/HTTPS/);
      assert.equal(process.env.YINCHAO_API_KEY,undefined);
      const status=config.configureConnections({action:'configure',audio:{api_key:'dummy-audio-secret'},agent:{mode:'api',base_url:'http://127.0.0.1:8000/v1',model:'local-model'}});
      assert.equal(status.generation_configured,true);assert.ok(configuredPlanner());
      assert.equal(JSON.stringify(status).includes('dummy-audio-secret'),false);
      assert.throws(()=>config.configureConnections({action:'configure',audio:{base_url:'https://changed.invalid'},agent:{mode:'off'}}),/重新输入/);
      assert.throws(()=>config.serviceUrl('https://example.invalid/v1?key=secret','API'),/不能包含/);
      const res=response();await handleEditRoute({method:'GET'},res,new URL('http://localhost/api/tools'));assert.equal(res.data.planner,'llm');
      config.configureConnections({action:'preview'});
      assert.equal(config.generationConfigured(),false);assert.equal(configuredPlanner(),null);
      const after=response();await handleEditRoute({method:'GET'},after,new URL('http://localhost/api/tools'));assert.equal(after.data.planner,'off');assert.equal(after.data.generation_configured,false);
    });
    await t.test('preview can guide and show a card, but cannot submit music even with an existing key',async()=>{
      let draft=await briefs.saveBrief({card:{}});assert.equal(draft.stage,'collecting');
      draft=await briefs.converseBrief({id:draft.id,revision:draft.revision,instruction:'一首毕业告别的歌'});
      assert.equal(draft.stage,'collecting');assert.equal(draft.preview,true);assert.match(draft.messages.at(-1).text,/送给谁/);
      await assert.rejects(briefs.confirmedBrief(draft.id,draft.revision),/先完成引导/);
      draft=await briefs.saveBrief({id:draft.id,revision:draft.revision,card:draft.card});assert.equal(draft.stage,'collecting');
      draft=await briefs.converseBrief({id:draft.id,revision:draft.revision,instruction:'送给同学，先温柔再充满希望，其他你决定'});
      assert.equal(draft.stage,'review');assert.match(draft.card.theme,/毕业告别/);assert.match(draft.card.purpose,/送给同学/);
      const req={method:'POST',headers:{'content-type':'application/json'},async *[Symbol.asyncIterator](){yield JSON.stringify({confirm_cost:true});}};
      await assert.rejects(handleAppRoute(req,response(),new URL('http://localhost/api/generate')),/预览/);
      assert.equal((await store.library()).projects.length,0);
    });
    await t.test('real planner flow asks before revealing the card, then stops after at most two followups',async()=>{
      config.configureConnections({action:'configure',audio:{},agent:{mode:'off'}});
      let draft=await briefs.saveBrief({card:{}});let turn=0;
      const planner=async({context,systemPrompt})=>{
        assert.equal(context.turn,++turn);
        if(turn<3)return {message:turn===1?'用于什么场景？':'演唱与时长有什么想法？'};
        assert.match(systemPrompt,/不再继续追问/);
        return {call:{tool:'music_brief',arguments:briefs.normalizeBrief({theme:'毕业告别',style:'流行',vocal:'合唱',song_plan:'3分钟'})},message:'已整理信息卡'};
      };
      for(const instruction of ['毕业告别','毕业典礼上给同学','合唱，3分钟']){
        draft=await briefs.converseBrief({id:draft.id,revision:draft.revision,instruction},planner);
        assert.equal(draft.stage,turn<3?'collecting':'review');
      }
      assert.equal(draft.messages.length,6);assert.equal(draft.preview,false);
      assert.match((await briefs.confirmedBrief(draft.id,draft.revision)).request.prompt,/合唱/);
      const restored=await store.readJSON(path.join(store.DATA,'creative-briefs',`${draft.id}.json`));assert.equal(restored.stage,'review');
    });
    await t.test('prompt and lyrics iterate without field cards and preserve manual edits and legacy requirements',async()=>{
      const {briefText}=await import('./web/brief_contract.js');
      const legacy={style:'抒情流行',instruments:'钢琴',vocal:'待定',prompt:'温暖克制',lyric:'[主歌]\n旧歌词'};
      let draft=await briefs.saveBrief({card:legacy});
      const restored=briefText(draft.card);
      draft=await briefs.saveBrief({id:draft.id,revision:draft.revision,card:{...restored,prompt:restored.prompt+'\n不要鼓组'}});
      draft=await briefs.converseBrief({id:draft.id,revision:draft.revision,instruction:'歌词改为第二版'},async({context,tools,systemPrompt})=>{
        assert.deepEqual(Object.keys(tools[0].parameters.properties),['prompt','lyric']);
        assert.match(systemPrompt,/完整提示词/);assert.match(context.prompt,/钢琴/);assert.match(context.prompt,/不要鼓组/);
        return {call:{tool:'music_brief',arguments:{prompt:context.prompt,lyric:'[主歌]\n第二版\n\n[副歌]\n继续'}},message:'已更新歌词'};
      });
      const confirmed=await briefs.confirmedBrief(draft.id,draft.revision);
      assert.equal(confirmed.request.prompt,restored.prompt+'\n不要鼓组');
      assert.equal(confirmed.request.lyric,'[主歌]\n第二版\n\n[副歌]\n继续');
      assert.equal((confirmed.request.prompt.match(/风格：/g)||[]).length,1);
      assert.doesNotMatch(confirmed.request.prompt,/待定/);
    });
    await t.test('undecided fields are labelled pending, may be confirmed, and do not trigger forced completion',async()=>{
      let draft=await briefs.saveBrief({card:{theme:'青春成长',style:'待定',vocal:'男声，语言由Agent决定'}});let calls=0;
      draft=await briefs.converseBrief({id:draft.id,revision:draft.revision,instruction:'其他先待定'},async({systemPrompt,context})=>{
        calls++;assert.match(systemPrompt,/不强制/);
        return {call:{tool:'music_brief',arguments:{...context.card,instruments:'由 Agent 决定',song_plan:''}},message:'没决定的先标待定'};
      });
      assert.equal(calls,1);assert.equal(draft.stage,'review');
      assert.equal(draft.card.instruments,'待定');assert.equal(draft.card.song_plan,'待定');assert.equal(draft.card.vocal,'男声，语言待定');
      const confirmed=await briefs.confirmedBrief(draft.id,draft.revision);
      assert.match(confirmed.request.prompt,/青春成长/);assert.doesNotMatch(confirmed.request.prompt,/风格：待定|配器：待定|歌曲计划.*：待定/);
    });
  }finally{await rm(temporary,{recursive:true,force:true});}
});
