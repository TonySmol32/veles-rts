import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { initSimplifier } from './lod';
import { makeMatte } from './look';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

/* =====================================================================
   Загрузка собственных GLB-моделей (здания и крестьяне) — ПО ТРЕБОВАНИЮ.

   Файлы лежат в public/models и отдаются отдельными файлами (в index.html они не вшиты):
     • при старте игры грузятся только крестьяне и градница (CORE_MODELS);
     • здание подгружается при первой попытке его построить (см. Input.startPlacing)
       либо раньше — когда игрок наводит курсор на кнопку здания (prefetchModel).
   Адреса — относительно страницы (document.baseURI), поэтому работает и в корне сайта,
   и в подпапке GitHub Pages, и при любом значении `base` в vite.config.
   Модели сжаты meshopt + webp-текстуры (glTF-Transform) — декодер встроен в three.
   Рядом с каждым зданием лежит маска окон <имя>.win.webp (см. tools/build-window-masks.mjs).
   ===================================================================== */
const ASSET_VER = '6'; // поднимать при замене файлов в public/models (иначе браузер отдаст старое из кэша)
const modelUrl = (n: string) => new URL(`models/${n}.glb?v=${ASSET_VER}`, document.baseURI).href;
const maskUrl = (n: string) => new URL(`models/${n}.win.webp?v=${ASSET_VER}`, document.baseURI).href;

/** Нужны сразу при создании игры: крестьяне и градница (стартовое здание). */
export const CORE_MODELS = ['krestyan', 'krestyan2', 'grad'];

const store = new Map<string, GLTF>();
const masks = new Map<string, THREE.Texture | null>();
const pending = new Map<string, Promise<void>>();
export const loaded = { ok: false, failed: [] as string[] };

let loader: GLTFLoader | null = null;
function getLoader() {
  if (!loader) { loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder as any); }
  return loader;
}

/** Загружает одну модель (и маску окон, если она есть). Повторные вызовы возвращают тот же Promise. */
export function loadModel(name: string): Promise<void> {
  if (store.has(name)) return Promise.resolve();
  let p = pending.get(name);
  if (p) return p;
  p = (async () => {
    try {
      if (name.startsWith('krestyan')) await initSimplifier(); // LOD1 юнитов строится упрощением — нужен готовый WASM
      const gl = await getLoader().loadAsync(modelUrl(name));
      // анизотропная фильтрация: текстуры домов остаются чёткими под наклонной камерой
      // + дерево / камень / ткань — матовые (metalness 0, roughness 0.85–0.95), без пластикового глянца
      gl.scene.traverse((o: any) => {
        if (!o.isMesh) return;
        for (const m of ([] as any[]).concat(o.material)) {
          makeMatte(m, 0.9);
          for (const k of ['map', 'normalMap', 'aoMap', 'emissiveMap']) if (m?.[k]) m[k].anisotropy = name.startsWith('krestyan') ? 4 : 8;
        }
      });
      store.set(name, gl);
    } catch (e) { console.warn('GLB не загрузился:', name, e); if (!loaded.failed.includes(name)) loaded.failed.push(name); }
    finally { pending.delete(name); }
  })();
  pending.set(name, p);
  return p;
}

/** Маска окон — готовая картинка (без угадывания по цвету). Нет файла — окна просто не светятся. */
export async function loadMask(name: string) {
  if (masks.has(name)) return;
  try {
    const tex = await new THREE.TextureLoader().loadAsync(maskUrl(name));
    tex.flipY = false;                       // как у текстур glTF
    tex.colorSpace = THREE.SRGBColorSpace;   // край окна затухает круче — свет не «расплывается»
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = 4;
    masks.set(name, tex);
  } catch { masks.set(name, null); }
}

/** Несколько моделей сразу, с прогрессом (экран загрузки игры). */
export async function loadModels(names: string[], onProgress?: (done: number, total: number) => void) {
  let done = 0;
  await Promise.all(names.map(n => loadModel(n).then(() => onProgress?.(++done, names.length))));
  loaded.ok = true;
}

/** Фоновая подгрузка (наведение на кнопку здания): ошибки молча игнорируются. */
export function prefetchModel(name: string) { void loadModel(name); }

export function gltfOf(name: string): GLTF | undefined { return store.get(name); }
export function windowMaskOf(name: string): THREE.Texture | null { return masks.get(name) ?? null; }
export function isModelLoaded(name: string) { return store.has(name) || loaded.failed.includes(name); }
