import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readdir, readFile, writeFile, stat, realpath, mkdir, rename } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { RUNS, initStorage } from './storage.mjs';
import { handleAppRoute } from './app_backend.mjs';
import { handleEditRoute } from './edit_backend.mjs';
import { connectionStatus,configureConnections } from './runtime_config.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const runsRoot = RUNS;
const port = Number(process.env.MUSIC_AGENT_PORT || 8791);
const host = `http://127.0.0.1:${port}`;
const types = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8',
  '.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8',
  '.mp3':'audio/mpeg','.wav':'audio/wav','.zip':'application/zip','.lrc':'text/plain; charset=utf-8','.txt':'text/plain; charset=utf-8'};

function json(res, status, value) {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  res.end(JSON.stringify(value));
}
async function runPath(id) {
  if (!id || !/^[\w.-]+$/.test(id)) throw new Error('无效作品 ID');
  const target = await realpath(path.join(runsRoot, id));
  if (path.dirname(target) !== await realpath(runsRoot)) throw new Error('作品路径越界');
  return target;
}
async function safeFile(run, relative) {
  const file = await realpath(path.resolve(run, relative));
  if (!file.startsWith(run + path.sep)) throw new Error('文件路径越界');
  return file;
}
async function body(req) {
  if (req.headers.origin && req.headers.origin !== host) throw new Error('请求来源不匹配');
  if (!req.headers['content-type']?.startsWith('application/json')) throw new Error('需要 JSON 请求');
  let value = '';
  for await (const chunk of req) {
    value += chunk;
    if (Buffer.byteLength(value) > 200_000) throw new Error('请求过大');
  }
  return JSON.parse(value);
}
async function save(file, data) {
  await writeFile(file+'.tmp',JSON.stringify(data,null,2),'utf8');
  await rename(file+'.tmp',file);
}
async function sendFile(req, res, file, extra = {}) {
  const info = await stat(file);
  const headers = {'Content-Type':types[path.extname(file)]||'application/octet-stream',
    'Accept-Ranges':'bytes','Cache-Control':'no-cache','X-Content-Type-Options':'nosniff',...extra};
  let start=0,end=info.size-1,status=200;
  if(req.headers.range) {
    const match=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if(!match || (!match[1]&&!match[2])) {res.writeHead(416,{'Content-Range':`bytes */${info.size}`});res.end();return;}
    if(!match[1]) start=Math.max(0,info.size-Number(match[2]));
    else {start=Number(match[1]); if(match[2])end=Math.min(end,Number(match[2]));}
    if(start>end||start>=info.size) {res.writeHead(416,{'Content-Range':`bytes */${info.size}`});res.end();return;}
    status=206;headers['Content-Range']=`bytes ${start}-${end}/${info.size}`;
  }
  headers['Content-Length']=info.size===0?0:end-start+1;
  res.writeHead(status,headers);
  if(req.method==='HEAD'||!info.size){res.end();return;}
  const stream=createReadStream(file,{start,end});
  stream.on('error',()=>res.destroy());
  res.on('close',()=>stream.destroy());
  stream.pipe(res);
}

