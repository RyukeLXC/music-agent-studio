"""Integration checks: real local upload/analysis; simulated paid generation; DAW export."""
import io
import json
import os
from pathlib import Path
import re
import subprocess
import time
import urllib.request
import uuid
import zipfile
import soundfile as sf
from playwright.sync_api import sync_playwright
from audio_pipeline import setup_ffmpeg

ROOT = Path(__file__).resolve().parent
STORE = ROOT / '.cache' / f'flow-test-{int(time.time())}'
STORE.mkdir(parents=True, exist_ok=True)
source = ROOT / 'runs/2026-12-22T01-26-08-075Z/analysis/source.wav'
wave, rate = sf.read(source, start=40*44100, stop=56*44100, dtype='float32', always_2d=True)
fixture = STORE / '上传流程验收.wav'
sf.write(fixture, wave, rate, subtype='PCM_24')
mp3 = STORE / 'fixture.mp3'
subprocess.run([setup_ffmpeg(), '-v', 'error', '-y', '-i', str(fixture), str(mp3)], check=True)
mock = STORE / 'mock-yinchao.mjs'
mock.write_text('''import {readFile,appendFile} from 'node:fs/promises';
const original=globalThis.fetch;
globalThis.fetch=async(input,options={})=>{
 const u=new URL(input instanceof URL?input.href:typeof input==='string'?input:input.url);
 if(u.hostname==='fixture.invalid')return new Response(await readFile(process.env.TEST_MP3),{headers:{'Content-Type':'audio/mpeg'}});
 if(u.hostname!=='open.yinchaoyongxian.com')return original(input,options);
 if(options.headers?.Authorization!=='Bearer local-test-key')throw new Error('Test refuses real credentials');
 if(u.pathname==='/api/v1/song/generate'){
   await appendFile(process.env.TEST_CALLS,'submit\\n');
   return Response.json({id:'local-test-task',task_type:'normal',choices:[]});
 }
 if(u.pathname==='/api/v1/task/query')return Response.json({id:'local-test-task',task_type:'normal',choices:[{
   id:'local-test-song',status:'done',title:'模拟生成验收',duration:16,
   audio_url:'https://fixture.invalid/audio.mp3',lyric:'干杯吧这一夜\\n把话都说成一声干杯\\n干杯吧别问明天\\n明天太远今晚我们还在\\n干杯吧'}]});
 throw new Error('Unexpected test API route');
};
''', encoding='utf-8')
env = dict(os.environ, MUSIC_AGENT_STORAGE_DIR=str(STORE), MUSIC_AGENT_PORT='8791',
           YINCHAO_API_KEY='local-test-key', NODE_OPTIONS=f'--import={mock.as_uri()}',
           TEST_MP3=str(mp3), TEST_CALLS=str(STORE/'calls.txt'), PYTHONIOENCODING='utf-8')
