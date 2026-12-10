import * as THREE from 'three';

/* =====================================================================
   ТЕНЬ ТРЁХГЛАВОГО ЗМЕЯ.
   Огромная тёмная тень скользит по земле и по крышам — будто над землёй пролетел Змей Горыныч.
   Силуэт рисуется на canvas (вид сверху: тело, длинный хвост, три шеи с головами, две пары крыльев-перепонок),
   несколько кадров взмаха крыльев подменяются в материале. Плоскость висит выше всех построек и
   рисуется поверх них полупрозрачной чёрной маской, поэтому тень ложится и на землю, и на дома.
   ===================================================================== */
const CW = 1024, CH = 512;

/** один кадр: flap 0…1 — размах крыльев (1 — крылья раскинуты, 0 — прижаты), sway — покачивание голов */
function drawDragon(c: CanvasRenderingContext2D, flap: number, sway: number) {
  c.clearRect(0, 0, CW, CH);
  c.save();
  try { c.filter = 'blur(2.2px)'; } catch { /* старый браузер — без размытия */ }
  c.fillStyle = '#000';
  c.strokeStyle = '#000';
  c.lineCap = 'round'; c.lineJoin = 'round';
  const cy = 256;

  // — крылья: перепонка между «пальцами», рваный задний край. Верхнее и нижнее — зеркальны.
  const wing = (dir: 1 | -1) => {
    c.save();
    c.translate(0, cy); c.scale(1, dir * (0.28 + 0.72 * flap)); c.translate(0, -cy);
    c.beginPath();
    c.moveTo(585, cy - 14);
    c.lineTo(520, cy - 128);                       // предплечье
    c.lineTo(455, cy - 206);                       // запястье
    c.quadraticCurveTo(428, cy - 238, 372, cy - 250); // коготь крыла
    c.quadraticCurveTo(376, cy - 196, 338, cy - 168);
    c.quadraticCurveTo(334, cy - 136, 290, cy - 112);   // зубцы перепонки
    c.quadraticCurveTo(292, cy - 84, 252, cy - 62);
    c.quadraticCurveTo(300, cy - 54, 330, cy - 40);
    c.lineTo(430, cy - 14);
    c.closePath(); c.fill();
    // кости-пальцы чуть толще перепонки
    c.lineWidth = 7;
    for (const [x, y] of [[372, cy - 250], [338, cy - 168], [290, cy - 112], [252, cy - 62]] as [number, number][]) { c.beginPath(); c.moveTo(455, cy - 206); c.lineTo(x, y); c.stroke(); }
    c.lineWidth = 12; c.beginPath(); c.moveTo(585, cy - 14); c.lineTo(520, cy - 128); c.lineTo(455, cy - 206); c.stroke();
    c.restore();
  };
  wing(1); wing(-1);

  // — хвост: цепочка кругов с убывающим радиусом по S-кривой, на конце — лопасть-«копьё»
  for (let i = 0; i <= 60; i++) {
    const t = i / 60, x = 440 - t * 400, y = cy + Math.sin(t * 5.2 + sway * 0.6) * 26 * t, r = 31 * (1 - t) + 3.2;
    c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
  }
  { const ex = 40, ey = cy + Math.sin(5.2 + sway * 0.6) * 26; c.beginPath(); c.moveTo(ex + 10, ey); c.lineTo(ex - 18, ey - 24); c.lineTo(ex - 40, ey); c.lineTo(ex - 18, ey + 24); c.closePath(); c.fill(); }

  // — тело и лапы
  c.beginPath(); c.ellipse(520, cy, 128, 42, 0, 0, Math.PI * 2); c.fill();
  for (const dy of [-1, 1]) { c.beginPath(); c.moveTo(470, cy + dy * 30); c.lineTo(436, cy + dy * 72); c.lineTo(458, cy + dy * 76); c.lineTo(500, cy + dy * 38); c.closePath(); c.fill(); }
  for (const dy of [-1, 1]) { c.beginPath(); c.moveTo(580, cy + dy * 28); c.lineTo(606, cy + dy * 64); c.lineTo(628, cy + dy * 58); c.lineTo(604, cy + dy * 24); c.closePath(); c.fill(); }

  // — три шеи с головами: S-образный изгиб, на конце клин головы с рогами и раскрытой пастью
  const heads: { y: number }[] = [{ y: -128 }, { y: 0 }, { y: 128 }];
  heads.forEach((h, k) => {
    const sw = Math.sin(sway + k * 2.1) * 16;
    const hx = 880 + (k === 1 ? 70 : 0), hy = cy + h.y + sw;
    const p0 = [620, cy + h.y * 0.12], p1 = [700, cy + h.y * 0.1 - sw * 0.6], p2 = [790 + (k === 1 ? 40 : 0), cy + h.y * 1.1 + sw * 0.8], p3 = [hx, hy];
    for (let i = 0; i <= 28; i++) {
      const t = i / 28, u = 1 - t;
      const x = u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0];
      const y = u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1];
      c.beginPath(); c.arc(x, y, 19 - t * 7, 0, Math.PI * 2); c.fill();
    }
    // направление взгляда — по касательной к концу шеи
    const ang = Math.atan2(p3[1] - p2[1], p3[0] - p2[0]);
    c.save(); c.translate(hx, hy); c.rotate(ang);
    c.beginPath(); c.ellipse(8, 0, 34, 15, 0, 0, Math.PI * 2); c.fill();               // череп
    c.beginPath(); c.moveTo(30, -9); c.lineTo(74, -5); c.lineTo(74, 3); c.lineTo(30, 9); c.closePath(); c.fill(); // морда
    c.beginPath(); c.moveTo(36, 3); c.lineTo(66, 15); c.lineTo(36, 12); c.closePath(); c.fill();                   // нижняя челюсть
    for (const s of [-1, 1]) { c.beginPath(); c.moveTo(-6, s * 10); c.lineTo(-46, s * 26); c.lineTo(-22, s * 6); c.closePath(); c.fill(); } // рога
    c.restore();
  });
  c.restore();
}

