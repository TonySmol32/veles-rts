import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { initSimplifier, prepareShadowProxies } from './lod';
import { prepareBuildingLods } from './bldLod';
import { makeMatte } from './look';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { _t } from '../i18n';

/* =====================================================================
   Загрузка собственных GLB-моделей (здания и крестьяне).

   Файлы лежат в public/models и отдаются отдельными файлами (в index.html они не вшиты).
   Адреса — относительно страницы (document.baseURI): работает и в корне сайта, и в подпапке GitHub Pages.

   КАК ЭТО РАБОТАЕТ (после переработки):
     • ВСЕ модели грузятся на экране загрузки (GameApp.tsx) — к началу игры они уже в памяти, шейдеры и текстуры
       зданий прогреты (Game.warmup), поэтому «призрак» здания появляется мгновенно, а не после скачивания файла;
     • каждая модель скачивается через fetch с «сторожем простоя» (нет данных STALL_MS — запрос обрывается),
       проверяется (сигнатура glTF, полный размер тела, наличие мешей) и при ошибке перезапрашивается ATTEMPTS раз
       с нарастающей паузой (повторы идут с другим параметром в адресе — битая запись в кэше браузера не мешает);
     • если модель всё же не загрузилась (сеть пропала), игра НЕ забывает о ней: фоновые повторы идут с нарастающим
       интервалом, а когда файл приходит — здания-заглушки заменяются настоящими моделями (см. onModelLoaded);
     • здание, чей файл ещё не готов, получает процедурную заглушку только на это время.
   Рядом с каждым зданием лежит маска окон <имя>.win.webp (старый вариант, см. tools/build-window-masks.mjs).
   ===================================================================== */
const ASSET_VER = '10'; // поднимать при замене файлов в public/models (иначе браузер отдаст старое из кэша)
const modelUrl = (n: string, retry = 0) => new URL(`models/${n}.glb?v=${ASSET_VER}${retry ? `&r=${retry}` : ''}`, document.baseURI).href;
const maskUrl = (n: string) => new URL(`models/${n}.win.webp?v=${ASSET_VER}`, document.baseURI).href;
const modelsBase = () => new URL('models/', document.baseURI).href;

/** Нужны для самого старта игры: крестьяне и градница (стартовое здание). Остальные модели грузятся там же, на экране загрузки. */
export const CORE_MODELS = ['krestyan', 'krestyan2', 'grad'];

/** попыток скачать файл за один вызов loadModel, и сколько мс без единого байта считается обрывом */
const ATTEMPTS = 3, STALL_MS = 15000;

const store = new Map<string, GLTF>();
const masks = new Map<string, THREE.Texture | null>();
const pending = new Map<string, Promise<void>>();
const retryTimers = new Map<string, number>();
const retryCount = new Map<string, number>();
const listeners = new Set<(name: string) => void>();
export const loaded = { ok: false, failed: [] as string[] };

let loader: GLTFLoader | null = null;
function getLoader() {
  if (!loader) { loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder as any); }
  return loader;
}
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

/** Скачивает файл целиком. Обрыв по простою, проверка HTTP-кода и полноты тела — вместо «вечной» загрузки без ответа. */
async function fetchBuffer(url: string): Promise<ArrayBuffer> {
  const ctl = new AbortController();
  let timer = window.setTimeout(() => ctl.abort(), STALL_MS);
  const kick = () => { clearTimeout(timer); timer = window.setTimeout(() => ctl.abort(), STALL_MS); };
  try {
    const res = await fetch(url, { signal: ctl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const want = Number(res.headers.get('content-length')) || 0, enc = res.headers.get('content-encoding');
    if (!res.body) return await res.arrayBuffer();
    const reader = res.body.getReader(), chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value); total += value.length; kick();
    }
    if (want && !enc && total !== want) throw new Error(_t('файл получен не полностью: {0} из {1} байт', total, want));
    const out = new Uint8Array(total); let o = 0;
    for (const c of chunks) { out.set(c, o); o += c.length; }
    return out.buffer;
  } finally { clearTimeout(timer); }
}

