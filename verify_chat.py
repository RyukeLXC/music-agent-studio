"""Multi-turn UI + durable history + hard selection precedence; optional real Codex."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
import urllib.error
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from playwright.sync_api import sync_playwright
from verify_edits import fixture

ROOT=Path(__file__).resolve().parent
calls=[]


class MockLLM(BaseHTTPRequestHandler):
    def log_message(self,*args):
        pass

    def do_POST(self):
        payload=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        context=json.loads(payload['messages'][-1]['content'])
        calls.append(context)
        time.sleep(.6)
        instruction=context['instruction']
        if context.get('analyze_only'):
            assert 'rms_dbfs' in context['analysis']['tracks']['mix']
            message={'role':'assistant','content':'已读取RMS、峰值和频谱分析。数值不能替代试听；可先确认希望调整音量平衡，还是音色，再选择一次修改。'}
        elif not any(m['role']=='assistant' for m in context['history']):
            message={'role':'assistant','content':'你希望吉他在音量上更突出、音色更亮，还是改变演奏方式？目前other包含多种乐器，不能独立修改吉他。'}
        else:
            call={'tool':'audio_eq','arguments':{'range':[0,.5],'track':'other','frequency_hz':3000,'q':1,'gain_db':2,'edge_ms':20}}
            if '0.25' in instruction:
                call={'tool':'audio_gain','arguments':{'range':[.25,.75],'track':'vocals','gain_db':-3,'edge_ms':20}}
            message={'role':'assistant','content':'根据前面的补充，建议使用此工具。','tool_calls':[{'id':'mock-call','type':'function','function':{'name':call['tool'],'arguments':json.dumps(call['arguments'])}}]}
        body=json.dumps({'choices':[{'message':message}]}).encode()
        self.send_response(200)
        self.send_header('Content-Type','application/json')
        self.send_header('Content-Length',str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def run():
    live=os.environ.get('MUSIC_AGENT_TEST_LIVE_CODEX')=='1'
    mock=ThreadingHTTPServer(('127.0.0.1',0),MockLLM)
    threading.Thread(target=mock.serve_forever,daemon=True).start()
    with tempfile.TemporaryDirectory(prefix='music-chat-test-') as temporary:
        storage=Path(temporary)
        fixture(storage)
        env={**os.environ,'MUSIC_AGENT_STORAGE_DIR':str(storage),'MUSIC_AGENT_PYTHON':sys.executable,'MUSIC_AGENT_PORT':'18792',
             'MUSIC_AGENT_PLANNER':'codex' if live else 'api','MUSIC_AGENT_CODEX_BIN':shutil.which('codex') or 'codex',
             'MUSIC_AGENT_LLM_BASE_URL':f'http://127.0.0.1:{mock.server_port}/v1','MUSIC_AGENT_LLM_API_KEY':'mock-local-key','MUSIC_AGENT_LLM_MODEL':'mock'}
        env.pop('YINCHAO_API_KEY',None)
        proc=subprocess.Popen(['node',str(ROOT/'server.mjs')],cwd=ROOT,env=env,stdout=subprocess.DEVNULL)
        base='http://127.0.0.1:18792'
        def request(route,data=None):
            req=urllib.request.Request(base+route,data=json.dumps(data).encode() if data is not None else None,headers={'Content-Type':'application/json'})
            with urllib.request.urlopen(req,timeout=150) as res:
                return json.load(res)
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
                page.locator('#range-end').dispatch_event('change')
                page.get_by_role('button',name='描述这段修改',exact=True).click()
                assert page.locator('#agent-edit-panel').is_visible()
                assert '下方会出现' in page.locator('.agent-flow-guide').inner_text()
                assert '暂时还没有建议' in page.locator('#agent-suggestion').inner_text()
                assert '1.00—2.00' in page.locator('#agent-range-context').inner_text(), (page.locator('#agent-range-context').inner_text(),errors)
                page.locator('#instruction').press('Tab')
                assert '人声' in page.locator('#instruction').input_value()
                assert not request('/api/agent/chat?run=fixture')['messages']
                page.locator('#instruction').fill('吉他更激进一些，但我还没确定是改音量还是音色，先帮我弄清楚。')
                page.locator('#agent-plan').click()
                page.locator('#agent-replying').wait_for(state='visible')
                assert page.locator('#agent-chat-log').get_attribute('aria-busy')=='true'
                page.wait_for_function("document.querySelectorAll('.chat-assistant').length===1 && !document.getElementById('agent-plan').disabled",timeout=150000)
                question=page.locator('.chat-assistant').inner_text()
                assert page.locator('#agent-replying').is_hidden()
                assert page.locator('#execute-edit').is_hidden()
                page.locator('#instruction').fill('我来补充')
                assert question==page.locator('.chat-assistant').inner_text()
                page.locator('#instruction').fill('')
                page.locator('#instruction').press('Tab')
                assert page.locator('#instruction').input_value()
                assert question==page.locator('.chat-assistant').inner_text()
                page.locator('#instruction').fill('接受other里含有其他乐器。先用EQ把3kHz提高2dB，Q=1，边缘过渡20毫秒，时间按0到0.5秒做。')
                page.locator('#agent-plan').click()
                page.wait_for_function("!document.getElementById('execute-edit').disabled",timeout=150000)
                plan=json.loads(page.locator('#edit-plan').text_content())
                assert plan['call']['tool']=='audio_eq',plan
                assert plan['call']['arguments']['range']==[1,2],plan
                assert page.locator('.chat-message').count()==4
                stored=request('/api/agent/chat?run=fixture')
                assert len(stored['messages'])==4
                if not live:
                    assert len(calls)==2 and len(calls[1]['history'])==3
                    assert plan['selection_override']
                # Same message receipt returns the stored answer without a new model request.
                first=stored['messages'][0]
                repeat=request('/api/agent/chat',{'run_id':'fixture','instruction':first['text'],'range':first['selection'],'request_id':first['id']})
                assert len(repeat['chat']['messages'])==4
                if not live:
                    assert len(calls)==2
                page.reload(wait_until='domcontentloaded')
                page.locator('#mode-agent-edit').click()
                page.wait_for_function("document.querySelectorAll('.chat-message').length===4")
                page.locator('#instruction').fill('新的草稿不会清空历史')
                assert page.locator('.chat-message').count()==4
                page.locator('#instruction').fill('')
                # Reload clears the active waveform selection; text-only requests remain valid.
                assert '未附选区' in page.locator('#agent-range-context').inner_text()
                page.locator('#instruction').fill('只改0.25到0.75秒的人声音量，降低3dB，边缘20毫秒。')
                page.locator('#agent-plan').click()
                page.wait_for_function("!document.getElementById('execute-edit').disabled",timeout=150000)
                language_plan=json.loads(page.locator('#edit-plan').text_content())
                assert language_plan['call']['arguments']['range']==[.25,.75],language_plan
                assert language_plan['range_source']=='language'
                (ROOT/'output').mkdir(exist_ok=True)
                page.locator('#agent-edit-panel').screenshot(path=str(ROOT/'output/multiturn-chat.png'))
                page.set_viewport_size({'width':390,'height':844})
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
                page.locator('#agent-edit-panel').screenshot(path=str(ROOT/'output/multiturn-chat-mobile.png'))
                page.locator('#execute-edit').click()
                page.wait_for_function("!document.getElementById('edit-comparison').hidden")
                assert '已通过' in page.locator('#edit-result').inner_text()
                child_id=page.url.split('#run=')[-1]
                inherited=request('/api/agent/chat?run='+child_id)
                assert inherited['messages']==[]
                history=request('/api/agent/chat?run=fixture')
                assert len(history['messages'])==7
                assert history['messages'][-1]['execution']['result_version']==child_id
                original_session=history['session_id']
                page.locator('#mode-agent-edit').click()
                page.locator('#new-chat-session').click()
                page.wait_for_function("document.querySelectorAll('.chat-message').length===0")
                fresh=request('/api/agent/chat?run='+child_id)
                assert fresh['session_id']!=original_session and fresh['messages']==[]
                page.locator('#instruction').fill('这是独立新窗口，先帮我讨论音量修改的目标。')
                page.locator('#agent-plan').click()
                page.wait_for_function("document.querySelectorAll('.chat-assistant').length===1 && !document.getElementById('agent-plan').disabled",timeout=150000)
                if not live:
                    assert len(calls[-1]['history'])==1
                page.locator('#chat-session-select').select_option(original_session)
                page.wait_for_function("document.querySelectorAll('.chat-message').length===7")
                page.locator('#archive-chat-session').click()
                page.wait_for_function("document.querySelectorAll('.chat-message').length!==7")
                page.locator('#chat-session-filter').select_option('archived')
                page.wait_for_function("document.querySelectorAll('.chat-message').length===7")
                assert page.locator('#instruction').is_disabled()
                page.locator('#restore-chat-session').click()
                page.wait_for_function("!document.getElementById('instruction').disabled")
                page.locator('#delete-chat-session').click()
                page.wait_for_function("document.querySelectorAll('.chat-message').length!==7")
                page.locator('#chat-session-filter').select_option('deleted')
                page.wait_for_function("document.querySelectorAll('.chat-message').length===7")
                assert page.locator('#instruction').is_disabled()
                page.locator('#restore-chat-session').click()
                page.wait_for_function("!document.getElementById('instruction').disabled")
                page.reload(wait_until='domcontentloaded')
                page.locator('#mode-agent-edit').click()
                page.wait_for_function("document.querySelectorAll('.chat-message').length===7")
                page.locator('#selection-scope').select_option('vocals')
                page.locator('#range-start').fill('1')
                page.locator('#range-end').fill('2')
                page.locator('#range-end').dispatch_event('change')
                assert page.locator('.track.selection-target').count()==1
                assert page.locator('.track.selection-target').get_attribute('data-track')=='vocals'
                assert '人声' in page.locator('#agent-range-context').inner_text()
                assert page.locator('#edit-track').input_value()=='vocals'
                page.locator('canvas[data-track="drums"]').scroll_into_view_if_needed()
                box=page.locator('canvas[data-track="drums"]').bounding_box()
                page.mouse.move(box['x']+box['width']*.2,box['y']+20)
                page.mouse.down()
                page.mouse.move(box['x']+box['width']*.7,box['y']+20,steps=6)
                page.mouse.up()
                assert page.locator('.track.selection-target').count()==1
                assert page.locator('.track.selection-target').get_attribute('data-track')=='drums'
                page.locator('#selection-scope').select_option('all')
                assert page.locator('.track.selection-target').count()==5
                assert '全部音轨' in page.locator('#agent-range-context').inner_text()
                page.locator('#agent-edit-panel').screenshot(path=str(ROOT/'output/chat-sessions.png'))
                page.locator('#new-chat-session').click()
                page.wait_for_function("document.querySelectorAll('.chat-message').length===0")
                assert page.locator('#agent-chat-log').is_hidden()
                assert page.locator('#auto-iterate').count()==0
                guide_box=page.locator('.agent-flow-guide').bounding_box()
                input_box=page.locator('#instruction').bounding_box()
                examples_box=page.locator('#agent-examples').bounding_box()
                assert input_box['height']>=170
                assert 0<input_box['y']-(guide_box['y']+guide_box['height'])<140
                assert examples_box['y']>input_box['y']+input_box['height']
                page.locator('#agent-edit-panel').screenshot(path=str(ROOT/'output/chat-input-empty.png'))
                before_versions=len(request('/api/library')['projects'][0]['versions'])
                page.locator('#analysis-prompt').click()
                assert page.locator('#instruction').input_value()=='先分析音频并给我建议'
                assert len(request('/api/library')['projects'][0]['versions'])==before_versions
                page.locator('#agent-plan').click()
                page.wait_for_function("document.querySelectorAll('.chat-assistant').length===1 && !document.getElementById('agent-plan').disabled",timeout=150000)
                analysis_chat=request('/api/agent/chat?run='+child_id)
                reply=analysis_chat['messages'][-1]
                assert reply['analysis']['source_version']==child_id
                assert reply['analysis']['human_listening_verified'] is False
                assert len(reply['analysis']['tracks'])==5
                assert len(request('/api/library')['projects'][0]['versions'])==before_versions
                assert page.locator('#agent-chat-log').is_visible()
                if not live:
                    assert reply['plan']['status']=='analysis_ready'
                    assert page.locator('#execute-edit').is_hidden()
                page.locator('#agent-edit-panel').screenshot(path=str(ROOT/'output/chat-analysis-advice.png'))
                try:
                    request('/api/iterations/start',{'plan_id':reply['plan']['id'],'max_rounds':3,'confirm_auto':True})
                    raise AssertionError('automatic iterations still enabled')
                except urllib.error.HTTPError as error:
                    assert error.code==400
                assert not errors,errors
                browser.close()
            print(json.dumps({'passed':True,'multiturn':True,'history_survives_typing_and_reload':True,'selection_priority':True,'language_only':True,'tab_example':True,'child_history':True,'session_create_switch_archive_delete_restore':True,'single_and_all_tracks':True,'empty_input_layout':True,'analysis_advice_without_edit':True,'multiple_iterations_disabled':True,'real_codex':live,'music_generation_calls':0}))
        finally:
            proc.terminate()
            proc.wait(timeout=10)
            mock.shutdown()


if __name__=='__main__':
    run()
