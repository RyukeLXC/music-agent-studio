"""Synthetic PCM + HTTP + browser regression. No paid requests or model runs."""
import json
import os
import shutil
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import urllib.request
import urllib.error
import numpy as np
import soundfile as sf
from audio_edit import edit

ROOT = Path(__file__).resolve().parent


def fixture(storage):
    source = storage / 'runs' / 'fixture'
    folder = source / 'analysis'
    folder.mkdir(parents=True)
    rate = 44100
    t = np.arange(rate*3)/rate
    tracks = []
    mix = np.zeros((len(t), 2), dtype='float32')
    for i, name in enumerate(['vocals', 'drums', 'bass', 'other']):
        signal = np.stack([.04*np.sin(2*np.pi*(200+i*200)*t)]*2, axis=1).astype('float32')
        mix += signal
        relative = f'analysis/stems/htdemucs/source/{name}.wav'
        file = source / relative
        file.parent.mkdir(parents=True, exist_ok=True)
        sf.write(file, signal, rate, subtype='FLOAT')
        tracks.append({'id': name, 'file': relative, 'duration': 3, 'peaks': [.1]*30})
    sf.write(folder/'source.wav', mix, rate, subtype='FLOAT')
    tracks.insert(0, {'id': 'mix', 'file': 'analysis/source.wav', 'duration': 3, 'peaks': [.1]*30})
    checks = {'duration_seconds': 3, 'sample_rate': rate, 'channels': 2, 'stem_frame_counts_match': True,
              'near_full_scale_sample_ratio': 0, 'quiet_intervals_below_minus60db_longer_than_2s': []}
    (folder/'project.json').write_text(json.dumps({'title': 'Fixture', 'model': 'uploaded', 'tracks': tracks, 'checks': checks}), encoding='utf-8')
    for name in ['mix', 'vocals']:
        (folder/f'alignment-{name}.json').write_text(json.dumps({'lines': [{'start': .2, 'end': 1, 'text': 'test'}]}), encoding='utf-8')
    (folder/'alignment-comparison.json').write_text('{"lines": []}', encoding='utf-8')
    (source/'task.json').write_text(json.dumps({'choices': [{'status': 'done', 'title': 'Fixture', 'duration': 3}]}), encoding='utf-8')
    (storage/'.data').mkdir()
    (storage/'.data/library.json').write_text(json.dumps({'projects': [{'id': 'fixture-project', 'title': 'Fixture', 'versions': [{'id': 'fixture', 'label': 'Original'}]}]}), encoding='utf-8')
    return source, mix, rate


