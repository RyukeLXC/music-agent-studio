"""Verify explicit analysis consent without running a model or submitting paid requests."""
import json
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parent
RUN='2026-12-22T01-08-07-518Z'
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=r'C:\Program Files\Google\Chrome\Application\chrome.exe',headless=True)
    page=browser.new_page(viewport={'width':1280,'height':1000})
    submitted=[]
    def library(route):
        response=route.fetch()
        data=response.json()
        for project in data['projects']:
            for version in project['versions']:
                if version['id']==RUN:
                    version['ready']=False
                    version['job']={'id':RUN,'status':'idle','stage':'idle'}
        route.fulfill(json=data)
    def analyze(route):
        submitted.append(route.request.post_data_json)
        route.fulfill(json={'id':RUN,'status':'queued','stage':'queued','label':'等待解析'})
    page.route('**/api/library',library)
    page.route('**/api/job?run='+RUN,lambda route:route.fulfill(json={'id':RUN,'status':'idle','stage':'idle'}))
    page.route('**/api/analyze',analyze)
    page.goto('http://127.0.0.1:8790/#run='+RUN,wait_until='networkidle')
    page.get_by_role('button',name='开始解析',exact=True).wait_for()
    assert not submitted
    assert page.locator('#progress-spinner').is_hidden()
    assert '是否开始解析' in page.locator('#progress-label').inner_text()
    assert '224秒' not in page.content() and '173秒' not in page.content()
    page.reload(wait_until='networkidle')
    page.get_by_role('button',name='开始解析',exact=True).wait_for()
    assert not submitted
    page.screenshot(path=str(ROOT/'.cache/analysis-confirmation.png'),full_page=True)
    page.get_by_role('button',name='开始解析',exact=True).click()
    page.wait_for_timeout(150)
    assert submitted==[{'run_id':RUN}]
    page.locator('#new-project').click()
    assert page.locator('#mode-upload').inner_text()=='上传已有歌曲'
    assert page.locator('#start-create').inner_text()=='上传并解析'
    assert '单次实测' not in page.locator('#create-view').inner_text()
    print(json.dumps({'passed':True,'no_analysis_on_selection_or_reload':True,
      'one_request_after_confirmation':True,'copy_updated':True,'actual_model_runs':0},ensure_ascii=False))
    browser.close()
