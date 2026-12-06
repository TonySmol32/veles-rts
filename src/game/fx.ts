import * as THREE from 'three';

/* =====================================================================
   Общие визуальные «ручки»: ночь (свет в окнах) и снег (зима).
   Значения обновляет game.ts каждый кадр, а шейдеры материалов читают их.
   ===================================================================== */

/** 0 — день, 1 — глубокая ночь (для окон: сглаженная кривая включения света) */
export const FX = { night: 0, windowGlow: 0 };
/** 0 — снега нет, 1 — полная зима. Общий uniform для всех «снежных» материалов. */
export const SNOW_U = { value: 0 };

/** Общие uniform'ы «живой» растительности: время (ветер) и свет солнца/луны (просвет листвы, контровой свет). */
export const TREE_U = {
  uTime: { value: 0 },
  /** доля листвы на лиственных деревьях: 1 — полная крона, 0 — голые ветви (см. leaves.ts → leafState) */
  uLeaf: { value: 1 },
  uSunDir: { value: new THREE.Vector3(0.4, 0.8, 0.3) },
  uSunCol: { value: new THREE.Color(1, 0.9, 0.7) },
};

export interface SnowOpts {
  /** порог по нормали (y мира), с которого начинается снег / становится полным */
  lo?: number; hi?: number;
  /** доля снега, добавляемая на любую поверхность (кроны лиственных, шапки камней) */
  all?: number;
  /** линейный цвет снега */
  color?: [number, number, number];
}

/**
 * Снег на «смотрящих вверх» поверхностях (крыши, ступени, ветви, камни).
 * Правит diffuseColor прямо в шейдере MeshStandardMaterial, поэтому работает
 * и с текстурами GLB-моделей, и с instanced-деревьями. Сила — общий uniform SNOW_U.
 */
export function applySnow(mat: THREE.Material, o: SnowOpts = {}) {
  const lo = o.lo ?? 0.55, hi = o.hi ?? 0.8, all = o.all ?? 0, c = o.color ?? [0.72, 0.77, 0.84];
  const key = `snow|${lo}|${hi}|${all}|${c.join(',')}`;
  const f = (n: number) => n.toFixed(3);
  mat.onBeforeCompile = function (this: THREE.Material, shader: any, renderer: any) {
    (THREE.Material.prototype as any).onBeforeCompile?.call(this, shader, renderer); // туман войны (ставится при создании Game)
    shader.uniforms.uSnow = SNOW_U;
    shader.fragmentShader = 'uniform float uSnow;\n' + shader.fragmentShader.replace('#include <normal_fragment_maps>',
      `#include <normal_fragment_maps>
      {
        vec3 wN_ = inverseTransformDirection( nonPerturbedNormal, viewMatrix );
        float nz_ = sin(vWPos.x * 2.1 + vWPos.z * 0.7) * 0.5 + sin(vWPos.z * 2.7 - vWPos.x * 1.3) * 0.5 + sin(vWPos.x * 6.3 + vWPos.z * 5.1) * 0.3;
        float s_ = smoothstep(${f(lo)}, ${f(hi)}, wN_.y + nz_ * 0.07);
        s_ = max(s_, ${f(all)}) * uSnow;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(${f(c[0])}, ${f(c[1])}, ${f(c[2])}), s_);
        roughnessFactor = mix(roughnessFactor, 0.95, s_);
      }`);
  };
  mat.customProgramCacheKey = () => key;
  mat.needsUpdate = true;
  return mat;
}
