import * as THREE from 'three';

/* =====================================================================
   ПРИМЯТАЯ ТРАВА

   Карта «пригибания» — маленькая текстура (3 пикселя на единицу карты, два канала: куда клонит растение).
   Каждый кадр юниты «штампуют» в неё направление, в которое их ноги отгибают траву (от центра тела + немного по ходу движения),
   а затухает она сама: трава медленно распрямляется (≈ 2 с). Все шейдеры растений (пучки, колоски, цветы, папоротники)
   читают эту текстуру в вершинном шейдере и сгибают стебли: чем выше точка стебля, тем сильнее смещение;
   высота при этом сохраняется (стебель ложится, а не растягивается).
   ===================================================================== */
const RES = 3;
const NEUTRAL = 128;
/** сторона плитки «грязной» области, текселей: на видеокарту уходят только плитки, где трава менялась в этом кадре */
const TILE = 32;

const flat = new THREE.DataTexture(new Uint8Array([NEUTRAL, NEUTRAL]), 1, 1, THREE.RGFormat, THREE.UnsignedByteType);
flat.needsUpdate = true;

/** Общие uniform'ы: подставляются во все материалы растений (shader.uniforms.* = TRAMPLE_U.*) */
export const TRAMPLE_U = {
  uBendTex: { value: flat as THREE.Texture },
  uBendSz: { value: new THREE.Vector2(1 / 160, 1 / 110) },
};

/** Вершинный код сгиба: вставляется прямо перед `#include <project_vertex>`. ref — «опорная» высота растения в мировых единицах. */
const bendGlsl = (ref: number) => `
  #ifdef USE_INSTANCING
  {
    mat3 bm_ = mat3(instanceMatrix);
    float by_ = max(transformed.y, 0.0) * length(bm_[1]);
    float bw_ = pow(clamp(by_ / ${ref.toFixed(3)}, 0.0, 1.25), 1.5);
    if (bw_ > 0.002) {
      vec3 bp_ = vec3(instanceMatrix[3]) + bm_ * transformed;
      vec2 bv_ = (texture2D(uBendTex, bp_.xz * uBendSz).rg - 0.50196) * 2.0079;
      float bl_ = length(bv_);
      if (bl_ > 0.004) {
        float ol_ = min(bl_ * bw_ * ${(ref * 0.95).toFixed(3)}, by_ * 0.96);
        vec2 off_ = bv_ / bl_ * ol_;
        float ny_ = sqrt(max(by_ * by_ - ol_ * ol_, 0.0));
        vec3 wd_ = vec3(off_.x, ny_ - by_, off_.y);
        transformed += vec3(
          dot(bm_[0], wd_) / max(dot(bm_[0], bm_[0]), 1e-6),
          dot(bm_[1], wd_) / max(dot(bm_[1], bm_[1]), 1e-6),
          dot(bm_[2], wd_) / max(dot(bm_[2], bm_[2]), 1e-6));
      }
    }
  }
  #endif
`;

/** Подключает сгиб к шейдеру материала (вызывать ПОСЛЕ остальных правок вершинного шейдера). */
export function bendShader(shader: any, ref: number) {
  shader.uniforms.uBendTex = TRAMPLE_U.uBendTex;
  shader.uniforms.uBendSz = TRAMPLE_U.uBendSz;
  shader.vertexShader = 'uniform sampler2D uBendTex; uniform vec2 uBendSz;\n' + shader.vertexShader.replace('#include <project_vertex>', bendGlsl(ref) + '\n#include <project_vertex>');
}

export class Trample {
  private w: number; private h: number;
  private data: Uint8Array;
  private vx: Float32Array; private vz: Float32Array;
  private act: Uint8Array; private list: number[] = [];
  private tex: THREE.DataTexture;
  private dirty = false;
  /* Раньше при любом изменении текстура (≈ 480×330×2 байта) заливалась на GPU целиком — каждый кадр, пока хоть где-то трава примята или распрямляется.
     Теперь отслеживаем «грязные» плитки 32×32 и дозаливаем только их (renderer.copyTextureToTexture из «теневой» копии без своей GPU-версии).
     Полная заливка — один раз при создании (и если рендерера под рукой нет). */
  private tilesX: number; private tilesY: number; private tileDirty: Uint8Array;
  private src: THREE.DataTexture; private uploaded = false;
  private box = new THREE.Box2(); private at = new THREE.Vector2();

