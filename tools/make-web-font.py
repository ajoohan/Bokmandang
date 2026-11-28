#!/usr/bin/env python3
"""복만당 — 사이트용 한글 글꼴(부분 글꼴) 만들기

왜 필요한가
  예전에는 jsdelivr 의 Pretendard '동적 부분 글꼴'을 썼습니다. 글꼴을 92조각으로
  나눠 두고 화면에 쓰인 글자가 든 조각만 받는 방식인데, 이 사이트는 첫 화면에서
  19조각 · 495KB 를 받았습니다. 게다가 그 CSS 가 외부 서버에 있어 받을 때까지
  화면을 그리지 못했습니다(render-blocking).

  이 사이트에 실제로 쓰이는 글자만 담으면 한 파일 · 약 185KB 입니다.
  우리 서버에서 내보내므로 외부 연결도 없습니다.

무엇을 담나
  · index · privacy · admin HTML, assets/js · assets/data 의 모든 글자
  · 관리자에서 넣은 내용(매장·메뉴·문구·팝업) — 라이브 API 를 읽어 옵니다
  · 영문·숫자·기본 문장부호
  · 굵기는 300~700 만 남깁니다(사이트가 쓰는 범위)

나중에 새 글자가 생기면
  관리자가 처음 보는 한글을 넣어도 화면이 깨지지 않습니다. 이 글꼴에 없는 글자는
  'Pretendard Fallback'(assets/css/fonts-fallback.css)이 그 글자가 든 jsdelivr
  조각만 받아 채웁니다. 다만 글자 하나 때문에 조각(약 25KB)을 더 받게 되므로,
  문구를 많이 바꿨다면 이 스크립트를 다시 돌리세요.

  python tools/make-web-font.py            # 부분 글꼴 다시 만들기
  python tools/make-web-font.py --offline  # 라이브 API 를 읽지 않고(네트워크 없을 때)

원본: build/PretendardVariable.woff2 (Pretendard v1.3.9, OFL)
결과: assets/fonts/pretendard-<지문>.woff2 — 이름에 지문이 들어가 1년 캐시해도 안전합니다.
      index.html · privacy.html 의 preload 와 style.css 의 @font-face 주소를 함께 고칩니다.
"""
import sys, os, io, re, glob, json, hashlib, urllib.request
try: sys.stdout.reconfigure(encoding='utf-8')
except Exception: pass
from fontTools.ttLib import TTFont
from fontTools import subset
from fontTools.varLib import instancer

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
SRC  = os.path.join(ROOT, 'build', 'PretendardVariable.woff2')
OUTD = os.path.join(ROOT, 'assets', 'fonts')
CSS  = os.path.join(ROOT, 'assets', 'css', 'style.css')
HTML = ['index.html', 'privacy.html', 'admin.html']
SITE = 'https://bokmandang.co.kr'
WGHT = (300, 700)
OFFLINE = '--offline' in sys.argv

def site_text():
    txt = ''
    files = [os.path.join(ROOT, f) for f in HTML]
    files += glob.glob(os.path.join(ROOT, 'assets', 'js', '*.js'))
    files += glob.glob(os.path.join(ROOT, 'assets', 'data', '*.js'))
    for f in files:
        txt += io.open(f, encoding='utf-8').read()
    if not OFFLINE:
        for p in ('stores', 'menu', 'site'):
            try:
                with urllib.request.urlopen(f'{SITE}/api/{p}', timeout=15) as r:
                    txt += json.dumps(json.loads(r.read().decode('utf-8')), ensure_ascii=False)
                print(f'  /api/{p} 읽음')
            except Exception as e:
                print(f'  /api/{p} 못 읽음({e.__class__.__name__}) — 건너뜁니다')
    return txt

def main():
    if not os.path.exists(SRC):
        raise SystemExit(f'{SRC} 가 없습니다. tools/make-kr-font.py 머리말의 curl 명령으로 받아 두세요.')
    chars = set(site_text())
    chars |= set(chr(c) for c in range(0x20, 0x7F)) | set(chr(c) for c in range(0xA0, 0x100))
    chars |= set('‘’“”–—…·•→←↑↓×©®™°₩')
    cmap = TTFont(SRC).getBestCmap()
    cps = sorted(ord(c) for c in chars if ord(c) in cmap)
    hangul = sum(1 for c in cps if 0xAC00 <= c <= 0xD7A3)

    opt = subset.Options(); opt.layout_features = ['*']; opt.notdef_outline = True
    f = TTFont(SRC)
    s = subset.Subsetter(opt); s.populate(unicodes=cps); s.subset(f)
    f = instancer.instantiateVariableFont(f, {'wght': WGHT})
    f.flavor = 'woff2'
    buf = io.BytesIO(); f.save(buf); data = buf.getvalue()

    name = f'pretendard-{hashlib.sha256(data).hexdigest()[:8]}.woff2'
    os.makedirs(OUTD, exist_ok=True)
    for old in glob.glob(os.path.join(OUTD, 'pretendard-*.woff2')):
        if os.path.basename(old) != name: os.remove(old)
    io.open(os.path.join(OUTD, name), 'wb').write(data)
    print(f'assets/fonts/{name}  {len(data)//1024}KB  (글자 {len(cps)}개 · 한글 {hangul}자 · 굵기 {WGHT[0]}~{WGHT[1]})')

    pat = re.compile(r'(?:\.\./)?(?:assets/)?fonts/pretendard-[0-9a-f]{8}\.woff2')
    s = io.open(CSS, encoding='utf-8').read()
    if not pat.search(s):
        raise SystemExit('style.css 에서 @font-face 주소를 못 찾았습니다.')
    io.open(CSS, 'w', encoding='utf-8', newline='').write(pat.sub(f'../fonts/{name}', s))
    for h in HTML:
        p = os.path.join(ROOT, h); t = io.open(p, encoding='utf-8').read()
        if pat.search(t):
            io.open(p, 'w', encoding='utf-8', newline='').write(pat.sub(f'assets/fonts/{name}', t))
    print('style.css · HTML preload 주소를 새 파일로 바꿨습니다.')

if __name__ == '__main__':
    main()
