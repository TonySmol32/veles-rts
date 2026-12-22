/* Журнал ошибок и глобальный сборщик. Модуль лёгкий — не импортирует игру (подключается из main.tsx первым).

   • Кольцевой буфер последних 30 ошибок живёт в localStorage (`veles-errlog`) и переживает перезагрузку страницы.
     Подряд идущие одинаковые ошибки склеиваются (счётчик n) — покадровый сбой не вымывает из журнала всё остальное.
   • window 'error' и 'unhandledrejection' пишутся в тот же журнал.
   • Первая «игровая» ошибка за сессию (сбой юнита / подсистемы / границы React) дёргает зарегистрированные крючки:
     crash — запись в отдельный слот 'crash', boundary — обычное автосохранение. Крючки ставит GameApp. */

export interface ErrEntry { t: number; kind: string; msg: string; stack?: string; where?: string; n?: number }

export const ERRLOG_KEY = 'veles-errlog';
const MAX = 30;

let mem: ErrEntry[] | null = null;
function load(): ErrEntry[] {
  if (mem) return mem;
  try { const r = localStorage.getItem(ERRLOG_KEY); const a = r ? JSON.parse(r) : []; mem = Array.isArray(a) ? a.slice(-MAX) : []; } catch { mem = []; }
  return mem!;
}
function persist() { try { localStorage.setItem(ERRLOG_KEY, JSON.stringify(mem ?? [])); } catch { /* квота: журнал — не повод ломать игру */ } }

const text = (e: unknown): { msg: string; stack?: string } => {
  if (e instanceof Error) return { msg: `${e.name}: ${e.message}`, stack: e.stack?.split('\n').slice(0, 6).join('\n') };
  try { return { msg: typeof e === 'string' ? e : JSON.stringify(e) ?? String(e) }; } catch { return { msg: String(e) }; }
};

/** Записать ошибку в журнал (без побочных эффектов, кроме localStorage) */
export function logError(kind: string, err: unknown, where?: string): void {
  try {
    const a = load(), { msg, stack } = text(err), last = a[a.length - 1];
    if (last && last.kind === kind && last.msg === msg && last.where === where) { last.n = (last.n ?? 1) + 1; last.t = Date.now(); }
    else { a.push({ t: Date.now(), kind, msg: msg.slice(0, 400), stack, where }); while (a.length > MAX) a.shift(); }
    persist();
  } catch { /* ignore */ }
}
export const getErrLog = (): ErrEntry[] => load().slice();
export function clearErrLog(): void { mem = []; try { localStorage.removeItem(ERRLOG_KEY); } catch { /* ignore */ } }

/** Текст для отчёта (F3 → «Копировать отчёт») */
export function errReport(limit = MAX): string {
  const a = load().slice(-limit);
  if (!a.length) return 'Ошибок нет';
  return a.map(e => `[${new Date(e.t).toISOString()}] ${e.kind}${e.where ? ' @ ' + e.where : ''}${e.n && e.n > 1 ? ` ×${e.n}` : ''}: ${e.msg}${e.stack ? '\n' + e.stack.split('\n').slice(1, 4).join('\n') : ''}`).join('\n');
}

/* ---------- первая ошибка за сессию ---------- */
export const crashHooks: { crash?: () => void; boundary?: () => void } = {};
const fired = { crash: false, boundary: false };
export const sessionErrors = { count: 0 };

/** Ошибка игровой логики (юнит, подсистема шага, анимация): в журнал + при самой первой за сессию — запись в слот 'crash' */
export function reportGameError(kind: string, err: unknown, where?: string): void {
  sessionErrors.count++;
  logError(kind, err, where);
  if (!fired.crash) {
    fired.crash = true;
    try { crashHooks.crash?.(); } catch (e) { console.error('crash save failed', e); }
  }
}
/** Сбой в границе React: в журнал + при первом срабатывании — обычное автосохранение (и слот 'crash', если ещё не писали) */
export function reportBoundaryError(name: string, err: unknown): void {
  sessionErrors.count++;
  logError('boundary', err, name);
  if (!fired.crash) { fired.crash = true; try { crashHooks.crash?.(); } catch { /* ignore */ } }
  if (!fired.boundary) { fired.boundary = true; try { crashHooks.boundary?.(); } catch (e) { console.error('boundary autosave failed', e); } }
}

let installed = false;
export function installGlobalErrorHandlers(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('error', ev => {
    const m = String(ev.message ?? '');
    if (/ResizeObserver loop/i.test(m)) return; // безобидное предупреждение браузера
    if (!ev.error && !m) return; // ошибка загрузки ресурса, не скрипта
    logError('error', ev.error ?? m, ev.filename ? `${ev.filename.split('/').pop()}:${ev.lineno}` : undefined);
  });
  window.addEventListener('unhandledrejection', ev => { logError('promise', ev.reason); });
}