  constructor(W: number, H: number) {
    this.w = W * RES; this.h = H * RES;
    this.data = new Uint8Array(this.w * this.h * 2).fill(NEUTRAL);
    this.vx = new Float32Array(this.w * this.h); this.vz = new Float32Array(this.w * this.h);
    this.act = new Uint8Array(this.w * this.h);
    const t = new THREE.DataTexture(this.data, this.w, this.h, THREE.RGFormat, THREE.UnsignedByteType);
    t.magFilter = t.minFilter = THREE.LinearFilter; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.generateMipmaps = false; t.unpackAlignment = 1; t.needsUpdate = true;
    this.tex = t;
    this.src = new THREE.DataTexture(this.data, this.w, this.h, THREE.RGFormat, THREE.UnsignedByteType); // только источник данных, на GPU сама не попадает
    this.src.unpackAlignment = 1;
    this.tilesX = Math.ceil(this.w / TILE); this.tilesY = Math.ceil(this.h / TILE); this.tileDirty = new Uint8Array(this.tilesX * this.tilesY);
    TRAMPLE_U.uBendTex.value = t; TRAMPLE_U.uBendSz.value.set(1 / W, 1 / H);
  }

  /** Отгибает траву вокруг точки: (fx,fz) — направление движения (единичное), rad — радиус тела, str — сила 0…1 */
  stamp(x: number, z: number, fx: number, fz: number, rad: number, str: number) {
    const i0 = Math.max(0, Math.floor((x - rad) * RES)), i1 = Math.min(this.w - 1, Math.ceil((x + rad) * RES));
    const j0 = Math.max(0, Math.floor((z - rad) * RES)), j1 = Math.min(this.h - 1, Math.ceil((z + rad) * RES));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const dx = (i + 0.5) / RES - x, dz = (j + 0.5) / RES - z, d = Math.hypot(dx, dz);
      if (d >= rad) continue;
      const t = 1 - d / rad, s = str * t * t * (3 - 2 * t);
      let px: number, pz: number;
      if (d < 0.1) { px = fx; pz = fz; } else { px = dx / d + fx * 0.65; pz = dz / d + fz * 0.65; const l = Math.hypot(px, pz) || 1; px /= l; pz /= l; }
      const k = j * this.w + i, cur = Math.hypot(this.vx[k], this.vz[k]);
      if (s <= cur) continue;
      this.vx[k] = px * s; this.vz[k] = pz * s;
      this.data[k * 2] = NEUTRAL + Math.round(px * s * 127); this.data[k * 2 + 1] = NEUTRAL + Math.round(pz * s * 127);
      if (!this.act[k]) { this.act[k] = 1; this.list.push(k); }
      this.tileDirty[((j / TILE) | 0) * this.tilesX + ((i / TILE) | 0)] = 1;
      this.dirty = true;
    }
  }

  /** Трава распрямляется; текстура обновляется только когда что-то менялось */
  update(dt: number, renderer?: THREE.WebGLRenderer) {
    if (this.list.length) {
      const k = Math.exp(-dt / 2.1), L = this.list, W = this.w; let n = 0;
      for (let q = 0; q < L.length; q++) {
        const c = L[q]; let x = this.vx[c] * k, z = this.vz[c] * k;
        this.tileDirty[Math.floor(c / W / TILE) * this.tilesX + Math.floor((c % W) / TILE)] = 1;
        if (Math.abs(x) + Math.abs(z) < 0.02) { x = z = 0; this.act[c] = 0; this.data[c * 2] = this.data[c * 2 + 1] = NEUTRAL; }
        else { L[n++] = c; this.data[c * 2] = NEUTRAL + Math.round(x * 127); this.data[c * 2 + 1] = NEUTRAL + Math.round(z * 127); }
        this.vx[c] = x; this.vz[c] = z;
      }
      L.length = n; this.dirty = true;
    }
    if (!this.dirty) return;
    this.dirty = false;
    if (!renderer || !this.uploaded) { this.tex.needsUpdate = true; this.uploaded = !!renderer; this.tileDirty.fill(0); return; } // первая (или без рендерера — каждая) заливка — целиком
    // дозаливка грязных плиток; соседние в строке склеиваются в одну область
    const tx = this.tilesX, B = this.box, A = this.at;
    for (let ty = 0; ty < this.tilesY; ty++) {
      for (let x = 0; x < tx; x++) {
        if (!this.tileDirty[ty * tx + x]) continue;
        let e = x; while (e + 1 < tx && this.tileDirty[ty * tx + e + 1]) e++;
        for (let q = x; q <= e; q++) this.tileDirty[ty * tx + q] = 0;
        B.min.set(x * TILE, ty * TILE); B.max.set(Math.min(this.w, (e + 1) * TILE), Math.min(this.h, (ty + 1) * TILE));
        A.set(B.min.x, B.min.y);
        renderer.copyTextureToTexture(this.src, this.tex, B, A);
        x = e;
      }
    }
  }
}
