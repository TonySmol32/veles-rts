import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

/* =====================================================================
   Загрузка собственных GLB-моделей (здания и крестьяне).
   Файлы лежат в src/assets/models и при сборке вшиваются в единый index.html.
   Модели сжаты meshopt + webp-текстуры (glTF-Transform) — декодер встроен в three.
   ===================================================================== */
const urls = import.meta.glob('../assets/models/*.glb', { query: '?url', import: 'default', eager: true }) as Record<string, string>;

const store = new Map<string, GLTF>();
export const loaded = { ok: false, failed: [] as string[] };

/** Цветокоррекция текстур зданий: «лавово»-красные и оранжевые участки (ковры, ставни, полосы) приглушаются и чуть темнеют —
 *  в духе рисованной картинки, где красный — акцент, а не неон. Дерево, кровля и камень почти не меняются. */
const gradedTex = new Map<THREE.Texture, THREE.Texture>();
function gradeTexture(tex: THREE.Texture): THREE.Texture {
  const hit = gradedTex.get(tex); if (hit) return hit;
  let out = tex;
  try {
    const img = tex.image as any, w = img?.width, h = img?.height;
    if (w && h && w * h <= 4096 * 4096) {
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      const c = cv.getContext('2d', { willReadFrequently: true })!;
      c.drawImage(img, 0, 0);
      const im = c.getImageData(0, 0, w, h), d = im.data;
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i], g = d[i + 1], b = d[i + 2], mx = Math.max(r, g, b);
        if (mx < 95 || r < g * 1.5 || r < b * 1.8) continue;
        const k = Math.min(1, (r / Math.max(1, g) - 1.5) / 0.9) * Math.min(1, (mx - 95) / 80);
        const l = 0.3 * r + 0.59 * g + 0.11 * b, ds = 0.5 * k, dk = 1 - 0.2 * k;
        d[i] = (r + (l - r) * ds) * dk; d[i + 1] = (g + (l - g) * ds) * dk; d[i + 2] = (b + (l - b) * ds) * dk;
      }
      c.putImageData(im, 0, 0);
      const t = new THREE.CanvasTexture(cv);
      t.flipY = tex.flipY; t.wrapS = tex.wrapS; t.wrapT = tex.wrapT; t.colorSpace = tex.colorSpace; t.channel = tex.channel; t.anisotropy = 8;
      t.repeat.copy(tex.repeat); t.offset.copy(tex.offset); t.rotation = tex.rotation; t.center.copy(tex.center); t.name = tex.name;
      out = t;
    }
  } catch (e) { console.warn('texture grade failed', e); }
  gradedTex.set(tex, out); return out;
}

function nameOf(path: string) { return path.split('/').pop()!.replace('.glb', ''); }

export async function loadAssets(onProgress?: (done: number, total: number) => void) {
  const entries = Object.entries(urls);
  let done = 0;
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder as any);
  await Promise.all(entries.map(async ([path, url]) => {
    const n = nameOf(path);
    try {
      const gl = await loader.loadAsync(url);
      // анизотропная фильтрация: текстуры домов остаются чёткими под наклонной камерой
      gl.scene.traverse((o: any) => { if (o.isMesh) for (const m of ([] as any[]).concat(o.material)) for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap']) if (m?.[k]) m[k].anisotropy = 8; });
      if (!n.startsWith('krestyan')) gl.scene.traverse((o: any) => { if (o.isMesh) for (const m of ([] as any[]).concat(o.material)) if (m?.map) m.map = gradeTexture(m.map); });
      store.set(n, gl);
    }
    catch (e) { console.warn('GLB не загрузился:', n, e); loaded.failed.push(n); }
    onProgress?.(++done, entries.length);
  }));
  loaded.ok = true;
}

export function gltfOf(name: string): GLTF | undefined { return store.get(name); }
