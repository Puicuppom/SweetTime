// ติดตั้งแอปให้ใช้ได้ครบ (ลายนิ้วมือ แจ้งเตือน) ต้องทำจาก Chrome บน Android และ Safari บน iPhone
const ua = navigator.userAgent;
export const line = /\bLine\//i.test(ua);
export const iOS = /iPhone|iPad/.test(ua);
export const android = /Android/.test(ua);
export const inApp = line || /FBAN|FBAV|Instagram|MicroMessenger|; wv\)/i.test(ua);
const other = iOS ? /CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|DuckDuckGo|GSA\//.test(ua)
  : /SamsungBrowser|HeyTapBrowser|OppoBrowser|RealmeBrowser|VivoBrowser|MiuiBrowser|HuaweiBrowser|EdgA|OPR\/|Firefox|DuckDuckGo|YaBrowser|UCBrowser/i.test(ua);
// ชื่อเบราว์เซอร์ที่ต้องย้ายไปเปิด หรือ '' ถ้าอยู่ถูกที่แล้ว
export const moveTo = iOS && (inApp || other) ? 'Safari' : android && (inApp || other) ? 'Chrome' : '';
export function openThere() {
  const { host, pathname } = location;
  location.href = moveTo === 'Safari' ? `x-safari-https://${host}${pathname}`
    : `intent://${host}${pathname}#Intent;scheme=https;package=com.android.chrome;end`;
}
// LINE เปิดเบราว์เซอร์ของเครื่องให้เมื่อเจอพารามิเตอร์นี้ ใส่ครั้งเดียวเท่านั้น กันวนไม่จบ
export function leaveLine() {
  if (!line || location.search.includes('openExternalBrowser')) return false;
  location.replace(location.pathname + '?openExternalBrowser=1');
  return true;
}
