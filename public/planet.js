// The smiling globe at the top of the home page.
// Canvas 2D on a logical 900 × 900 board: centre (450, 450), radius 279, y pointing down. The land is drawn
// with an orthographic projection (d3-geo) of Natural Earth land 110m (public/land.json); the face, the
// light and the halftone shade are drawn in screen space, so the continents turn under a face that keeps
// looking at the visitor. The four greetings are real HTML buttons laid over the canvas.
import { geoOrthographic, geoPath, geoGraticule, feature } from './vendor/d3-geo.js';

const BOARD = 900, CX = 450, CY = 450, R = 279;
const INK = '#1B191E', OCEAN = '#83C9FF', LAND = '#82E2AA', CHEEK = '#FF9EAA', STAR = '#FFDA47', HEART = '#FF8FC4';

export const GREETINGS = [
  { word: 'Bonjour', flag: '🇫🇷', bg: '#D1BEFF', x: 20, y: 25, tilt: -8 },
  { word: 'こんにちは', flag: '🇯🇵', bg: '#FFAACE', x: 80, y: 33, tilt: 6 },
  { word: 'سلام', flag: '🇴🇲', bg: '#FFDA47', x: 77, y: 74, tilt: 8 },
  { word: 'Olá', flag: '🇧🇷', bg: '#A3EDC5', x: 19, y: 65, tilt: -7 },
];

// Paper plane flight: a cubic Bézier (the same curve as THREE.CubicBezierCurve3 with z = 0), in board units
// relative to the globe's centre. The plane rocks gently near the end and points along the tangent.
const FLIGHT = [[-100, -258], [-45, -352], [92, -350], [205, -296]];
const bez = (t, i) => { const u = 1 - t; return u * u * u * FLIGHT[0][i] + 3 * u * u * t * FLIGHT[1][i] + 3 * u * t * t * FLIGHT[2][i] + t * t * t * FLIGHT[3][i]; };
const bezTan = (t, i) => { const u = 1 - t; return 3 * u * u * (FLIGHT[1][i] - FLIGHT[0][i]) + 6 * u * t * (FLIGHT[2][i] - FLIGHT[1][i]) + 3 * t * t * (FLIGHT[3][i] - FLIGHT[2][i]); };

// Stars around the globe (board units from the centre): [x, y, half size, big?]
const STARS = [[-118, -296, 34, true], [350, 50, 32, true], [-240, 220, 32, true], [-362, -80, 20, false], [305, 93, 15, false], [-184, 260, 15, false]];

/**
 * Mounts the globe into `host`. onSelect(word) is called when a greeting is pressed.
 * Returns a function that removes every listener, observer and animation.
 */
