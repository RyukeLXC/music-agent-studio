export const briefDecisionFields=['purpose','theme','style','mood','instruments','vocal','song_plan','preserve','avoid'];
export const briefFields={purpose:'用途与受众',theme:'主题与故事',style:'风格',mood:'情绪与发展',instruments:'配器',vocal:'演唱方式',song_plan:'歌曲计划（时长、节奏、调性、段落）',preserve:'希望保留',avoid:'避免内容',prompt:'模型提示词',lyric:'歌词'};
export function briefText(card){
  const parts=briefDecisionFields.flatMap(key=>{
    const value=briefValue(card?.[key]);
    return value==='待定'?[]:[`${briefFields[key]}：${value}`];
  });
  const extra=String(card?.prompt||'').trim();
  if(extra&&briefValue(extra)!=='待定')parts.push(extra);
  return {prompt:parts.join('\n'),lyric:String(card?.lyric||'')};
}
export function briefValue(value){
  const text=String(value||'').trim();
  return text.replace(/(?:由|交给|让|请)\s*(?:agent|智能体|代理|模型|AI|你)\s*(?:来|自行|自由)?\s*(?:决定|选择|发挥|补充|细化|安排)|尚未确定|暂未确定|待.{0,12}(?:补充|确定|决定|细化)|未定|TBD|to be determined/gi,'待定')||'待定';
}
export function standardizeBrief(card){
  return {...card,...Object.fromEntries(briefDecisionFields.map(k=>[k,briefValue(card?.[k])]))};
}