/** Одна полноценная загрузка модели: скачать → проверить → разобрать; при ошибке — повтор с паузой 0,5 → 1,5 с. */
async function fetchModel(name: string): Promise<GLTF> {
  let last: unknown;
  for (let a = 0; a < ATTEMPTS; a++) {
    if (a) await sleep(500 * 3 ** (a - 1));
    try {
      const buf = await fetchBuffer(modelUrl(name, a));
      // сервер мог вернуть страницу-заглушку (index.html / 404) со статусом 200 — это не GLB
      if (buf.byteLength < 20 || new TextDecoder().decode(new Uint8Array(buf, 0, 4)) !== 'glTF') throw new Error(_t('ответ сервера — не GLB-файл'));
      const gl = await getLoader().parseAsync(buf, modelsBase());
      let meshes = 0; gl.scene.traverse((o: any) => { if (o.isMesh) meshes++; });
      if (!meshes) throw new Error(_t('в модели нет мешей'));
      return gl;
    } catch (e) { last = e; console.warn(`GLB «${name}»: попытка ${a + 1} из ${ATTEMPTS} не удалась`, e); }
  }
  throw last;
}

function scheduleRetry(name: string) {
  if (retryTimers.has(name)) return;
  const n = retryCount.get(name) ?? 0; retryCount.set(name, n + 1);
  retryTimers.set(name, window.setTimeout(() => { retryTimers.delete(name); void loadModel(name); }, Math.min(60000, 4000 * 2 ** n)));
}

/** Загружает одну модель. Повторные вызовы возвращают тот же Promise. Promise всегда выполняется (ошибка — в loaded.failed + фоновые повторы). */
export function loadModel(name: string): Promise<void> {
  if (store.has(name)) return Promise.resolve();
  let p = pending.get(name);
  if (p) return p;
  p = (async () => {
    try {
      await initSimplifier(); // LOD1 юнитов и теневые двойники зданий строятся упрощением — нужен готовый WASM
      const gl = await fetchModel(name);
      // анизотропная фильтрация: текстуры домов остаются чёткими под наклонной камерой
      // + дерево / камень / ткань — матовые (metalness 0, roughness 0.85–0.95), без пластикового глянца
      gl.scene.traverse((o: any) => {
        if (!o.isMesh) return;
        for (const m of ([] as any[]).concat(o.material)) {
          makeMatte(m, 0.9);
          for (const k of ['map', 'normalMap', 'aoMap', 'emissiveMap']) if (m?.[k]) m[k].anisotropy = name.startsWith('krestyan') ? 4 : 8;
        }
      });
      if (!name.startsWith('krestyan')) { try { prepareShadowProxies(gl.scene); } catch (e) { console.warn('теневой двойник:', name, e); } } // здания: упрощённые копии для карты теней (до показа, на экране загрузки)
      if (!name.startsWith('krestyan')) { try { prepareBuildingLods(gl.scene, name); } catch (e) { console.warn('LOD здания:', name, e); } } // LOD1 / LOD2 зданий (bldLod.ts): общие геометрии на все дома этого файла
      store.set(name, gl);
      const i = loaded.failed.indexOf(name); if (i >= 0) loaded.failed.splice(i, 1);
      clearTimeout(retryTimers.get(name)); retryTimers.delete(name); retryCount.delete(name);
      listeners.forEach(f => { try { f(name); } catch (e) { console.warn(e); } });
    } catch (e) {
      console.warn('GLB не загрузился (будут фоновые повторы):', name, e);
      if (!loaded.failed.includes(name)) loaded.failed.push(name);
      scheduleRetry(name);
    } finally { pending.delete(name); }
  })();
  pending.set(name, p);
  return p;
}

/** Подписка на «модель готова» (в том числе после фонового повтора): игра заменяет здания-заглушки настоящими. Возвращает отписку. */
export function onModelLoaded(fn: (name: string) => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }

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

/** Несколько моделей сразу, с прогрессом (экран загрузки игры).
 *  budgetMs — потолок ожидания: если сеть совсем плоха, игра стартует, а недогруженные модели доезжают в фоне (и подменяют заглушки). */
export async function loadModels(names: string[], onProgress?: (done: number, total: number) => void, budgetMs = 60000) {
  let done = 0;
  const all = Promise.all(names.map(n => loadModel(n).then(() => onProgress?.(++done, names.length))));
  await Promise.race([all, sleep(budgetMs)]);
  loaded.ok = true;
}

/** Фоновая подгрузка (наведение на кнопку здания): ошибки молча игнорируются. */
export function prefetchModel(name: string) { void loadModel(name); }

export function gltfOf(name: string): GLTF | undefined { return store.get(name); }
export function windowMaskOf(name: string): THREE.Texture | null { return masks.get(name) ?? null; }
/** модель действительно загружена и готова к показу */
export function isModelLoaded(name: string) { return store.has(name); }
/** модель не удалось загрузить (идут фоновые повторы) */
export function isModelFailed(name: string) { return !store.has(name) && loaded.failed.includes(name); }
