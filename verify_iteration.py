"""Bounded analyze/reason/edit/recheck loop, using synthetic PCM and a local LLM stub."""
import json
import os
import shutil
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
import urllib.error
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from playwright.sync_api import sync_playwright
from verify_edits import fixture

ROOT=Path(__file__).resolve().parent
contexts=[]


class Model(BaseHTTPRequestHandler):
    def log_message(self,*args):
        pass

    def do_POST(self):
        payload=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        c=json.loads(payload['messages'][-1]['content'])
        contexts.append(c)
        instruction=c['instruction']
        if c.get('type')=='audio_iteration':
            assert set(c['baseline']['tracks'])=={'mix','vocals','drums','bass','other'}
            assert 'band_energy_fraction' in c['latest']['tracks']['vocals']
            if '[cancel]' in instruction:
                time.sleep(1)
            base=c['baseline']['tracks'][c['track']]['rms_dbfs']
            now=c['latest']['tracks'][c['track']]['rms_dbfs']
            remaining=c['gain_objective']['target_delta_db']-(now-base) if c['gain_objective'] else -2
            gain=max(-2,min(2,remaining))
            if '[regression]' in instruction:
                gain=2
            args={'range':c['range'],'track':c['track'],'gain_db':gain,'edge_ms':20}
            if '[bad-scope]' in instruction:
                args['range']=[0,.5]
        else:
            args={'range':c['selection'],'track':'vocals','gain_db':-3,'edge_ms':20}
        message={'role':'assistant','content':'根据分析结果，建议按剩余RMS差值进行保守调整。','tool_calls':[{'id':'local','type':'function','function':{'name':'audio_gain','arguments':json.dumps(args)}}]}
        data=json.dumps({'choices':[{'message':message}]}).encode()
        self.send_response(200)
        self.send_header('Content-Type','application/json')
        self.send_header('Content-Length',str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def run():
    live=os.environ.get('MUSIC_AGENT_TEST_LIVE_CODEX')=='1'
    model=ThreadingHTTPServer(('127.0.0.1',0),Model)
    threading.Thread(target=model.serve_forever,daemon=True).start()
    with tempfile.TemporaryDirectory(prefix='music-auto-test-') as temporary:
        storage=Path(temporary)
        source,mix,rate=fixture(storage)
        original=(source/'analysis/source.wav').read_bytes()
        env={**os.environ,'MUSIC_AGENT_STORAGE_DIR':str(storage),'MUSIC_AGENT_PYTHON':sys.executable,'MUSIC_AGENT_PORT':'18793','MUSIC_AGENT_PLANNER':'api','MUSIC_AGENT_LLM_BASE_URL':f'http://127.0.0.1:{model.server_port}/v1','MUSIC_AGENT_LLM_MODEL':'local','MUSIC_AGENT_LLM_API_KEY':'local-test'}
        env.pop('YINCHAO_API_KEY',None)
        if live:
            env['MUSIC_AGENT_PLANNER']='codex'
            env['MUSIC_AGENT_CODEX_BIN']=shutil.which('codex') or 'codex'
        proc=subprocess.Popen(['node',str(ROOT/'server.mjs')],cwd=ROOT,env=env,stdout=subprocess.DEVNULL)
        base='http://127.0.0.1:18793'
        def request(route,data=None):
            req=urllib.request.Request(base+route,data=json.dumps(data).encode() if data is not None else None,headers={'Content-Type':'application/json'})
            with urllib.request.urlopen(req,timeout=30) as res:
                return json.load(res)
        def wait_job(id,stage=None):
            deadline=time.time()+150
            while time.time()<deadline:
                job=request('/api/iterations/job?id='+id)
                if stage and job['stage']==stage:
                    return job
                if not stage and job['status'] not in ['queued','running']:
                    return job
                time.sleep(.1)
            raise AssertionError('job timeout')
        def seed(instruction):
            return request('/api/agent/plan',{'run_id':'fixture','instruction':instruction,'call':{'tool':'audio_gain','arguments':{'range':[1,2],'track':'vocals','gain_db':-3,'edge_ms':20}}})
        def start(plan,rounds=2,confirm=True):
            return request('/api/iterations/start',{'plan_id':plan['id'],'max_rounds':rounds,'criterion':'gain_target','confirm_auto':confirm})
        try:
            for _ in range(100):
                try:
                    request('/api/tools')
                    break
                except OSError:
                    time.sleep(.1)
            with sync_playwright() as p:
                browser=p.chromium.launch(executable_path=r'C:\Program Files\Google\Chrome\Application\chrome.exe',headless=True)
                page=browser.new_page(viewport={'width':1360,'height':1100})
                errors=[]
                page.on('pageerror',lambda e:errors.append(str(e)))
                page.goto(base+'/#run=fixture',wait_until='networkidle')
                page.locator('#range-start').fill('1')
                page.locator('#range-end').fill('2')
                page.locator('#mode-agent-edit').click()
                page.locator('#instruction').fill('将选区人声音量降低3dB，其他部分保持。')
                page.locator('#agent-plan').click()
                page.wait_for_function("!document.getElementById('execute-edit').disabled",timeout=150000)
                plan=json.loads(page.locator('#edit-plan').text_content())
                assert not page.locator('#auto-iterate').is_checked()
                page.locator('#auto-iterate').check()
                assert '启动自动' in page.locator('#execute-edit').inner_text()
                page.locator('#execute-edit').click()
                page.wait_for_function("document.getElementById('iteration-state').textContent==='数值目标已达到'",timeout=180000)
                job=json.loads(page.locator('#iteration-json').text_content())
                assert job['status']=='completed' and job['objective_met']
                assert 1<=len(job['rounds'])<=2
                if not live:
                    assert len(job['rounds'])==2
                delta=job['latest']['tracks']['vocals']['rms_dbfs']-job['baseline']['tracks']['vocals']['rms_dbfs']
                assert abs(delta+3)<=.35
                assert all(r['accepted'] and r['report']['passed'] for r in job['rounds'])
                assert start(plan)['id']==job['id']
                assert len(request('/api/library')['projects'][0]['versions'])==1+len(job['rounds'])
                (ROOT/'output').mkdir(exist_ok=True)
                page.locator('.iteration-report').screenshot(path=str(ROOT/'output/automatic-iteration.png'))
                page.locator('#open-iteration-version').click()
                page.wait_for_function("!document.getElementById('edit-comparison').hidden")
                assert job['final_version'] in page.url
                assert not errors,errors
                browser.close()
            if live:
                assert (source/'analysis/source.wav').read_bytes()==original
                (ROOT/'output/automatic-live-job.json').write_text(json.dumps(job,ensure_ascii=False,indent=2),encoding='utf-8')
                print(json.dumps({'passed':True,'real_codex':True,'rounds':len(job['rounds']),'measured_delta_db':delta,'objective_met':True,'music_generation_calls':0}))
                return
            bad=seed('[bad-scope] lower vocals')
            failed=wait_job(start(bad)['id'])
            assert failed['status']=='failed' and not failed['rounds'] and failed['final_version']=='fixture'
            wrong=seed('[regression] lower vocals')
            stopped=wait_job(start(wrong)['id'])
            assert stopped['status']=='stopped' and len(stopped['rounds'])==1
            assert not stopped['rounds'][0]['accepted'] and stopped['final_version']=='fixture'
            cancel=seed('[cancel] lower vocals')
            id=start(cancel)['id']
            wait_job(id,'reasoning')
            request('/api/iterations/stop',{'id':id})
            cancelled=wait_job(id)
            assert cancelled['status']=='cancelled' and not cancelled['rounds']
            denied=seed('no consent')
            try:
                start(denied,confirm=False)
                raise AssertionError('missing consent accepted')
            except urllib.error.HTTPError as error:
                assert error.code==400
            assert (source/'analysis/source.wav').read_bytes()==original
            assert len([c for c in contexts if c.get('type')=='audio_iteration'])==5
            print(json.dumps({'passed':True,'measured_two_round_target':True,'outside_preservation':True,'scope_rejected':True,'regression_keeps_previous':True,'cancel':True,'explicit_opt_in':True,'idempotent_start':True,'browser_flow':True,'music_generation_calls':0}))
        finally:
            proc.terminate()
            proc.wait(timeout=10)
            model.shutdown()


if __name__=='__main__':
    run()
