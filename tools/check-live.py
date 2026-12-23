#!/usr/bin/env python3
"""복만당 — 실제 사이트 전수점검 (읽기만 합니다. 상담을 접수하지 않습니다)

  python tools/check-live.py

두 도메인의 페이지 · 파일 · 보안 헤더 · 내부 문서 차단 · API 를 한꺼번에 확인합니다.
문제가 있으면 목록을 찍고 1 로 끝납니다. 보통 30초 안에 끝납니다.
"""
import json, os, re, sys, urllib.request, urllib.error
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urljoin
try: sys.stdout.reconfigure(encoding='utf-8')
except Exception: pass

KO, INTL = 'https://bokmandang.co.kr', 'https://bokmandang.com'
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
bad, count = [], 0

def get(url, method='GET', body=None, origin=None):
    h = {'User-Agent': 'bokmandang-check', 'Cache-Control': 'no-cache'}
    if body is not None: h['Content-Type'] = 'application/json'
    req = urllib.request.Request(url, method=method, headers=h, data=body)
    for turn in range(2):
        try:
            with urllib.request.urlopen(req, timeout=20) as r: return r.status, dict(r.headers), r.read()
        except urllib.error.HTTPError as e: return e.code, dict(e.headers), e.read()
        except Exception as e: err = e
    return 0, {}, str(err).encode()

def check(name, ok, got=''):
    global count
    count += 1
    if not ok: bad.append(f'{name}  → {got}')

pages = [KO + '/', KO + '/privacy', KO + '/admin', INTL + '/', INTL + '/?lang=en', INTL + '/?lang=cn', INTL + '/?lang=jp', INTL + '/privacy']
hidden = ['CONTENT.md', 'HANDOFF.md', 'LAUNCH_CHECKLIST.md', 'README.md', 'tools/push-to-github.py', 'tools/test-api.mjs',
          'supabase/migrations/0001_inquiries.sql', 'supabase/migrations/0012_retention.sql', '.env', '.env.local', '.git/config', 'api/_lib.js', 'api/_notify.js']
with ThreadPoolExecutor(12) as ex:
    # 1) 페이지와 보안 헤더
    got = dict(zip(pages, ex.map(get, pages)))
    want = re.search(r'\?v=(\d{8}[a-z])', open(os.path.join(ROOT, 'index.html'), encoding='utf-8').read()).group(1)
    assets = set()
    for u, (st, h, b) in got.items():
        t = b.decode('utf-8', 'replace'); hl = {k.lower(): v for k, v in h.items()}
        check(f'페이지 {u}', st == 200, st)
        for k in ('content-security-policy', 'strict-transport-security', 'x-content-type-options', 'referrer-policy'):
            check(f'헤더 {k} {u}', k in hl, '없음')
        vs = set(re.findall(r'\?v=(\d{8}[a-z])', t))
        check(f'캐시 버전 {u}', vs == {want}, vs)
        check(f'제목 {u}', re.search(r'<title>[^<]+</title>', t), '없음')
        ids = re.findall(r'\sid="([^"]+)"', t)
        check(f'겹친 id {u}', len(ids) == len(set(ids)), {i for i in ids if ids.count(i) > 1})
        for a in re.findall(r'href="#([\w-]+)"', t): check(f'페이지 안 링크 #{a} {u}', a in ids, '대상 없음')
        refs = re.findall(r'(?:src|href)="([^"#]+)"', t)
        for s in re.findall(r'(?:srcset|imagesrcset)="([^"]+)"', t): refs += [x.split()[0] for x in s.split(',') if x.strip()]
        for r in refs:
            full = urljoin(u, r)
            if full.startswith((KO, INTL)): assets.add(full.split('#')[0])
    for l in ('en', 'cn', 'jp'): assets.add(f'{INTL}/assets/js/i18n-{l}.js?v={want}')
    for f in ('i18n.js', 'main.js'): assets.add(f'{KO}/assets/js/{f}?v={want}')
    # 2) 페이지가 부르는 모든 파일
    for u, (st, h, b) in zip(sorted(assets), ex.map(get, sorted(assets))):
        check(f'파일 {u}', st == 200 and len(b) > 0, st)
    # 3) 밖에서 열리면 안 되는 것
    hs = [f'{d}/{p}' for d in (KO, INTL) for p in hidden]
    for u, (st, h, b) in zip(hs, ex.map(get, hs)): check(f'숨김 {u}', st in (401, 403, 404), st)
    # 4) API
    js = lambda b: json.loads(b) if b[:1] in b'{[' and b else {}
    for d in (KO, INTL):
        st, h, b = get(d + '/api/inquiry'); check(f'확인표 {d}', st == 200 and js(b).get('token'), (st, b[:80]))
        good = {'name': '점검', 'phone': '010-0000-0000', 'agree': 'on'}
        for label, tok in (('표 없음', None), ('위조', 'a.b.' + 'x' * 32), ('3초 안', js(b).get('token'))):
            # 이 세 가지는 서버가 저장하기 전에 돌려보내므로 실제 접수가 생기지 않습니다
            st2, _, b2 = get(d + '/api/inquiry', 'POST', json.dumps({**good, '_t': tok}).encode())
            check(f'접수 거절 {label} {d}', st2 == 400 and js(b2).get('code') == 'token', (st2, b2[:80]))
        for p in ('inquiries', 'stores', 'menu', 'popups', 'settings'):
            st, _, b = get(f'{d}/api/admin/{p}'); check(f'로그인 없이 관리자 {p} {d}', st in (401, 404), st)
        for p in ('stores', 'menu', 'site'):
            st, _, b = get(f'{d}/api/{p}'); check(f'공개 API {p} {d}', st == 200 and js(b), st)
    st, _, b = get(KO + '/api/keepalive'); check('keepalive', st == 200, (st, b[:80]))
    # 5) 검색엔진용 파일
    for d in (KO, INTL):
        st, _, b = get(d + '/robots.txt'); check(f'robots {d}', st == 200 and b'Sitemap' in b, st)
    st, _, b = get(KO + '/sitemap.xml'); locs = re.findall(r'<loc>([^<]+)', b.decode())
    check('sitemap', st == 200 and len(locs) >= 5, (st, len(locs)))
    for u, r in zip(locs, ex.map(get, locs)): check(f'sitemap 주소 {u}', r[0] == 200, r[0])
    for raw in re.findall(r'<script type="application/ld\+json">(.*?)</script>', got[KO + '/'][2].decode(), re.S):
        try: json.loads(raw); check('구조화 데이터', True)
        except ValueError as e: check('구조화 데이터', False, e)

print(f'{count}가지 확인 · 문제 {len(bad)}건'); print('\n'.join('  ✗ ' + b for b in bad))
sys.exit(1 if bad else 0)