export async function mountPlanet(host, { onSelect, label = 'Globe' } = {}) {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  host.classList.add('planet');
  host.innerHTML = '';
  const stage = document.createElement('div');
  stage.className = 'planet-stage';
  stage.tabIndex = 0;
  stage.setAttribute('role', 'img');
  stage.setAttribute('aria-label', label);
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  stage.append(canvas);
  host.append(stage);

  // Greetings: buttons, so they can be read, focused and pressed like any button.
  const tags = GREETINGS.map((g, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `globe-tag tag${i}`;
    b.dir = 'ltr';                                  // same look in every language; <bdi> keeps each greeting's own direction
    b.style.setProperty('--x', g.x + '%');
    b.style.setProperty('--y', g.y + '%');
    b.style.setProperty('--tilt', g.tilt + 'deg');
    b.style.setProperty('--tag-bg', g.bg);
    b.style.setProperty('--delay', (i * 0.55) + 's');
    b.innerHTML = `<span class="globe-tag-in"><span class="globe-flag" aria-hidden="true">${g.flag}</span><bdi>${g.word}</bdi></span>`;
    b.addEventListener('click', () => onSelect?.(g.word));
    host.append(b);
    return b;
  });

  const topo = await fetch('/land.json').then((r) => r.json());
  const land = feature(topo, topo.objects.land);
  const grid = geoGraticule().step([30, 25])();
  const sphere = { type: 'Sphere' };
  const rot = [15, -17, -11];
  const proj = geoOrthographic().scale(R).translate([CX, CY]).rotate(rot).clipAngle(90).precision(0.6);
  const ctx = canvas.getContext('2d');
  // Lines outside the globe (orbit, flight path, small stars) take the page's ink colour, so they stay visible
  // on dark themes; the globe itself keeps its own printed ink.
  let outerInk = INK;
  const readInk = () => { outerInk = getComputedStyle(host).getPropertyValue('--ink').trim() || INK; };
  readInk();
  const path = geoPath(proj, ctx);

  // ── sizing: the canvas follows the element's width and the screen's pixel density ──
  let scale = 1;
  function resize() {
    const w = stage.clientWidth || 1;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(w * dpr);
    scale = (w * dpr) / BOARD;
    draw();
  }

  // ── the halftone shade (bottom right), drawn once into its own canvas ──
  const dots = document.createElement('canvas');
  dots.width = dots.height = BOARD;
  {
    const d = dots.getContext('2d');
    d.fillStyle = 'rgba(27,25,30,.24)';
    const step = 11, light = { x: CX - 48, y: CY - 58 };
    for (let row = 0, y = CY - R; y <= CY + R; row++, y += step * 0.866) {
      for (let x = CX - R + (row % 2 ? step / 2 : 0); x <= CX + R; x += step) {
        const inSphere = (x - CX) ** 2 + (y - CY) ** 2 < (R - 5) ** 2;
        const lit = Math.hypot(x - light.x, y - light.y);
        if (!inSphere || lit < R * 0.99) continue;
        const r = Math.min(2.5, 1.1 + (lit - R * 0.99) / 24);   // dots grow toward the edge
        d.beginPath(); d.arc(x, y, r, 0, Math.PI * 2); d.fill();
      }
    }
  }

  // ── state ──
  let blinkUntil = 0, nextBlink = performance.now() + 2500 + Math.random() * 3000;
  let planeT = 0;
  const startAt = performance.now();

  function star(x, y, s, big) {
    ctx.beginPath();
    const k = s * 0.28;
    ctx.moveTo(x, y - s);
    ctx.quadraticCurveTo(x + k * 0.4, y - k * 0.4, x + s * 0.78, y);
    ctx.quadraticCurveTo(x + k * 0.4, y + k * 0.4, x, y + s);
    ctx.quadraticCurveTo(x - k * 0.4, y + k * 0.4, x - s * 0.78, y);
    ctx.quadraticCurveTo(x - k * 0.4, y - k * 0.4, x, y - s);
    ctx.closePath();
    if (big) { ctx.fillStyle = STAR; ctx.fill(); ctx.lineWidth = 4.5; ctx.strokeStyle = INK; ctx.lineJoin = 'round'; ctx.stroke(); }
    else { ctx.fillStyle = outerInk; ctx.fill(); }
  }

  function heart(x, y, s, a) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(a);
    ctx.beginPath();
    ctx.moveTo(0, s * 0.95);
    ctx.bezierCurveTo(-s * 1.25, s * 0.15, -s * 0.9, -s * 0.85, 0, -s * 0.35);
    ctx.bezierCurveTo(s * 0.9, -s * 0.85, s * 1.25, s * 0.15, 0, s * 0.95);
    ctx.closePath();
    ctx.fillStyle = HEART; ctx.fill(); ctx.lineWidth = 4.5; ctx.strokeStyle = INK; ctx.lineJoin = 'round'; ctx.stroke();
    ctx.restore();
  }

  function plane(x, y, angle) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(angle); ctx.scale(1.3, 1.3);
    ctx.lineJoin = 'round'; ctx.lineWidth = 3.6; ctx.strokeStyle = INK;
    // body (nose at +x)
    ctx.beginPath(); ctx.moveTo(62, 0); ctx.lineTo(-58, -26); ctx.lineTo(-30, 2); ctx.lineTo(-40, 34); ctx.closePath();
    ctx.fillStyle = '#FFFFFF'; ctx.fill(); ctx.stroke();
    // the inner fold, violet
    ctx.beginPath(); ctx.moveTo(62, 0); ctx.lineTo(-30, 2); ctx.lineTo(-40, 34); ctx.closePath();
    ctx.fillStyle = '#B9A4FF'; ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(62, 0); ctx.lineTo(-12, 12); ctx.stroke();
    ctx.restore();
  }

  function draw(now = performance.now()) {
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, BOARD, BOARD);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';

    // orbit behind the globe (its middle is hidden by the globe)
    ctx.save();
    ctx.translate(CX, CY); ctx.rotate(-0.39);
    ctx.setLineDash([13, 12]); ctx.lineWidth = 3.5; ctx.strokeStyle = outerInk;
    ctx.beginPath(); ctx.ellipse(0, 0, 406, 119, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();

    // flight path and plane
    ctx.save(); ctx.translate(CX, CY);
    ctx.setLineDash([12, 11]); ctx.lineWidth = 3.5; ctx.strokeStyle = outerInk;
    ctx.beginPath(); ctx.moveTo(FLIGHT[0][0], FLIGHT[0][1]);
    ctx.bezierCurveTo(FLIGHT[1][0], FLIGHT[1][1], FLIGHT[2][0], FLIGHT[2][1], FLIGHT[3][0] - 40, FLIGHT[3][1] + 6);
    ctx.stroke();
    ctx.setLineDash([]);
    const t = 0.965 + planeT;
    plane(bez(Math.min(t, 1), 0) + 18, bez(Math.min(t, 1), 1), Math.atan2(bezTan(t, 1), bezTan(t, 0)) - 0.42);
    ctx.restore();

    // short, solid printed shadow
    ctx.fillStyle = INK;
    ctx.beginPath(); ctx.arc(CX + 5, CY + 8, R + 3, 0, Math.PI * 2); ctx.fill();

    // ocean, graticule, land — clipped to the sphere
    ctx.save();
    ctx.beginPath(); path(sphere); ctx.fillStyle = OCEAN; ctx.fill(); ctx.clip();
    ctx.beginPath(); path(grid); ctx.lineWidth = 1.6; ctx.strokeStyle = 'rgba(27,25,30,.16)'; ctx.stroke();
    ctx.beginPath(); path(land); ctx.fillStyle = LAND; ctx.fill(); ctx.lineWidth = 3.3; ctx.strokeStyle = INK; ctx.stroke();
    ctx.drawImage(dots, 0, 0);
    ctx.restore();

    // light: two curved highlights, top left
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,.95)';
    ctx.lineWidth = 11;
    ctx.beginPath(); ctx.arc(CX, CY, R - 24, Math.PI * 1.13, Math.PI * 1.3); ctx.stroke();
    ctx.lineWidth = 9;
    ctx.beginPath(); ctx.arc(CX, CY, R - 24, Math.PI * 1.335, Math.PI * 1.37); ctx.stroke();
    ctx.restore();

    // outline
    ctx.beginPath(); ctx.arc(CX, CY, R, 0, Math.PI * 2); ctx.lineWidth = 6; ctx.strokeStyle = INK; ctx.stroke();

    // face: its own layer, tilted a little, always facing the visitor
    ctx.save();
    ctx.translate(CX, CY); ctx.rotate(-0.09);
    const closed = now < blinkUntil;
    ctx.fillStyle = INK;
    for (const sx of [-1, 1]) { ctx.beginPath(); ctx.ellipse(sx * 77, 1, 16, closed ? 3 : 34, 0, 0, Math.PI * 2); ctx.fill(); }
    ctx.fillStyle = CHEEK;
    for (const sx of [-1, 1]) { ctx.beginPath(); ctx.ellipse(sx * 123, 45, 29, 15, 0, 0, Math.PI * 2); ctx.fill(); }
    ctx.lineWidth = 12; ctx.strokeStyle = INK; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-50, 46); ctx.bezierCurveTo(-35, 111, 37, 111, 50, 46); ctx.stroke();
    ctx.restore();

    // stars and the heart, in front
    ctx.save(); ctx.translate(CX, CY);
    for (const [x, y, s, big] of STARS) star(x, y, s, big);
    heart(150, 300, 38, -0.3);
    ctx.restore();
  }

  // ── motion: slow spin, blinking, the plane; only while the globe is on screen and the tab is visible ──
  let raf = 0, onScreen = true, dragging = false, last = 0;
  const animating = () => onScreen && !document.hidden && !reduce.matches;
  function frame(now) {
    raf = 0;
    const dt = Math.min(64, now - (last || now)); last = now;
    if (!dragging) rot[0] = (rot[0] + dt * 0.0045) % 360;          // about 4.5° a second
    if (now > nextBlink) { blinkUntil = now + 130; nextBlink = now + 5200 + Math.random() * 1600; }
    planeT = Math.sin((now - startAt) / 1400) * 0.025;
    proj.rotate(rot);
    draw(now);
    if (animating()) raf = requestAnimationFrame(frame);
  }
  function start() { if (!raf && animating()) { last = 0; raf = requestAnimationFrame(frame); } }
  function stop() { if (raf) cancelAnimationFrame(raf); raf = 0; }
  const redraw = () => { proj.rotate(rot); if (!raf) requestAnimationFrame(() => draw()); };

  // ── dragging with mouse, pen or finger ──
  let px = 0, py = 0;
  const clampLat = (v) => Math.max(-70, Math.min(70, v));
  function down(e) {
    dragging = true; px = e.clientX; py = e.clientY;
    stage.setPointerCapture?.(e.pointerId); stage.classList.add('grabbing');
  }
  function move(e) {
    if (!dragging) return;
    const k = 0.32 * (BOARD / Math.max(1, stage.clientWidth));
    rot[0] += (e.clientX - px) * k * 0.5;
    rot[1] = clampLat(rot[1] - (e.clientY - py) * k * 0.5);
    px = e.clientX; py = e.clientY;
    redraw();
  }
  function up() { dragging = false; stage.classList.remove('grabbing'); }
  function key(e) {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { rot[0] += e.key === 'ArrowRight' ? 12 : -12; e.preventDefault(); redraw(); }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { rot[1] = clampLat(rot[1] + (e.key === 'ArrowUp' ? -8 : 8)); e.preventDefault(); redraw(); }
  }
  stage.addEventListener('pointerdown', down);
  stage.addEventListener('pointermove', move);
  stage.addEventListener('pointerup', up);
  stage.addEventListener('pointercancel', up);
  stage.addEventListener('keydown', key);

  const ro = new ResizeObserver(resize);
  ro.observe(stage);
  const io = new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; onScreen ? start() : stop(); });
  io.observe(host);
  const vis = () => (document.hidden ? stop() : start());
  document.addEventListener('visibilitychange', vis);
  const motion = () => (reduce.matches ? (stop(), draw()) : start());
  const themeWatch = new MutationObserver(() => { readInk(); draw(); });
  themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  reduce.addEventListener?.('change', motion);

  resize();
  start();

  return function unmount() {
    stop();
    ro.disconnect(); io.disconnect(); themeWatch.disconnect();
    document.removeEventListener('visibilitychange', vis);
    reduce.removeEventListener?.('change', motion);
    host.innerHTML = '';
    host.classList.remove('planet');
    tags.length = 0;
  };
}