log = open(STORE/'server.log', 'w', encoding='utf-8')
server = subprocess.Popen(['node', str(ROOT/'server.mjs')], env=env, cwd=ROOT, stdout=log, stderr=log)
url = 'http://127.0.0.1:8791'
try:
    for _ in range(60):
        try:
            urllib.request.urlopen(url+'/api/library', timeout=1).close()
            break
        except Exception:
            time.sleep(.3)
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=r'C:\Program Files\Google\Chrome\Application\chrome.exe', headless=True)
        page = browser.new_page(viewport={'width':1440,'height':1050}, accept_downloads=True)
        errors=[]
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(url, wait_until='networkidle')
        page.screenshot(path=str(ROOT/'.cache/home-light.png'), full_page=True)
        assert page.locator('#home-view').is_visible()
        page.get_by_role('button', name='上传已有歌曲', exact=False).first.click()
        page.locator('#project-name').fill('流程验收项目')
        page.locator('#audio-file').set_input_files(fixture)
        page.screenshot(path=str(ROOT/'.cache/upload-light.png'), full_page=True)
        page.locator('#start-create').click()
        page.wait_for_selector('#progress-view:not([hidden])')
        page.screenshot(path=str(ROOT/'.cache/progress-light.png'), full_page=True)
        print('Real upload accepted; waiting for CPU separation and automatic lyric transcription.', flush=True)
        page.wait_for_function("!document.querySelector('#workspace-view').hidden && document.querySelector('#workspace-view').getAttribute('aria-busy') === 'false'", timeout=240000)
        assert page.locator('.track').count()==5
        assert '自动识别' in page.locator('#message').inner_text()
        assert page.locator('.lyric[data-index]').count()>0
        first_run=page.evaluate("new URLSearchParams(location.hash.slice(1)).get('run')")
        print('Upload -> separation -> transcription -> alignment -> workspace passed.', flush=True)
        page.locator('#add-version').click()
        page.locator('#mode-generate').click()
        page.locator('#prompt').fill('中文抒情摇滚，毕业挚友离别，沉稳有力，少量歌词与舒展旋律。')
        page.screenshot(path=str(ROOT/'.cache/generate-light.png'), full_page=True)
        submitted=[]
        page.on('request',lambda request: submitted.append(request.post_data_json) if request.url.endswith('/api/generate') and request.method=='POST' else None)
        page.locator('#start-create').click()
        page.wait_for_selector('#progress-view:not([hidden])')
        while not submitted:
            page.wait_for_timeout(100)
        duplicate=page.request.post(url+'/api/generate',data=submitted[0])
        assert duplicate.status==202
        page.reload(wait_until='networkidle')
        print('Mock generation submitted once; checking recovery after refresh and analysis.', flush=True)
        page.wait_for_function("!document.querySelector('#workspace-view').hidden && document.querySelector('#workspace-view').getAttribute('aria-busy') === 'false'", timeout=240000)
        second_run=page.evaluate("new URLSearchParams(location.hash.slice(1)).get('run')")
        assert second_run!=first_run
        assert (STORE/'calls.txt').read_text().splitlines()==['submit']
        data=page.request.get(url+'/api/library').json()
        assert len(data['projects'])==1 and len(data['projects'][0]['versions'])==2
        assert all(v['ready'] for v in data['projects'][0]['versions'])
        assert page.locator('#lyrics').evaluate('(e)=>e.clientHeight')<=520
        page.locator('#export-project').click()
        page.locator('#export-scope').select_option('all')
        with page.expect_download(timeout=60000) as info:
            page.locator('#confirm-export').click()
        archive=STORE/'verified-project.zip'
        info.value.save_as(archive)
        with zipfile.ZipFile(archive) as bundle:
            assert bundle.testzip() is None
            manifest=json.loads(bundle.read('manifest.json'))
            assert len(manifest['versions'])==2
            for version in manifest['versions']:
                folder=version['folder']
                rpp=bundle.read(folder+'/project.rpp').decode()
                assert rpp.count('<TRACK')==5
                references=re.findall(r'FILE "([^"]+)"',rpp)
                assert len(references)==5
                frames=set()
                for reference in references:
                    audio=sf.info(io.BytesIO(bundle.read(folder+'/'+reference)))
                    assert audio.samplerate==44100 and audio.channels==2 and audio.subtype=='FLOAT'
                    frames.add(audio.frames)
                assert len(frames)==1
                assert folder+'/lyrics.lrc' in bundle.namelist()
        assert not errors,errors
        page.locator('#export-dialog button[value=cancel]').click()
        page.locator('#home-button').click()
        page.get_by_role('button',name='流程验收项目',exact=False).click()
        page.wait_for_selector('#workspace-view:not([hidden])')
        page.set_viewport_size({'width':390,'height':844})
        page.screenshot(path=str(ROOT/'.cache/flows-mobile.png'),full_page=True)
        assert page.evaluate('document.documentElement.scrollWidth<=window.innerWidth')
        print(json.dumps({'passed':True,'upload_real_analysis':True,'generation_simulated_no_charge':True,
            'generation_submits':1,'project_versions':2,'exported_versions':2,'wav_tracks':10,
            'reaper_source_paths_verified':True,'browser_errors':errors,'test_store':str(STORE)},ensure_ascii=False),flush=True)
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=20)
    log.close()
