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

  constructor(W: number, H: number) {
    this.w = W * RES; this.h = H * RES;
    this.data = new Uint8Array(this.w * this.h * 2).fill(NEUTRAL);
    this.vx = new Float32Array(this.w * this.h); this.vz = new Float32Array(this.w * this.h);
    this.act = new Uint8Array(this.w * this.h);
    const t = new THREE.DataTexture(this.data, this.w, this.h, THREE.RGFormat, THREE.UnsignedByteType);
    t.magFilter = t.minFilter = THREE.LinearFilter; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.generateMipmaps = false; t.unpackAlignment = 1; t.needsUpdate = true;
    this.tex = t;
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
      this.dirty = true;
    }
  }

  /** Трава распрямляется; текстура обновляется только когда что-то менялось */
  update(dt: number) {
    if (this.list.length) {
      const k = Math.exp(-dt / 2.1), L = this.list; let n = 0;
      for (let q = 0; q < L.length; q++) {
        const c = L[q]; let x = this.vx[c] * k, z = this.vz[c] * k;
        if (Math.abs(x) + Math.abs(z) < 0.02) { x = z = 0; this.act[c] = 0; this.data[c * 2] = this.data[c * 2 + 1] = NEUTRAL; }
        else { L[n++] = c; this.data[c * 2] = NEUTRAL + Math.round(x * 127); this.data[c * 2 + 1] = NEUTRAL + Math.round(z * 127); }
        this.vx[c] = x; this.vz[c] = z;
      }
      L.length = n; this.dirty = true;
    }
    if (this.dirty) { this.tex.needsUpdate = true; this.dirty = false; }
  }
}
