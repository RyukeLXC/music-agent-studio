export const briefDecisionFields=['purpose','theme','style','mood','instruments','vocal','song_plan','preserve','avoid'];
export function briefValue(value){
  const text=String(value||'').trim();
  return text.replace(/(?:由|交给|让|请)\s*(?:agent|智能体|代理|模型|AI|你)\s*(?:来|自行|自由)?\s*(?:决定|选择|发挥|补充|细化|安排)|尚未确定|暂未确定|待.{0,12}(?:补充|确定|决定|细化)|未定|TBD|to be determined/gi,'待定')||'待定';
}
export function standardizeBrief(card){
  return {...card,...Object.fromEntries(briefDecisionFields.map(k=>[k,briefValue(card?.[k])]))};
}