/** Тень змея: плоскость с кадрами анимации. from/to — центр тени в начале и в конце пролёта (x, z), y — высота над всеми постройками. */
export class DragonShadow {
  mesh: THREE.Mesh;
  private frames: THREE.CanvasTexture[] = [];
  private mat: THREE.MeshBasicMaterial;
  t = 0; dur: number; done = false;
  private fromX: number; private fromZ: number; private toX: number; private toZ: number;
  constructor(scene: THREE.Scene, from: [number, number], to: [number, number], dur: number, y = 11, width = 78) {
    this.fromX = from[0]; this.fromZ = from[1]; this.toX = to[0]; this.toZ = to[1]; this.dur = dur;
    const N = 8;
    for (let i = 0; i < N; i++) {
      const cv = document.createElement('canvas'); cv.width = CW; cv.height = CH;
      const ph = (i / N) * Math.PI * 2;
      drawDragon(cv.getContext('2d')!, 0.5 + 0.5 * Math.cos(ph), ph);
      const tx = new THREE.CanvasTexture(cv); tx.colorSpace = THREE.SRGBColorSpace; this.frames.push(tx);
    }
    this.mat = new THREE.MeshBasicMaterial({ map: this.frames[0], color: 0x000000, transparent: true, opacity: 0, depthWrite: false, fog: false });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, width * CH / CW).rotateX(-Math.PI / 2), this.mat);
    this.mesh.position.set(from[0], y, from[1]);
    this.mesh.rotation.y = -Math.atan2(to[1] - from[1], to[0] - from[0]); // нос текстуры смотрит в +X
    this.mesh.renderOrder = 60; this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }
  update(dt: number) {
    if (this.done) return;
    this.t += dt;
    const k = Math.min(1, this.t / this.dur);
    this.mesh.position.x = this.fromX + (this.toX - this.fromX) * k;
    this.mesh.position.z = this.fromZ + (this.toZ - this.fromZ) * k;
    this.mat.map = this.frames[Math.floor(this.t * 6.5) % this.frames.length];
    this.mat.opacity = 0.62 * Math.min(1, k / 0.12, (1 - k) / 0.12);
    if (k >= 1) this.dispose();
  }
  dispose() {
    if (this.done) return; this.done = true;
    this.mesh.parent?.remove(this.mesh);
    this.frames.forEach(f => f.dispose()); this.mat.dispose(); this.mesh.geometry.dispose();
  }
}
