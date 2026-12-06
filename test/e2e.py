import json, sys
from playwright.sync_api import sync_playwright
URL='http://localhost:8800/index.html'; API='http://localhost:8766'; TOK='test-token-0123456789abcdef0123'
res=[]
def ck(name, cond, extra=''):
    res.append((name,bool(cond))); print(('PASS ' if cond else 'FAIL ')+name+(' | '+str(extra) if (not cond and extra) else ''))
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    ctx=b.new_context(viewport={'width':390,'height':800}, is_mobile=True, has_touch=True)
    pg=ctx.new_page(); errs=[]
    pg.on('console', lambda m: errs.append(m.text) if m.type=='error' else None)
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(URL); pg.wait_for_selector('#view')
    ck('첫 화면 안내', '처음 한 번만' in pg.inner_text('#view'))
    pg.screenshot(path='/tmp/shots/1_welcome.png')
    pg.click('#tabs [data-tab=settings]')
    pg.fill('#cfgUrl', API); pg.fill('#cfgTok','wrong')
    pg.click('[data-act=saveCfg]')
    pg.wait_for_function("document.querySelector('#cfgMsg').textContent.includes('실패') || document.querySelector('#cfgMsg').textContent.includes('입력')")
    ck('URL 형식 검증(로컬 주소 거부)', 'script.google.com' in pg.inner_text('#cfgMsg') or '입력' in pg.inner_text('#cfgMsg'))
    # 테스트 환경: 형식 검사를 우회해 목 서버에 연결
    pg.evaluate("localStorage.setItem('bm.cfg', JSON.stringify({url:'%s',token:'wrong'}))" % API)
    pg.reload(); pg.wait_for_selector('#sync')
    pg.wait_for_function("document.querySelector('#sync').textContent.includes('실패')")
    ck('잘못된 토큰 오류 표시', '불러오기 실패' in pg.inner_text('#sync'), pg.inner_text('#sync'))
    pg.evaluate("localStorage.setItem('bm.cfg', JSON.stringify({url:'%s',token:'%s'}))" % (API,TOK))
    pg.reload(); pg.wait_for_selector('.item')
    items=pg.locator('.item').count()
    ck('목록 4개 로드', items==4, items)
    pg.screenshot(path='/tmp/shots/2_list.png')
    ck('판매완료 순이익 표시', '+10,160원' in pg.inner_text('#view'))
    # 필터/검색
    pg.click('[data-filter=판매중]'); n1=pg.locator('.item').count()
    pg.click('[data-filter=전체]')
    pg.fill('#q','드림'); n2=pg.locator('.item').count(); pg.fill('#q','')
    ck('필터/검색 동작', n1>=0 and n2>=1, (n1,n2))
    # 추가
    pg.click('#fab'); pg.wait_for_selector('#f_name')
    pg.fill('#f_name','테스트 카드 묶음'); pg.fill('#f_want','2.3')
    pg.wait_for_timeout(100)
    calc=pg.inner_text('#calc')
    ck('등록가 미리보기 25,000원', '25,000원' in calc, calc)
    pg.select_option('#f_kind','남은 카드 묶음'); pg.fill('#f_cost','10000')
    pg.screenshot(path='/tmp/shots/3_add.png')
    pg.click('[data-act=doAdd]'); pg.wait_for_function("document.querySelectorAll('.item').length==5")
    ck('추가 후 5개', pg.locator('.item').count()==5)
    ck('새 상품 등록가 25,000', '25,000원' in pg.inner_text('#view'))
    # 판매완료 처리
    pg.locator('.item', has_text='테스트 카드 묶음').click(); pg.wait_for_selector('[data-act=openSell]')
    pg.click('button.btn.blue[data-act=openSell]'); pg.wait_for_selector('#s_sold')
    pg.fill('#s_sold','2.4'); pg.select_option('#s_method','번개머니'); pg.wait_for_timeout(100)
    sc=pg.inner_text('#scalc'); pg.screenshot(path='/tmp/shots/4_sell.png')
    ck('정산 미리보기 22,560/+600', '22,560원' in sc and '600원' in sc, sc)
    pg.click('[data-act=doSell]'); pg.wait_for_function("!document.querySelector('#s_sold')")
    pg.wait_for_timeout(300)
    ck('판매완료 저장 후 순이익 +12,560', '+12,560원' in pg.inner_text('#view'), pg.inner_text('#view')[:400])
    # 분석
    pg.click('#tabs [data-tab=stats]'); pg.wait_for_timeout(100)
    st=pg.inner_text('#view'); pg.screenshot(path='/tmp/shots/5_stats.png', full_page=True)
    ck('분석 탭 표시', '총 판매가' in st and '정산방식별' in st, st[:200])
    # 충돌
    pg.click('#tabs [data-tab=list]'); pg.wait_for_selector('.item')
    import urllib.request; urllib.request.urlopen(API+'/__admin/rename').read()
    pg.locator('.item').nth(1).click(); pg.wait_for_selector('#f_name')
    pg.fill('#f_memo','x'); pg.click('[data-act=doEdit]'); pg.wait_for_timeout(600)
    ck('충돌 시 모달 닫고 새로고침', pg.locator('#modal').is_hidden())
    # 오프라인 캐시
    ctx.set_offline(True); pg.reload(); pg.wait_for_timeout(800)
    ck('오프라인 캐시 표시', pg.locator('.item').count()>=4 and '오프라인' in pg.inner_text('#sync'), pg.inner_text('#sync'))
    ctx.set_offline(False)
    ck('콘솔 오류 없음(오프라인 fetch 제외)', all('Failed to fetch' in e or 'net::' in e or 'ERR_INTERNET' in e or 'Failed to load resource' in e for e in errs), errs)
    b.close()
bad=[n for n,c in res if not c]; print('\n%d/%d passed'%(len(res)-len(bad),len(res))); sys.exit(1 if bad else 0)
