import sys
from playwright.sync_api import sync_playwright
URL='http://localhost:8800/index.html'; API='http://localhost:8766'; TOK='test-token-0123456789abcdef0123'
res=[]
def ck(n,c,x=''):
    res.append(c); print(('PASS ' if c else 'FAIL ')+n+('' if c else ' | '+str(x)))
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    ctx=b.new_context(viewport={'width':390,'height':800},is_mobile=True,has_touch=True)
    pg=ctx.new_page(); errs=[]
    pg.on('pageerror',lambda e:errs.append(str(e)))
    pg.goto(URL)
    pg.evaluate("localStorage.setItem('bm.cfg', JSON.stringify({url:'%s',token:'%s'}))"%(API,TOK))
    pg.reload(); pg.wait_for_selector('.item')
    # 파서 단위
    r=pg.evaluate("parseListing('43,000원\\n\\n포켓몬카드 중국어판 코인 세트 미개봉\\n\\n2분 전')")
    ck('목록형 글: 가격/제목', r['price']==43000 and r['name']=='포켓몬카드 중국어판 코인 세트 미개봉', r)
    ck('구성 추정 미개봉 박스', r['kind']=='미개봉 박스', r)
    r=pg.evaluate("parseListing('포켓몬카드 영문판 Mega Evolution - Chaos Rising(카오스 라이징) 부스터 번들\\n107,000원\\n배송비포함\\n설명 어쩌고')")
    ck('상세형 글: 제목 우선, 시리즈 Chaos Rising', r['price']==107000 and r['series']=='Chaos Rising' and r['name'].startswith('포켓몬카드 영문판'), r)
    r=pg.evaluate("parseListing('포켓몬카드 도감 카드 묶음\\n12000원')")
    ck('도감 추정 + 숫자 원 형식', r['kind']=='시리즈 도감' and r['price']==12000, r)
    r=pg.evaluate("parseListing('퍼스트파트너 세트 2박스\\n44,000원')")
    ck('수량 2박스', r['qty']==2, r)
    r=pg.evaluate("parseListing('아무 글 가격 없음')")
    ck('가격 없으면 null', r['price'] is None, r)
    # UI
    pg.click('#fab'); pg.wait_for_selector('#p_text')
    pg.fill('#p_text','30,000원\n\n포켓몬카드 MEGA ex 스페셜 세트 한글판 미개봉\n\n18시간 전')
    pg.click('[data-act=doParse]'); pg.wait_for_timeout(150)
    nm=pg.input_value('#f_name'); want=pg.input_value('#f_want'); lst=pg.input_value('#f_list')
    ck('UI 상품명 채움', nm=='포켓몬카드 MEGA ex 스페셜 세트 한글판 미개봉', nm)
    ck('UI 희망 실수령액 28,200', want=='28200', want)
    ck('UI 등록가 30,000 (직접 지정)', lst=='30000' or lst=='', lst)
    calc=pg.inner_text('#calc'); ck('미리보기 등록가 30,000', '30,000원' in calc, calc)
    pg.screenshot(path='/tmp/shots/6_paste.png')
    pg.click('[data-act=doAdd]'); pg.wait_for_function("document.querySelectorAll('.item').length==5")
    ck('붙여넣기로 추가 후 목록 5개', pg.locator('.item').count()==5)
    ck('추가 상품 등록가 30,000원', '30,000원' in pg.locator('.item',has_text='MEGA ex 스페셜').inner_text())
    # 중복 경고
    pg.click('#fab'); pg.wait_for_selector('#p_text')
    pg.fill('#p_text','54,000원\n캡틴 피카츄 말하는 알람시계 + 일본 소학1년생 잡지')
    pg.click('[data-act=doParse]'); pg.wait_for_timeout(150)
    m=pg.inner_text('#pmsg'); ck('중복 경고 표시', '비슷한 상품' in m, m)
    pg.fill('#p_text',''); pg.click('[data-act=doParse]'); pg.wait_for_timeout(100)
    ck('빈 입력 안내', '찾지 못했어요' in pg.inner_text('#pmsg'))
    ck('JS 오류 없음', not errs, errs)
    b.close()
print('%d/%d'%(sum(res),len(res))); sys.exit(0 if all(res) else 1)