await initStorage();
const server=http.createServer(async(req,res)=>{
  try {
    const url=new URL(req.url,host);
    if(url.pathname==='/api/connections'&&req.method==='GET'){json(res,200,connectionStatus());return;}
    if(url.pathname==='/api/connections'&&req.method==='POST'){json(res,200,configureConnections(await body(req)));return;}
    if(await handleEditRoute(req,res,url)) return;
    if(await handleAppRoute(req,res,url,sendFile)) return;
    if(url.pathname==='/api/projects' && req.method==='GET') {
      const projects=[];
      for(const folder of await readdir(runsRoot,{withFileTypes:true})) {
        if(!folder.isDirectory())continue;
        try {
          const run=await runPath(folder.name);
          const task=JSON.parse(await readFile(path.join(run,'task.json'),'utf8'));
          const song=task.choices?.find(s=>s.status==='done');
          if(!song)continue;
          const ready=await stat(path.join(run,'analysis/project.json')).then(()=>true,()=>false);
          projects.push({id:folder.name,title:song.title,duration:song.duration,ready});
        } catch {}
      }
      json(res,200,projects.reverse());return;
    }
    if(url.pathname==='/api/project' && req.method==='GET') {
      const run=await runPath(url.searchParams.get('run'));
      const project=JSON.parse(await readFile(path.join(run,'analysis/project.json'),'utf8'));
      const origin=await readFile(path.join(run,'generation-origin.json'),'utf8').then(JSON.parse,error=>{if(error.code==='ENOENT')return null;throw error;});
      json(res,200,origin?{...project,parent_version:origin.parent_version,regenerated:true}:project);return;
    }
    if(url.pathname==='/api/file' && ['GET','HEAD'].includes(req.method)) {
      const run=await runPath(url.searchParams.get('run'));
      const relative=url.searchParams.get('path')||'';
      if(!/\.(mp3|wav|lrc|json|txt)$/.test(relative))throw new Error('不支持的文件类型');
      await sendFile(req,res,await safeFile(run,relative));return;
    }
    if(url.pathname==='/api/lyrics' && req.method==='POST') {
      const data=await body(req);const run=await runPath(data.run_id);
      const project=JSON.parse(await readFile(path.join(run,'analysis/project.json'),'utf8'));
      if(!Array.isArray(data.lines)||!data.lines.length||data.lines.length>500)throw new Error('歌词行数异常');
      let previous=-1;
      for(const line of data.lines) {
        if(!Number.isFinite(line.start)||!Number.isFinite(line.end)||line.start<0||line.end<=line.start||
          line.end>project.tracks[0].duration+.1||line.start<previous||typeof line.text!=='string'||line.text.length>500)
          throw new Error('时间需递增，结束需晚于开始，且不可超出歌曲时长');
        previous=line.start;
      }
      const saved={input:'manual',source_alignment:data.source_alignment,lines:data.lines,
        edited_at:new Date().toISOString(),note:'Manually edited timing; not an automatic accuracy guarantee.'};
      const history=path.join(run,'analysis/lyric-history');await mkdir(history,{recursive:true});
      await save(path.join(history,`${Date.now()}.json`),saved);
      await save(path.join(run,'analysis/alignment-manual.json'),saved);
      json(res,200,{saved:true});return;
    }
    if(url.pathname==='/api/edit-requests' && req.method==='POST') {
      const data=await body(req);const run=await runPath(data.run_id);
      const project=JSON.parse(await readFile(path.join(run,'analysis/project.json'),'utf8'));
      const duration=project.tracks[0].duration;
      if(typeof data.instruction!=='string'||!data.instruction.trim()||data.instruction.length>3000)throw new Error('请填写修改意见');
      if(data.range!==null&&(!Array.isArray(data.range)||data.range.length!==2||!data.range.every(Number.isFinite)||
        data.range[0]<0||data.range[1]>duration||data.range[1]<=data.range[0]))throw new Error('选区无效');
      const dir=path.join(run,'edit-requests');await mkdir(dir,{recursive:true});
      const id=`${Date.now()}`;
      await save(path.join(dir,`${id}.json`),{id,source_version:data.run_id,range:data.range,
        instruction:data.instruction.trim(),created_at:new Date().toISOString(),status:'recorded_not_executed'});
      json(res,200,{id,status:'recorded_not_executed'});return;
    }
    const publicFiles={'/':'index.html','/app.js':'app.js','/brief.js':'brief.js','/brief_contract.js':'brief_contract.js','/connections.js':'connections.js','/edit.js':'edit.js','/editor_modes.js':'editor_modes.js','/style.css':'style.css'};
    if(['GET','HEAD'].includes(req.method)&&publicFiles[url.pathname]) {
      await sendFile(req,res,path.join(root,'web',publicFiles[url.pathname]));return;
    }
    json(res,404,{error:'未找到资源'});
  } catch(error) {
    json(res,error.code==='ENOENT'?404:400,{error:error.code==='ENOENT'?'结果尚未生成':error.message});
  }
});
server.listen(port,'127.0.0.1',()=>console.log(`作品页面：${host}`));