def run():
    with tempfile.TemporaryDirectory(prefix='music-edit-test-') as temporary:
        storage = Path(temporary)
        source, mix, rate = fixture(storage)
        original = (source/'analysis/source.wav').read_bytes()
        calls = [
            ('audio.gain', {'range': [1, 2], 'track': 'vocals', 'gain_db': -3, 'edge_ms': 20}),
            ('audio.fade', {'range': [2, 3], 'track': 'mix', 'direction': 'out'}),
            ('audio.eq', {'range': [1, 2], 'track': 'vocals', 'frequency_hz': 200, 'q': 1, 'gain_db': -4, 'edge_ms': 20}),
            ('audio.cut', {'range': [1, 2], 'crossfade_ms': 20})]
        for index, (tool, args) in enumerate(calls):
            dest = storage/f'unit-{index}'
            report = edit(source, dest, tool, args)
            assert report['passed'] and all(c['prefix_exact'] and c['suffix_exact'] for c in report['tracks'])
            audio, _ = sf.read(dest/'analysis/source.wav', dtype='float32', always_2d=True)
            if tool == 'audio.cut':
                assert len(audio) == len(mix)-rate-round(.02*rate)
            else:
                assert not np.array_equal(audio, mix)
        assert (source/'analysis/source.wav').read_bytes() == original
        # A pre-existing loud input must fail publication if gain introduces clipping.
        loud = mix * 6
        sf.write(source/'analysis/source.wav', loud, rate, subtype='FLOAT')
        try:
            edit(source, storage/'clipping', 'audio.gain', {'range': [1, 2], 'track': 'mix', 'gain_db': 12, 'edge_ms': 20})
            raise AssertionError('clipping accepted')
        except ValueError as error:
            assert '峰值' in str(error)
        (source/'analysis/source.wav').write_bytes(original)
        server_env = {**os.environ, 'MUSIC_AGENT_STORAGE_DIR': str(storage), 'MUSIC_AGENT_PYTHON': sys.executable, 'MUSIC_AGENT_PORT': '18791'}
        for key in ['YINCHAO_API_KEY', 'MUSIC_AGENT_LLM_API_KEY', 'MUSIC_AGENT_LLM_BASE_URL', 'MUSIC_AGENT_LLM_MODEL']:
            server_env.pop(key, None)
        live_agent = os.environ.get('MUSIC_AGENT_TEST_LIVE_CODEX') == '1'
        server_env['MUSIC_AGENT_PLANNER'] = 'codex' if live_agent else 'off'
        if live_agent:
            server_env['MUSIC_AGENT_CODEX_BIN'] = shutil.which('codex') or 'codex'
        proc = subprocess.Popen(['node', str(ROOT/'server.mjs')], cwd=ROOT, env=server_env, stdout=subprocess.DEVNULL)
        base = 'http://127.0.0.1:18791'
        def request(route, data=None):
            req = urllib.request.Request(base+route, data=None if data is None else json.dumps(data).encode(), headers={'Content-Type': 'application/json'})
            with urllib.request.urlopen(req, timeout=60) as response:
                return json.load(response)
        try:
            for _ in range(100):
                try:
                    request('/api/tools')
                    break
                except (OSError, urllib.error.URLError):
                    time.sleep(.1)
            plan = request('/api/agent/plan', {'run_id': 'fixture', 'call': {'tool':'audio_gain','arguments':{'range':[1,2],'track':'vocals','gain_db':-3,'edge_ms':20}}})
            payload = {'plan_id': plan['id'], 'confirm': True}
            result = request('/api/agent/execute', payload)
            assert result['report']['passed']
            assert request('/api/agent/execute', payload)['run_id'] == result['run_id']
            assert len(request('/api/library')['projects'][0]['versions']) == 2
            try:
                request('/api/agent/execute', {'plan_id': plan['id']})
                raise AssertionError('confirmation bypass')
            except urllib.error.HTTPError as error:
                assert error.code == 400
            from playwright.sync_api import sync_playwright
            with sync_playwright() as p:
                browser = p.chromium.launch(executable_path=r'C:\Program Files\Google\Chrome\Application\chrome.exe', headless=True)
                page = browser.new_page(viewport={'width': 1360, 'height': 1000})
                errors = []
                page.on('pageerror', lambda error: errors.append(str(error)))
                page.goto(base+'/#run=fixture', wait_until='networkidle')
                page.locator('#range-start').fill('1')
                page.locator('#range-end').fill('2')
                page.locator('#range-end').dispatch_event('change')
                assert page.locator('#instruction').is_hidden()
                assert page.locator('#manual-plan').count() == 0
                assert '不调用 Agent' in page.locator('#manual-edit-panel').inner_text()
                page.locator('#manual-apply').click()
                page.wait_for_function("!document.getElementById('edit-comparison').hidden")
                page.locator('#compare-a').click()
                page.wait_for_function("document.getElementById('compare-a').classList.contains('active')")
                page.locator('#compare-player').evaluate('(audio)=>audio.currentTime=1.5')
                page.locator('#compare-b').click()
                page.wait_for_function("document.getElementById('compare-b').classList.contains('active')")
                assert abs(page.locator('#compare-player').evaluate('(audio)=>audio.currentTime')-1.5) < .05
                (ROOT/'output').mkdir(exist_ok=True)
                page.screenshot(path=str(ROOT/'output/editor-desktop.png'), full_page=True)
                page.set_viewport_size({'width': 390, 'height': 844})
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
                page.screenshot(path=str(ROOT/'output/editor-mobile.png'), full_page=True)
                page.locator('#undo-edit').click()
                page.wait_for_function("document.getElementById('edit-comparison').hidden")
                assert '#run=fixture' in page.url
                page.locator('#mode-agent-edit').click()
                assert page.locator('#manual-edit-panel').is_hidden()
                assert page.locator('#instruction').is_visible()
                if live_agent:
                    assert '本机 Codex' in page.locator('#planner-mode').inner_text()
                    page.locator('#range-start').fill('1')
                    page.locator('#range-end').fill('2')
                    page.locator('#range-end').dispatch_event('change')
                    page.locator('#instruction').fill('这段歌声有点盖过伴奏，稍微收一点，其他位置保留。')
                    page.locator('#agent-plan').click()
                    page.wait_for_function("!document.getElementById('execute-edit').disabled", timeout=150000)
                    assert '人声' in page.locator('#suggestion-summary').inner_text()
                    page.locator('#edit-plan').evaluate('(element)=>element.closest("details").open=true')
                    llm_plan=json.loads(page.locator('#edit-plan').inner_text())
                    assert llm_plan['planner']=='llm' and llm_plan['call']['tool']=='audio_gain'
                    assert llm_plan['call']['arguments']['gain_db'] < 0
                    assert llm_plan['call']['arguments']['range'] == [1,2]
                    (ROOT/'output/live-agent-plan.json').write_text(json.dumps(llm_plan,ensure_ascii=False,indent=2),encoding='utf-8')
                    page.locator('#edit-plan').evaluate('(element)=>element.closest("details").open=false')
                    page.screenshot(path=str(ROOT/'output/agent-connected.png'), full_page=True)
                    page.set_viewport_size({'width':1360,'height':1000})
                    page.locator('#execute-edit').click()
                    page.wait_for_function("!document.getElementById('edit-comparison').hidden")
                    assert '已通过' in page.locator('#edit-result').inner_text()
                else:
                    assert page.locator('#agent-plan').is_disabled()
                    assert '尚未连接' in page.locator('#planner-mode').inner_text()
                cut_plan=request('/api/agent/plan', {'run_id':'fixture', 'call':{'tool':'audio_cut','arguments':{'range':[1,2],'crossfade_ms':20}}})
                cut_result=request('/api/agent/execute', {'plan_id':cut_plan['id'],'confirm':True})
                aligned=request('/api/file?run='+cut_result['run_id']+'&path=analysis/alignment-mix.json')
                assert aligned['lines']==[] and aligned['needs_realign']
                page.goto(base+'/?cut-check#run='+cut_result['run_id'], wait_until='networkidle')
                page.wait_for_function("!document.getElementById('edit-comparison').hidden")
                assert '裁切' in page.locator('#compare-note').inner_text()
                assert not errors, errors
                browser.close()
            print(json.dumps({'passed': True, 'pcm_tools': 4, 'http_idempotence': True, 'browser_edit_ab_undo': True, 'live_codex_request': live_agent, 'music_generation_requests': 0}))
        finally:
            proc.terminate()
            proc.wait(timeout=10)


if __name__ == '__main__':
    run()
