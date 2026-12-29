// หัวใจลอยบนท้องฟ้า และหัวใจแตกกระจายตอนมีเรื่องดีๆ
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const cv = document.getElementById('fx');
const cx = cv.getContext('2d');
const COLORS = ['#FFD9E2', '#FFB59C', '#FF7FA0', '#FFE3A3'];
let W, H, raf = 0, last = 0, drift = [], sparks = [], ambient = true;

function heart(x, y, s, rot, color, alpha) {
  cx.save();
  cx.translate(x, y); cx.rotate(rot); cx.scale(s / 100, s / 100);
  cx.globalAlpha = alpha; cx.fillStyle = color;
  cx.beginPath();
  cx.moveTo(0, 42); cx.bezierCurveTo(-30, 20, -42, 4, -42, -14); cx.bezierCurveTo(-42, -28, -32, -37, -20, -37);
  cx.bezierCurveTo(-11, -37, -4, -32, 0, -24); cx.bezierCurveTo(4, -32, 11, -37, 20, -37);
  cx.bezierCurveTo(32, -37, 42, -28, 42, -14); cx.bezierCurveTo(42, 4, 30, 20, 0, 42);
  cx.fill(); cx.restore();
}
const spawn = (y) => ({ x: Math.random() * W, y, s: 10 + Math.random() * 26, v: 8 + Math.random() * 16, p: Math.random() * 7, c: COLORS[Math.random() * 4 | 0], a: .12 + Math.random() * .25 });

function size() {
  const d = Math.min(devicePixelRatio || 1, 2);
  W = innerWidth; H = innerHeight;
  cv.width = W * d; cv.height = H * d;
  cx.setTransform(d, 0, 0, d, 0, 0);
  drift = Array.from({ length: 16 }, () => spawn(Math.random() * H));
  if (calm.matches) draw(0);
}
function draw(dt) {
  cx.clearRect(0, 0, W, H);
  if (ambient) drift.forEach((h, i) => {
    h.y -= h.v * dt; h.p += dt * .7;
    if (h.y < -40) drift[i] = spawn(H + 30);
    heart(h.x + Math.sin(h.p) * 14, h.y, h.s, Math.sin(h.p) * .25, h.c, h.a);
  });
  sparks = sparks.filter((s) => (s.t += dt) < s.life);
  sparks.forEach((s) => {
    s.vy += 620 * dt; s.x += s.vx * dt; s.y += s.vy * dt; s.r += s.vr * dt;
    heart(s.x, s.y, s.s, s.r, s.c, Math.min(1, (s.life - s.t) * 2));
  });
}
function loop(t) {
  const dt = Math.min((t - last) / 1000, .05); last = t;
  draw(dt);
  raf = ambient || sparks.length ? requestAnimationFrame(loop) : 0;
}
function play() { if (!raf && !calm.matches && !document.hidden) { last = performance.now(); raf = requestAnimationFrame(loop); } }

// หัวใจลอยเฉพาะหน้าล็อก ส่วนในแอปพื้นหลังนิ่งเพื่อให้อ่านง่ายและประหยัดแบต
export function setAmbient(on) { ambient = on; (on ? document.getElementById('lock') : document.body).prepend(cv); cv.classList.toggle('above', !on); if (calm.matches) draw(0); else play(); }
export function burst(el, n = 34) {
  if (calm.matches) return;
  const r = el?.getBoundingClientRect?.();
  const x = r ? r.left + r.width / 2 : W / 2, y = r ? r.top + r.height / 2 : H / 2;
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, v = 140 + Math.random() * 320;
    sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 220, r: a, vr: (Math.random() - .5) * 8, s: 10 + Math.random() * 18, c: ['#E0245E', '#FF7FA0', '#FF9B78', '#FFC94D'][i % 4], t: 0, life: 1 + Math.random() * .6 });
  }
  navigator.vibrate?.(18);
  play();
}
addEventListener('resize', size);
document.addEventListener('visibilitychange', () => { if (document.hidden) { cancelAnimationFrame(raf); raf = 0; } else play(); });
size(); play();
