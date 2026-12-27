import { mkdir, readFile, writeFile, rename, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.YINCHAO_BASE_URL||'https://open.yinchaoyongxian.com';
const TERMINAL = new Set(['done', 'fail', 'cancelled']);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export function finished(task, expected = 1) {
  return Array.isArray(task.choices) && task.choices.length >= expected &&
    task.choices.every(song => TERMINAL.has(song.status));
}

export function validatePayload(payload) {
  if (!['v3.5', 'v4.5'].includes(payload.model)) throw new Error('不支持的模型版本');
  if (payload.task_type !== 'normal' || payload.n !== 1) throw new Error('本轮仅支持 normal 模式、n=1');
  const promptLimit = payload.model === 'v4.5' ? 3000 : 1000;
  if (typeof payload.prompt !== 'string' || !payload.prompt.trim() || [...payload.prompt].length > promptLimit)
    throw new Error(`prompt 不可为空，且不能超过 ${promptLimit} 字符`);
  if (payload.lyric !== undefined && (typeof payload.lyric !== 'string' ||
      [...payload.lyric].length > (payload.model === 'v4.5' ? 5000 : 3000)))
    throw new Error('歌词超过当前模型长度限制');
}

async function save(file, data) {
  const tmp = `${file}.tmp`;
  await writeFile(tmp, JSON.stringify(data, null, 2), 'utf8');
  await rename(tmp, file);
}

// 授权头只发送到官方 API；任何重定向均不跟随，不在日志中输出密钥。
async function api(route, key, payload) {
  const res = await fetch(`${BASE}${route}`, {
    method: payload ? 'POST' : 'GET', redirect: 'error',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: payload ? JSON.stringify(payload) : undefined,
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`API HTTP ${res.status}（检查账户权限、余额和参数）`);
  const data = await res.json();
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('API 返回格式异常');
  return data;
}

function options(args) {
  const out = { submit: false, model: 'v4.5', prompt: path.join(ROOT, 'prompts/01-graduation.txt') };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--submit') out.submit = true;
    else if (['--prompt', '--lyric', '--model', '--resume', '--out'].includes(arg)) {
      if (!args[i + 1] || args[i + 1].startsWith('--')) throw new Error(`${arg} 缺少参数`);
      out[arg.slice(2)] = args[++i];
    } else throw new Error(`未知参数：${arg}`);
  }
  if (out.resume && out.submit) throw new Error('--resume 与 --submit 不能同时使用');
  return out;
}

async function downloadSongs(task, runDir) {
  let failures = 0;
  for (const [index, song] of task.choices.entries()) {
    if (song.status !== 'done') {
      console.log(`候选 ${index + 1}：${song.status}（错误详情见 task.json）`);
      failures++;
      continue;
    }
    const audioPath = path.join(runDir, `song-${index + 1}.mp3`);
    if (!song.audio_url) { console.log('已完成但缺少 audio_url，可稍后继续查询。'); failures++; continue; }
    try { await access(audioPath); console.log(`已有音频：${audioPath}`); continue; } catch {}
    // 结果下载不携带 API Key。仅保存完整音频，失败可通过 --resume 重试下载。
    const url = new URL(song.audio_url);
    if (url.protocol !== 'https:') throw new Error('结果音频 URL 必须使用 HTTPS');
    const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
    if (!res.ok) throw new Error(`音频下载 HTTP ${res.status}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    if (!bytes.length || /text\/|application\/json/i.test(res.headers.get('content-type') || ''))
      throw new Error('音频下载为空或返回了文本');
    await writeFile(`${audioPath}.part`, bytes);
    await rename(`${audioPath}.part`, audioPath);
    await writeFile(path.join(runDir, `song-${index + 1}-lyric.txt`), song.lyric || '', 'utf8');
    console.log(`歌曲：${song.title || '未命名'}；API 报告时长：${song.duration ?? '未知'} 秒`);
    console.log(`已保存：${audioPath}`);
  }
  if (failures) throw new Error(`${failures} 个候选失败、取消或缺少音频，详情见 task.json`);
}

async function main() {
  const opts = options(process.argv.slice(2));
  let payload;
  if (!opts.resume) {
    payload = { model: opts.model, task_type: 'normal', prompt: (await readFile(opts.prompt, 'utf8')).trim(), n: 1 };
    if (opts.lyric) payload.lyric = (await readFile(opts.lyric, 'utf8')).trim();
    validatePayload(payload);
    console.log(JSON.stringify(payload, null, 2));
    if (!opts.submit) { console.log('\n预览完成，未发送请求。加 --submit 才会提交一次付费生成。'); return; }
  }
  const key = process.env.YINCHAO_API_KEY?.trim();
  if (!key) throw new Error('请先在当前终端设置 YINCHAO_API_KEY（不要写进源代码）');
  const runDir = opts.resume ? path.resolve(opts.resume) : opts.out ? path.resolve(opts.out) : path.join(ROOT, 'runs', new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(runDir, { recursive: true });
  console.log(`本次记录：${runDir}`);
  const statePath = path.join(runDir, 'state.json');
  if (!opts.resume) {
    let exists = false;
    try { await access(statePath); exists = true; } catch {}
    if (exists) throw new Error('目录已有提交记录，禁止重复提交；请使用 --resume 查询原任务。');
  }
  let state;
  if (opts.resume) {
    state = JSON.parse(await readFile(statePath, 'utf8'));
    if (typeof state.task_id !== 'string' || !state.task_id.trim())
      throw new Error('没有已保存的 task_id；先检查控制台是否已创建任务，勿直接重复提交。');
  } else {
    await save(path.join(runDir, 'request.json'), payload);
    state = { phase: 'submitting', task_id: null, started_at: new Date().toISOString(), expected: payload.n };
    await save(statePath, state);
    // POST 无自动重试：超时可能已经扣费或创建任务，需先核对控制台。
    let task;
    try {
      task = await api('/api/v1/song/generate', key, payload);
    } catch (error) {
      console.error('提交未获得可确认的任务响应；不会自动重发。请先检查控制台任务记录。');
      throw error;
    }
    await save(path.join(runDir, 'submission.json'), task);
    if (typeof task.id !== 'string' || !task.id.trim()) throw new Error('响应缺少任务 ID，请核对 submission.json 和控制台；不会重发。');
    state = { ...state, phase: 'submitted', task_id: task.id };
    await save(statePath, state);
    console.log(`任务 ID：${task.id}`);
  }
  console.log(`恢复命令：node "${path.join(ROOT, 'generate.mjs')}" --resume "${runDir}"`);
  const deadline = Date.now() + 15 * 60_000;
  let queryFailures = 0;
  while (Date.now() < deadline) {
    let task;
    try {
      task = await api(`/api/v1/task/query?task_id=${encodeURIComponent(state.task_id)}`, key);
      queryFailures = 0;
    } catch (error) {
      queryFailures++;
      console.error(`查询失败 ${queryFailures}/3：${error.message}`);
      if (queryFailures >= 3) throw new Error('连续查询失败；任务不会重新提交，可用恢复命令继续查询。');
      await sleep(5000);
      continue;
    }
    if (task.id !== state.task_id) throw new Error('查询返回的任务 ID 不匹配');
    await save(path.join(runDir, 'task.json'), task);
    const choices = Array.isArray(task.choices) ? task.choices : [];
    console.log(`${new Date().toLocaleTimeString()} ${choices.length ? choices.map(s => s.status).join(', ') : '等待歌曲记录'}`);
    if (finished(task, state.expected || 1)) {
      state.phase = 'terminal';
      state.finished_at = new Date().toISOString();
      await save(statePath, state);
      await downloadSongs(task, runDir);
      state.phase = 'downloaded';
      await save(statePath, state);
      return;
    }
    await sleep(3000);
  }
  throw new Error('本地等待已达 15 分钟；远端任务未被取消，可用恢复命令继续查询。');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
