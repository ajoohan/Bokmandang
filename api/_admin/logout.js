/* 관리자 로그아웃 — 쿠키를 즉시 만료시킵니다 */
import { setCookie } from '../_lib.js';
export default async function handler(req, res) {
  /* POST 만 받습니다 — GET 도 받으면 다른 사이트가 <img src=".../logout"> 한 줄로
     관리자를 강제로 로그아웃시킬 수 있습니다. 관리자 화면은 POST 로 부릅니다. */
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'POST 만 허용합니다.' });
  }
  setCookie(res, '', 0);
  return res.status(200).json({ ok: true });
}
