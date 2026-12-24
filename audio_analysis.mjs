import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { ROOT,DATA,runPath,readJSON } from './storage.mjs';

export async function analyzeAudio(run_id,range){
  const source=await runPath(run_id),output=path.join(DATA,'audio-analysis',`${randomUUID()}.json`);
  const python=process.env.MUSIC_AGENT_PYTHON||path.join(ROOT,'.venv/Scripts/python.exe');
  await new Promise((resolve,reject)=>{
    const child=spawn(python,[path.join(ROOT,'audio_metrics.py'),'--run',source,'--range',...range.map(String),'--output',output],{cwd:ROOT,windowsHide:true,env:{...process.env,PYTHONIOENCODING:'utf-8'}});
    let error='';child.stderr.on('data',chunk=>{error=(error+chunk).slice(-2000);});
    child.on('error',reject);child.on('close',code=>code===0?resolve():reject(new Error(error.trim().split('\n').at(-1)||'音频分析失败')));
  });
  return readJSON(output);
}
