import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdir, readFile, readdir, writeFile, rename, realpath, stat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

export const ROOT=path.dirname(fileURLToPath(import.meta.url));
export const STORAGE=process.env.MUSIC_AGENT_STORAGE_DIR?path.resolve(process.env.MUSIC_AGENT_STORAGE_DIR):ROOT;
export const RUNS=path.join(STORAGE,'runs'),DATA=path.join(STORAGE,'.data');
const libraryFile=path.join(DATA,'library.json');let transaction=Promise.resolve();
export const exists=file=>stat(file).then(()=>true,()=>false);
export async function readJSON(file,fallback){try{return JSON.parse(await readFile(file,'utf8'));}catch(error){if(error.code==='ENOENT'&&fallback!==undefined)return fallback;throw error;}}
export async function saveJSON(file,value){await mkdir(path.dirname(file),{recursive:true});const temp=`${file}.${randomUUID()}.tmp`;await writeFile(temp,JSON.stringify(value,null,2),'utf8');await rename(temp,file);}
export function editLibrary(fn){const result=transaction.then(async()=>{const lib=await readJSON(libraryFile,{projects:[]});const value=await fn(lib);await saveJSON(libraryFile,lib);return value;});transaction=result.catch(()=>{});return result;}
export async function library(){await transaction;return readJSON(libraryFile,{projects:[]});}
export async function runPath(id){if(!id||!/^[\w.-]+$/.test(id))throw new Error('无效版本ID');const target=await realpath(path.join(RUNS,id));if(path.dirname(target)!==await realpath(RUNS))throw new Error('版本路径越界');return target;}
export async function initStorage(){
  await mkdir(RUNS,{recursive:true});await mkdir(DATA,{recursive:true});
  await editLibrary(async lib=>{
    const known=new Set(lib.projects.flatMap(p=>p.versions.map(v=>v.id)));
    for(const folder of await readdir(RUNS,{withFileTypes:true})){
      if(!folder.isDirectory()||known.has(folder.name))continue;
      const task=await readJSON(path.join(RUNS,folder.name,'task.json'),{});const song=task.choices?.find(s=>s.status==='done');if(!song)continue;
      const graduation=['2026-12-22T01-08-07-518Z','2026-12-22T01-26-08-075Z'].includes(folder.name);
      let project=graduation?lib.projects.find(p=>p.id==='graduation-farewell'):null;
      if(!project){project={id:graduation?'graduation-farewell':randomUUID(),title:graduation?'毕业告别':song.title||'导入作品',created_at:new Date().toISOString(),versions:[]};lib.projects.push(project);}
      project.versions.push({id:folder.name,label:`版本 ${project.versions.length+1} · ${song.title||'已有歌曲'}`,source:'generated',created_at:new Date(task.create_at*1000||Date.now()).toISOString()});
    }
  });
}
export async function createProject(title){if(typeof title!=='string'||!title.trim()||title.length>80)throw new Error('项目名需要1—80个字符');return editLibrary(lib=>{const p={id:randomUUID(),title:title.trim(),created_at:new Date().toISOString(),versions:[]};lib.projects.unshift(p);return p;});}
export async function findVersion(id){for(const project of (await library()).projects){const version=project.versions.find(v=>v.id===id);if(version)return {project,version};}throw new Error('版本不存在');}
export async function addVersion(projectId,source,requestId){
  if(typeof requestId!=='string'||!/^[-\w]{8,100}$/.test(requestId))throw new Error('缺少有效请求标识');
  return editLibrary(async lib=>{const project=lib.projects.find(p=>p.id===projectId);if(!project)throw new Error('项目不存在');const previous=project.versions.find(v=>v.request_id===requestId);if(previous)return {...previous,reused:true};
    const v={id:`${new Date().toISOString().replace(/[:.]/g,'-')}-${randomUUID().slice(0,8)}`,label:`版本 ${project.versions.length+1} · ${source==='uploaded'?'上传音频':'提示词生成'}`,source,request_id:requestId,created_at:new Date().toISOString()};await mkdir(path.join(RUNS,v.id),{recursive:true});project.versions.push(v);return v;});
}
