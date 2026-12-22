"""Browser checks on the local prototype. Does not submit generation or save edits."""
import json
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent
URL = 'http://127.0.0.1:8790'

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=r'C:\Program Files\Google\Chrome\Application\chrome.exe',
                                headless=True, args=['--autoplay-policy=no-user-gesture-required'])
    page = browser.new_page(viewport={'width': 1440, 'height': 1100}, device_scale_factor=1)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(URL, wait_until='networkidle')
    assert page.locator('#home-view').is_visible()
    assert page.evaluate("getComputedStyle(document.documentElement).backgroundColor") == 'rgb(246, 248, 251)'
    page.screenshot(path=str(ROOT / '.cache' / 'home-light-existing.png'), full_page=True)
    page.get_by_role('button', name='毕业告别', exact=False).click()
    page.wait_for_function("document.querySelectorAll('.lyric[data-index]').length === 31")
    assert page.locator('#title').inner_text() == '干杯吧，这一夜'
    assert page.locator('.track').count() == 5
    assert page.locator('.track canvas').count() == 5
    assert page.locator('.lyric.review').count() == 5
    assert page.locator('#version-select option').count() == 3
    assert page.locator('#lyrics').evaluate('(e) => e.scrollHeight > e.clientHeight && e.clientHeight <= 520')
    assert page.locator('#player').evaluate('(e) => e.duration') > 173
    page.get_by_role('button', name='人声', exact=True).click()
    page.wait_for_function("document.querySelector('#track-name').textContent.startsWith('人声')")
    assert 'vocals.wav' in page.locator('#player').get_attribute('src')
    page.locator('#range-start').fill('40')
    page.locator('#range-start').press('Tab')
    page.locator('#range-end').fill('50')
    page.locator('#range-end').press('Tab')
    page.get_by_role('button', name='试听选区', exact=True).click()
    page.wait_for_function("!document.querySelector('#player').paused")
    assert 40 <= page.locator('#player').evaluate('(e) => e.currentTime') < 50
    page.locator('#player').evaluate('(e) => e.pause()')
    page.get_by_role('button', name='清除选区', exact=True).click()
    assert page.locator('#range-label').inner_text() == '未选时间窗'
    page.locator('#alignment').select_option('vocals')
    page.wait_for_function("document.querySelector('.lyric[data-index] input').value === '15.14'")
    with page.expect_download() as info:
        page.get_by_role('button', name='导出 LRC', exact=True).click()
    download = info.value
    download.save_as(ROOT / '.cache' / 'verified-export.lrc')
    assert '[00:15.14]桌上还剩着几瓶没开的酒' in (ROOT / '.cache' / 'verified-export.lrc').read_text(encoding='utf-8')
    # Negative API tests: invalid timestamps, cross-origin mutation, path traversal.
    invalid = page.request.post(URL + '/api/lyrics', data={
        'run_id':'2026-12-22T01-26-08-075Z','lines':[{'start':10,'end':1,'text':'invalid'}]})
    assert invalid.status == 400
    blocked = page.request.post(URL + '/api/edit-requests', headers={'Origin':'https://example.com'},
        data={'run_id':'2026-12-22T01-26-08-075Z','range':None,'instruction':'invalid origin'})
    assert blocked.status == 400
    traversal = page.request.get(URL + '/api/file', params={
        'run':'2026-12-22T01-26-08-075Z','path':'../../server.mjs'})
    assert traversal.status == 400
    page.locator('#alignment').select_option('mix')
    page.wait_for_function("document.querySelector('.lyric[data-index] input').value === '12.64'")
    page.locator('#player').evaluate('(e) => e.currentTime = 0')
    page.screenshot(path=str(ROOT / '.cache' / 'workspace-desktop.png'), full_page=True)
    page.set_viewport_size({'width': 390, 'height': 844})
    page.screenshot(path=str(ROOT / '.cache' / 'workspace-mobile.png'), full_page=True)
    assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth')
    assert not errors, errors
    print(json.dumps({'passed':True,'tracks':5,'lyric_lines':31,'flagged_lines':5,
                      'checks':['audio playback','track switching','range preview','alignment switching',
                                'LRC export','invalid time rejection','origin guard','path guard','mobile width'],
                      'browser_errors':errors}, ensure_ascii=False))
    browser.close()
