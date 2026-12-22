import { useEffect, useRef, useState } from 'react';
import bg from '../assets/menu-bg.webp';
import './menu.css';
import { isDialogOpen, confirmDialog } from './dialog';
import { SKIP_SPLASH_KEY } from './Splash';
import { type Lang } from '../i18n';
import { settings, updateSettings, resetSettings, onSettings, isTouchDevice, type Quality, type FontMode } from '../game/settings';
import { fullscreenSupported, setFullscreen, useFullscreen } from '../game/fullscreen';
import { sfx } from '../game/sfx';
import { Trash2 } from 'lucide-react';
// только хранилище (без движка): главное меню остаётся лёгким, пока код игры не загружен
import { hasMapProgress } from '../game/mapState';
import { latestSaveId, readMeta, listSaves, describeMeta, deleteSave, clearAllSaves, hasSaves, AUTO_ID, CRASH_ID, slotIds, type SaveMeta } from '../game/saveStore';
import type { SaveResult } from '../game/save';
import { SandboxPicker } from './SandboxPicker';
import type { SbMap } from '../game/sandboxInfo';
import { _t } from '../i18n';

/* ---------- SVG-элементы (SvgDefs, OrnBand, VelesLogo — в ornaments.tsx: их же использует заставка) ---------- */
import { SvgDefs, OrnBand, VelesLogo } from './ornaments';
import { MenuButton, type MenuIcon } from './MenuButton';
export { SvgDefs, OrnBand };

const BIRDS = [
  { top: '9%', dur: 52, delay: -8, s: 1 }, { top: '12.5%', dur: 52, delay: -7, s: 0.8 }, { top: '11%', dur: 52, delay: -9.5, s: 0.7 },
  { top: '19%', dur: 70, delay: -36, s: 0.8 }, { top: '21%', dur: 70, delay: -34.5, s: 0.6 }, { top: '6%', dur: 95, delay: -60, s: 0.9 },
];

/* ---------- частицы: дым, блики воды, листья ---------- */
function useParticles(stage: React.RefObject<HTMLCanvasElement | null>, fore: React.RefObject<HTMLCanvasElement | null>, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const sc = stage.current, fc = fore.current; if (!sc || !fc) return;
    const sctx = sc.getContext('2d')!, fctx = fc.getContext('2d')!;
    const SW = 1568, SH = 882, K = sc.width / SW;
    sctx.scale(K, K);
    const mobile = isTouchDevice();
    // дым
    const emit: [number, number][] = [[418, 424], [874, 427], [392, 441], [610, 392]];
    type P = { x: number; y: number; r: number; a: number; life: number; max: number; vx: number; vy: number };
    const smoke: P[] = [];
    const glints = Array.from({ length: mobile ? 26 : 50 }, () => {
      const lake = Math.random() < 0.75;
      return { x: lake ? 30 + Math.random() * 760 : 940 + Math.random() * 230, y: lake ? 725 + Math.random() * 150 : 480 + Math.random() * 90, w: 8 + Math.random() * 26, ph: Math.random() * 6.28, sp: 0.6 + Math.random() * 1.4 };
    });
    // листья и пылинки
    const COLS = ['#c8402a', '#e07a2a', '#e8a838', '#a8321f', '#d9622b', '#f0c050'];
    const mk = (init: boolean) => ({ x: Math.random() * window.innerWidth * 1.2 - window.innerWidth * 0.1, y: init ? Math.random() * window.innerHeight : -20 - Math.random() * 120, s: 5 + Math.random() * 8, rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 3, ph: Math.random() * 6.28, vy: 28 + Math.random() * 42, vx: 22 + Math.random() * 40, c: COLS[(Math.random() * COLS.length) | 0], tw: Math.random() * 6 });
    const leaves = Array.from({ length: mobile ? 14 : 30 }, () => mk(true));
    const motes = Array.from({ length: mobile ? 16 : 36 }, () => ({ x: Math.random(), y: Math.random(), r: 0.8 + Math.random() * 1.8, ph: Math.random() * 6.28, sp: 0.15 + Math.random() * 0.35 }));
    let raf = 0, last = performance.now(), t = 0, sacc = 0;
    const resize = () => { fc.width = window.innerWidth; fc.height = window.innerHeight; };
    resize(); window.addEventListener('resize', resize);
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.05, (now - last) / 1000); last = now; t += dt;
      // ---- сцена
      sctx.clearRect(0, 0, SW, SH);
      sacc += dt;
      while (sacc > 0.22) {
        sacc -= 0.22;
        for (const [ex, ey] of emit) if (Math.random() < 0.8) smoke.push({ x: ex + (Math.random() - 0.5) * 4, y: ey, r: 4, a: 0.2 + Math.random() * 0.1, life: 0, max: 5 + Math.random() * 3, vx: 6 + Math.random() * 6, vy: -(14 + Math.random() * 8) });
      }
      for (let i = smoke.length - 1; i >= 0; i--) {
        const p = smoke[i]; p.life += dt; if (p.life > p.max) { smoke.splice(i, 1); continue; }
        const k = p.life / p.max; p.x += (p.vx + Math.sin(t * 0.8 + p.y * 0.03) * 5) * dt; p.y += p.vy * dt * (1 - k * 0.5); p.r = 4 + k * 26;
        const al = p.a * Math.sin(Math.min(1, k * 1.2) * Math.PI) * (1 - k * 0.4);
        const g = sctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r);
        g.addColorStop(0, `rgba(222,226,232,${al})`); g.addColorStop(1, 'rgba(222,226,232,0)');
        sctx.fillStyle = g; sctx.beginPath(); sctx.arc(p.x, p.y, p.r, 0, 6.3); sctx.fill();
      }
      for (const g of glints) {
        const a = Math.max(0, Math.sin(t * g.sp + g.ph)) ** 3 * 0.55;
        if (a < 0.02) continue;
        sctx.fillStyle = `rgba(255,248,230,${a})`; sctx.fillRect(g.x - g.w / 2, g.y, g.w, 1.6);
      }
      // ---- передний план
      fctx.clearRect(0, 0, fc.width, fc.height);
      fctx.globalCompositeOperation = 'lighter';
      for (const m of motes) {
        m.y -= m.sp * 0.012 * dt * 60 * 0.05; m.x += Math.sin(t * 0.4 + m.ph) * 0.0002; if (m.y < -0.02) { m.y = 1.02; m.x = Math.random(); }
        const a = (0.25 + 0.75 * Math.abs(Math.sin(t * 0.9 + m.ph))) * 0.55;
        const px = m.x * fc.width, py = m.y * fc.height;
        const g = fctx.createRadialGradient(px, py, 0, px, py, m.r * 4);
        g.addColorStop(0, `rgba(255,214,140,${a})`); g.addColorStop(1, 'rgba(255,190,100,0)');
        fctx.fillStyle = g; fctx.beginPath(); fctx.arc(px, py, m.r * 4, 0, 6.3); fctx.fill();
      }
      fctx.globalCompositeOperation = 'source-over';
      for (const l of leaves) {
        l.ph += dt * 1.6; l.rot += l.vr * dt; l.tw += dt * 3;
        l.x += (l.vx + Math.sin(l.ph) * 26) * dt; l.y += (l.vy + Math.cos(l.ph * 0.7) * 8) * dt;
        if (l.y > fc.height + 30 || l.x > fc.width + 40) Object.assign(l, mk(false), { x: -30 - Math.random() * fc.width * 0.6 });
        fctx.save(); fctx.translate(l.x, l.y); fctx.rotate(l.rot); fctx.scale(Math.cos(l.tw) * 0.8 + 0.2 * Math.sign(Math.cos(l.tw) || 1), 1);
        fctx.fillStyle = l.c; fctx.globalAlpha = 0.92;
        fctx.beginPath(); fctx.moveTo(0, -l.s); fctx.bezierCurveTo(l.s * 0.9, -l.s * 0.4, l.s * 0.8, l.s * 0.6, 0, l.s); fctx.bezierCurveTo(-l.s * 0.8, l.s * 0.6, -l.s * 0.9, -l.s * 0.4, 0, -l.s); fctx.fill();
        fctx.strokeStyle = 'rgba(60,20,8,.55)'; fctx.lineWidth = 0.8; fctx.beginPath(); fctx.moveTo(0, -l.s); fctx.lineTo(0, l.s); fctx.stroke();
        fctx.restore();
      }
    };
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', resize); };
  }, [stage, fore, enabled]);
}

/* ---------- окна ---------- */
function Modal({ title, onClose, children, width }: { title: string; onClose: () => void; children: React.ReactNode; width?: number }) {
  return (
    <div className="vm-modal-bg" onClick={onClose}>
      <div className="vm-modal" style={width ? { width: `min(${width}px, 100%)` } : undefined} onClick={e => e.stopPropagation()}>
        <div className="vm-modal-head"><h2>{title}</h2><button className="vm-x" onClick={onClose} aria-label={_t('Закрыть')}>✕</button></div>
        <div className="vm-modal-body">{children}</div>
      </div>
    </div>
  );
}

function Seg<T extends string>({ value, opts, onChange }: { value: T; opts: [T, string][]; onChange: (v: T) => void }) {
  return <div className="vm-seg">{opts.map(([v, l]) => <button key={v} className={v === value ? 'on' : ''} onClick={() => onChange(v)}>{l}</button>)}</div>;
}
function Switch({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return <div className={`vm-switch ${on ? 'on' : ''}`} role="switch" aria-checked={on} onClick={() => onChange(!on)} />;
}

type SfxKey = 'sfxVolume' | 'sfxUiVolume' | 'sfxVoiceVolume' | 'sfxWorldVolume' | 'sfxAmbientVolume';
/** ползунок громкости звуковой категории: при отпускании играет образец этой категории */
function SfxSlider({ label, hint, k, cat }: { label: string; hint: string; k: SfxKey; cat: 'master' | 'ui' | 'voice' | 'world' | 'ambient' }) {
  const off = !settings.sfx;
  const test = () => sfx.preview(cat);
  return (
    <div className="vm-row" style={off ? { opacity: .45 } : undefined}><div>{label}<small>{hint}</small></div>
      <input className="vm-range" type="range" min="0" max="1" step="0.05" value={settings[k]} disabled={off} aria-label={label}
        onChange={e => updateSettings({ [k]: +e.target.value })} onPointerUp={test} onKeyUp={test} /></div>
  );
}

/** описание выбранного режима шрифта (функции — чтобы строки переводились уже после загрузки языка) */
const FONT_HINT: Record<FontMode, () => string> = {
  standard: () => _t('Заголовки — древнерусские, а мелкий текст и описания — обычным, хорошо читаемым шрифтом'),
  old: () => _t('Весь текст — древнерусским шрифтом'),
  classic: () => _t('Обычный шрифт без древнерусских начертаний — для тех, кому сложно читать древнерусский'),
};

function SettingsModal({ onClose, onWipe, onLang }: { onClose: () => void; onWipe: () => void; onLang: (l: Lang) => void }) {
  const [, force] = useState(0);
  useEffect(() => onSettings(() => force(x => x + 1)), []);
  const touch = isTouchDevice(), fs = useFullscreen();
  return (
    <Modal title={_t('Настройки')} onClose={onClose}>
      <div className="vm-row"><div>Язык / Language<small>{_t('Применяется после перезагрузки страницы')}</small></div>
        <Seg<Lang> value={settings.lang} opts={[['ru', 'Русский'], ['en', 'English'], ['orv', 'Древнерусскій']]} onChange={onLang} /></div>
      {/* Шрифт: три режима, применяются сразу, без перезагрузки (подробно — src/fonts.ts). Название — заголовок, под ним — описание выбранного режима */}
      <div className="vm-row stack"><div>{_t('Шрифт')}<small>{FONT_HINT[settings.fontMode]()}</small></div>
        <Seg<FontMode> value={settings.fontMode} opts={[['standard', _t('Стандартный')], ['old', _t('Старинный')], ['classic', _t('Классический')]]} onChange={m => updateSettings({ fontMode: m })} /></div>
      {fullscreenSupported() && <div className="vm-row"><div>{_t('На весь экран')}<small>{_t('Игра занимает весь монитор (Esc — выйти)')}</small></div><Switch on={fs} onChange={v => setFullscreen(v)} /></div>}
      <div className="vm-row"><div>{_t('Музыка')}<small>{_t('Фоновая музыка в меню и в игре')}</small></div><Switch on={settings.music} onChange={v => updateSettings({ music: v })} /></div>
      <div className="vm-row" style={settings.music ? undefined : { opacity: .45 }}><div>{_t('Громкость музыки')}<small>{_t('Ползунок вправо — громче')}</small></div>
        <input className="vm-range" type="range" min="0" max="1" step="0.05" value={settings.musicVolume} disabled={!settings.music} onChange={e => updateSettings({ musicVolume: +e.target.value })} /></div>
      <div className="vm-row"><div>{_t('Звуковые эффекты')}<small>{_t('Стройка, здания, бой, кличи воинов, петух и волки')}</small></div><Switch on={settings.sfx} onChange={v => updateSettings({ sfx: v })} /></div>
      <SfxSlider label={_t('Громкость эффектов')} hint={_t('Общий уровень всех звуков')} k="sfxVolume" cat="master" />
      <SfxSlider label={_t('Интерфейс и уведомления')} hint={_t('Мягкий «тук» по кнопкам')} k="sfxUiVolume" cat="ui" />
      <SfxSlider label={_t('Кличи воинов')} hint={_t('Боевой клич воинов, когда они бросаются в бой')} k="sfxVoiceVolume" cat="voice" />
      <SfxSlider label={_t('Стройка, работа и бой')} hint={_t('Удары молотков рабочих, взмахи мечей и копий, лязг клинков, выстрелы, звуки выбранных зданий')} k="sfxWorldVolume" cat="world" />
      <SfxSlider label={_t('Природа вокруг')} hint={_t('Петух на рассвете, вой волка ночью, пчёлы на пасеке')} k="sfxAmbientVolume" cat="ambient" />
      <div className="vm-row" style={settings.sfx ? undefined : { opacity: .45 }}><div>{_t('Поменять левый и правый каналы')}<small>{_t('Источник справа на экране должен звучать справа, слева — слева. Если у вас выходит наоборот (каналы устройства или наушники перепутаны) — включите')}</small></div><Switch on={settings.sfxSwapLR} onChange={v => updateSettings({ sfxSwapLR: v })} /></div>
      <div className="vm-row"><div>{_t('Качество графики')}<small>{_t('Разрешение отрисовки и размер теней')}</small></div>
        <Seg<Quality> value={settings.quality} opts={[['low', _t('Низкое')], ['medium', _t('Среднее')], ['high', _t('Высокое')]]} onChange={q => updateSettings({ quality: q })} /></div>
      <div className="vm-row"><div>{_t('Тени')}<small>{_t('Отключите, если игра тормозит')}</small></div><Switch on={settings.shadows} onChange={v => updateSettings({ shadows: v })} /></div>
      <div className="vm-row"><div>{_t('Анимация меню')}<small>{_t('Туман, листья, дым, птицы')}</small></div><Switch on={settings.menuAnim} onChange={v => updateSettings({ menuAnim: v })} /></div>
      {!touch && <div className="vm-row"><div>{_t('Прокрутка у края экрана')}<small>{_t('Камера движется, когда курсор у границы окна')}</small></div><Switch on={settings.edgeScroll} onChange={v => updateSettings({ edgeScroll: v })} /></div>}
      <div className="vm-row"><div>{_t('Скорость камеры')}<small>{touch ? _t('Чувствительность свайпа') : _t('Тяга и вращение')}</small></div>
        <input className="vm-range" type="range" min="0.5" max="2" step="0.1" value={settings.camSpeed} onChange={e => updateSettings({ camSpeed: +e.target.value })} /></div>
      <div className="vm-row"><div>{_t('Скорость зума')}<small>{touch ? _t('Чувствительность щипка') : _t('Колесо мыши')}</small></div>
        <input className="vm-range" type="range" min="0.5" max="2" step="0.1" value={settings.zoomSpeed} onChange={e => updateSettings({ zoomSpeed: +e.target.value })} /></div>
      <div className="vm-row"><div>{_t('Счётчик FPS')}<small>{_t('Показывать кадры в секунду в углу экрана')}</small></div><Switch on={settings.showFps} onChange={v => updateSettings({ showFps: v })} /></div>
      <div className="mt-3 flex justify-between gap-2" style={{ display: 'flex', marginTop: 12, justifyContent: 'space-between' }}>
        <button className="vm-cbtn dark" onClick={resetSettings}>{_t('По умолчанию')}</button>
        <button className="vm-cbtn" onClick={onClose}>{_t('Готово')}</button>
      </div>
      <div className="vm-wipe">
        <small>{_t('Удалит все сохранения и автосохранение — безвозвратно')}</small>
        <button className="vm-cbtn danger" onClick={onWipe}>{_t('Удалить прогресс')}</button>
      </div>
    </Modal>
  );
}

function CreditsModal({ onClose }: { onClose: () => void }) {
  return (
    <Modal title={_t('Авторы')} onClose={onClose}>
      <div style={{ textAlign: 'center' }}>
        <div style={{ fontFamily: 'Podkova, serif', fontWeight: 800, fontSize: 34, color: '#d8cfbd', textShadow: '0 3px 0 #3b3228' }}>{_t('Велес')}</div>
        <div style={{ color: '#b8aa88', letterSpacing: '.2em', fontSize: 12, textTransform: 'uppercase', marginBottom: 14 }}>{_t('Построй новый мир')}</div>
        <div style={{ lineHeight: 1.8 }}>
          <div style={{ color: '#a89f8a', fontSize: 13 }}>{_t('Автор игры')}</div>
          <div style={{ fontSize: 20, fontWeight: 700 }}>TonySmol32</div>
          <div style={{ color: '#a89f8a', fontSize: 13, marginTop: 8 }}>{_t('Движок')}</div>
          <div>Three.js · React · Vite · Tailwind CSS</div>
          <div style={{ color: '#a89f8a', fontSize: 13, marginTop: 8 }}>{_t('Шрифты')}</div>
          <div>Monomakh · Ponomar · Philosopher · Inter · Podkova</div>
        </div>
        <button className="vm-cbtn" style={{ marginTop: 16 }} onClick={onClose}>{_t('Назад')}</button>
      </div>
    </Modal>
  );
}

function SlotInfo({ m, label, auto, tag }: { m: SaveMeta; label: string; auto?: boolean; tag?: string }) {
  const d = describeMeta(m);
  return (
    <>
      <div className="thumb" style={m.thumb ? { backgroundImage: `url(${m.thumb})` } : undefined}>{!m.thumb && '◈'}</div>
      <div className="info"><b>{label}{auto && <span className="tag">{tag ?? _t('авто')}</span>}</b><div className="t">{d.title}</div><small>{d.stats}</small><small>{d.date}</small></div>
    </>
  );
}

/** Сохранение: пять ячеек; занятую можно перезаписать (с подтверждением) */
function SaveModal({ onClose, onSave }: { onClose: () => void; onSave: (id: string) => SaveResult | Promise<SaveResult> }) {
  const [list, setList] = useState<SaveMeta[]>(() => listSaves());
  const [ask, setAsk] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ t: string; err?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const doSave = async (id: string) => {
    setAsk(null); setBusy(true);
    let r: SaveResult;
    try { r = await onSave(id); } catch { r = { ok: false, error: _t('Не удалось сохранить игру') }; }
    setBusy(false);
    setMsg(r.ok ? { t: _t('✓ Игра сохранена в ячейку {0}', id) } : { t: r.error, err: true });
    setList(listSaves());
  };
  return (
    <Modal title={_t('Сохранить игру')} onClose={onClose} width={640}>
      <div className={`vm-msg ${msg?.err ? 'err' : ''}`}>{msg?.t}</div>
      {slotIds().map(id => {
        const m = list.find(x => x.id === id);
        return (
          <div key={id} className={`vm-sv ${m ? '' : 'empty'}`}>
            {m ? <SlotInfo m={m} label={_t('Ячейка {0}', id)} /> : <><div className="thumb">◈</div><div className="info"><b>{_t('Ячейка')} {id}</b><div className="t">{_t('Пусто')}</div></div></>}
            <div className="acts">
              {ask === id
                ? <><span className="ask">{_t('Перезаписать?')}</span><button className="vm-cbtn sm" onClick={() => void doSave(id)}>{_t('Да')}</button><button className="vm-cbtn sm dark" onClick={() => setAsk(null)}>{_t('Нет')}</button></>
                : <button className="vm-cbtn sm" disabled={busy} onClick={() => (m ? setAsk(id) : void doSave(id))}>{m ? _t('Перезаписать') : _t('Сохранить')}</button>}
            </div>
          </div>
        );
      })}
      <div style={{ color: '#a89f8a', fontSize: 13, margin: '4px 0 12px' }}>{_t('При выходе из игры она также сохраняется автоматически — продолжить можно кнопкой «Продолжить» в главном меню.')}</div>
      <div style={{ textAlign: 'right' }}><button className="vm-cbtn" onClick={onClose}>{_t('Назад')}</button></div>
    </Modal>
  );
}

/** Загрузка: автосохранение и ячейки; у каждого сохранения — «Загрузить» и «Удалить» (оба с подтверждением, где это нужно) */
function LoadModal({ onClose, onLoad, confirmLoad }: { onClose: () => void; onLoad: (id: string) => void; confirmLoad: boolean }) {
  const [list, setList] = useState<SaveMeta[]>(() => listSaves());
  const [ask, setAsk] = useState<{ id: string; k: 'del' | 'load' } | null>(null);
  const del = (id: string) => { deleteSave(id); setAsk(null); setList(listSaves()); };
  return (
    <Modal title={_t('Загрузить игру')} onClose={onClose} width={640}>
      {list.length === 0 && (
        <div className="vm-sv empty"><div className="thumb">◈</div><div className="info"><b>{_t('Сохранений пока нет')}</b><small>{_t('Сохраните игру через меню (Esc → «Сохранить игру»). При выходе игра сохраняется автоматически.')}</small></div></div>
      )}
      {list.map(m => {
        const auto = m.id === AUTO_ID, crash = m.id === CRASH_ID, mine = ask?.id === m.id;
        return (
          <div key={m.id} className={`vm-sv ${auto ? 'auto' : ''}`}>
            <SlotInfo m={m} label={auto ? _t('Автосохранение') : crash ? _t('Аварийное сохранение') : _t('Ячейка {0}', m.id)} auto={auto || crash} tag={crash ? _t('сбой') : undefined} />
            <div className="acts">
              {mine && ask!.k === 'del' ? (
                <><span className="ask">{_t('Удалить сохранение?')}</span><button className="vm-cbtn sm danger" onClick={() => del(m.id)}>{_t('Да')}</button><button className="vm-cbtn sm dark" onClick={() => setAsk(null)}>{_t('Нет')}</button></>
              ) : mine && ask!.k === 'load' ? (
                <><span className="ask">{_t('Текущая партия будет потеряна')}</span><button className="vm-cbtn sm" onClick={() => onLoad(m.id)}>{_t('Загрузить')}</button><button className="vm-cbtn sm dark" onClick={() => setAsk(null)}>{_t('Отмена')}</button></>
              ) : (
                <>
                  <button className="vm-cbtn sm" onClick={() => (confirmLoad ? setAsk({ id: m.id, k: 'load' }) : onLoad(m.id))}>{_t('Загрузить')}</button>
                  <button className="vm-cbtn sm danger" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} title={_t('Удалить сохранение')} aria-label={_t('Удалить сохранение')} onClick={() => setAsk({ id: m.id, k: 'del' })}><Trash2 size={16} />{_t('Удалить')}</button>
                </>
              )}
            </div>
          </div>
        );
      })}
      <div style={{ textAlign: 'right', marginTop: 4 }}><button className="vm-cbtn" onClick={onClose}>{_t('Назад')}</button></div>
    </Modal>
  );
}

function ConfirmModal({ title, text, yes, onYes, onClose }: { title: string; text: string; yes: string; onYes: () => void; onClose: () => void }) {
  return (
    <Modal title={title} onClose={onClose} width={440}>
      <p style={{ margin: '0 0 16px' }}>{text}</p>
      <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
        <button className="vm-cbtn dark" onClick={onClose}>{_t('Отмена')}</button>
        <button className="vm-cbtn" onClick={onYes}>{yes}</button>
      </div>
    </Modal>
  );
}

/* ---------- главное меню ---------- */
export interface MainMenuProps {
  started: boolean; onContinue: () => void; onNew: () => void;
  /** загрузить сохранение по id (в игре — с перезагрузкой страницы) */
  onLoad: (id: string) => void;
  /** сохранить партию в ячейку (есть только в игре) */
  onSave?: (id: string) => SaveResult | Promise<SaveResult>;
  /** вернуться на карту мира (есть только в игре, когда поселение привязано к карте) */
  onMap?: () => void;
  /** игрок выходит — сохранить автосохранение */
  /** автосохранение перед выходом; запись асинхронна — перезагрузку и закрытие делаем после её завершения */
  onQuit?: () => void | Promise<unknown>;
  /** весь прогресс удалён, а партия идёт — начать заново */
  onWipe?: () => void;
  /** запустить песочницу на выбранной карте (есть только в главном меню) */
  onSandbox?: (map: SbMap) => void;
  /** выйти из песочницы в главное меню (есть только в игре) */
  onHome?: () => void;
}
export function MainMenu({ started, onContinue, onNew, onLoad, onSave, onMap, onQuit, onWipe, onSandbox, onHome }: MainMenuProps) {
  // «Продолжить» в главном меню доступно, когда есть что продолжать (автосохранение или ячейка); в игре — это возврат в партию
  const canContinue = started || hasSaves() || hasMapProgress();
  const [active, setActive] = useState(canContinue ? 0 : 1);
  const [toast, setToast] = useState('');
  const note = (t: string) => { setToast(t); window.setTimeout(() => setToast(''), 2600); };
  const [modal, setModal] = useState<null | 'settings' | 'credits' | 'load' | 'save' | 'newconf' | 'exit' | 'bye' | 'wipe' | 'sandbox'>(null);
  const [, force] = useState(0);
  useEffect(() => onSettings(() => force(x => x + 1)), []);
  const root = useRef<HTMLDivElement>(null), par = useRef<HTMLDivElement>(null);
  const stageCv = useRef<HTMLCanvasElement>(null), foreCv = useRef<HTMLCanvasElement>(null);
  useParticles(stageCv, foreCv, settings.menuAnim);

  // параллакс: мышь + мягкое «дыхание» камеры
  useEffect(() => {
    let mx = 0, my = 0, cx = 0, cy = 0, raf = 0;
    const onMove = (e: MouseEvent) => { mx = (e.clientX / window.innerWidth - 0.5) * 2; my = (e.clientY / window.innerHeight - 0.5) * 2; };
    window.addEventListener('mousemove', onMove);
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (!settings.menuAnim) { par.current && (par.current.style.transform = ''); return; }
      const sx = Math.sin(now / 9000) * 0.35, sy = Math.cos(now / 11000) * 0.25;
      cx += ((mx + sx) - cx) * 0.05; cy += ((my + sy) - cy) * 0.05;
      if (par.current) par.current.style.transform = `translate3d(${(-cx * 14).toFixed(2)}px, ${(-cy * 8).toFixed(2)}px, 0) scale(1.03)`;
    };
    raf = requestAnimationFrame(tick);
    return () => { window.removeEventListener('mousemove', onMove); cancelAnimationFrame(raf); };
  }, []);

  const items: { label: string; icon: MenuIcon; run: () => void; disabled?: boolean }[] = [
    { label: _t('Продолжить'), icon: 'continue' as const, run: onContinue, disabled: !canContinue },
    ...(started && onMap ? [{ label: _t('Вернуться на карту'), icon: 'map' as const, run: onMap }] : []),
    ...(started && onHome ? [{ label: _t('В главное меню'), icon: 'home' as const, run: onHome }] : []),
    ...(started && onSave ? [{ label: _t('Сохранить игру'), icon: 'save' as const, run: () => setModal('save') }] : []),
    { label: _t('Новая игра'), icon: 'new' as const, run: () => (started ? setModal('newconf') : onNew()) },
    ...(!started && onSandbox ? [{ label: _t('Песочница'), icon: 'sandbox' as const, run: () => setModal('sandbox') }] : []),
    { label: _t('Загрузить игру'), icon: 'load' as const, run: () => setModal('load') },
    { label: _t('Настройки'), icon: 'settings' as const, run: () => setModal('settings') },
    { label: _t('Авторы'), icon: 'credits' as const, run: () => setModal('credits') },
    { label: _t('Выход'), icon: 'exit' as const, run: () => setModal('exit') },
  ];

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (isDialogOpen()) return; // поверх меню открыто игровое окно подтверждения — клавиши его
      if (e.key === 'Escape' && e.repeat) return; // зажатый Esc не должен «проваливаться» через несколько окон подряд
      if (modal) { if (e.key === 'Escape') setModal(null); return; }
      const step = (dir: 1 | -1) => setActive(a => { for (let k = 1; k <= items.length; k++) { const j = (a + dir * k + items.length * 2) % items.length; if (!items[j].disabled) return j; } return a; });
      if (e.key === 'ArrowDown') { e.preventDefault(); step(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); step(-1); }
      else if (e.key === 'Enter') { e.preventDefault(); if (items[active] && !items[active].disabled) items[active].run(); }
      else if (e.key === 'Escape' && started && !e.repeat) onContinue();
    };
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h);
  });

  /* Язык применяется при загрузке страницы (часть текстов собирается один раз при старте), поэтому смена языка перезагружает страницу.
     В меню это безопасно. Посреди партии сначала пишем автосохранение и загружаем его после перезагрузки — игрок ничего не теряет. */
  const changeLang = (l: Lang) => {
    if (l === settings.lang) return;
    if (!started) {
      updateSettings({ lang: l });
      try { sessionStorage.setItem(SKIP_SPLASH_KEY, '1'); } catch { /* ignore */ }
      window.setTimeout(() => location.reload(), 60);
      return;
    }
    void confirmDialog({
      title: _t('Сменить язык?'), yes: _t('Перезагрузить'),
      text: _t('Игра будет сохранена, а страница перезагружена, чтобы применить язык. Продолжить?'),
    }).then(async ok => {
      if (!ok) return;
      updateSettings({ lang: l });
      try { await onQuit?.(); } catch { /* автосохранение — по возможности */ }
      const id = latestSaveId(), m = id ? readMeta(id) : null;
      if (id && m && Date.now() - m.ts < 20000) onLoad(id);
      else note(_t('Язык изменится после перезапуска игры'));
    });
  };

  const exit = () => { void Promise.resolve(onQuit?.()).catch(() => undefined).then(() => { setModal('bye'); try { window.close(); } catch { /* ignore */ } }); };
  const doWipe = () => { clearAllSaves(); setModal(null); if (started) onWipe?.(); else note(_t('Прогресс удалён')); };

  return (
    <div ref={root} className={`vm-root ${settings.menuAnim ? '' : 'vm-noanim'}`} onContextMenu={e => e.preventDefault()}>
      <SvgDefs />
      <div ref={par} className="vm-par">
        <div className="vm-stage">
          <div className="vm-kb">
            <img className="vm-img" src={bg} alt="" draggable={false} />
            <div className="vm-rays" />
            <div className="vm-fog d" /><div className="vm-fog a" /><div className="vm-fog b" /><div className="vm-fog c" />
            <canvas ref={stageCv} className="vm-fx" width={980} height={551} />
            <div className="vm-rune" style={{ left: '77.2%', top: '66%', width: '7%', aspectRatio: '1', animationDelay: '0s' }} />
            <div className="vm-rune" style={{ left: '93.6%', top: '63.5%', width: '7%', aspectRatio: '1', animationDelay: '-2s' }} />
            {BIRDS.map((b, i) => (
              <div key={i} className="vm-bird" style={{ top: b.top, animationDuration: `${b.dur}s`, animationDelay: `${b.delay}s`, width: `${1.5 * b.s}%` }}>
                <svg viewBox="0 0 24 10"><path d="M0 6 Q6 -1 12 6 Q18 -1 24 6 Q18 2.5 12 8 Q6 2.5 0 6Z" fill="currentColor" /></svg>
              </div>
            ))}
          </div>
        </div>
      </div>
      <canvas ref={foreCv} className="vm-fx" style={{ position: 'absolute', inset: 0 }} />
      <div className="vm-shade" />

      <div className="vm-col">
        <VelesLogo />
        <div className="vm-list">
          {items.map((it, i) => (
            <MenuButton key={it.label} label={it.label} icon={it.icon} index={i} on={active === i} disabled={it.disabled}
              onMouseEnter={() => !it.disabled && setActive(i)} onFocus={() => !it.disabled && setActive(i)}
              onClick={() => { if (it.disabled) return; setActive(i); it.run(); }} />
          ))}
        </div>
        <div className="vm-foot">
          <OrnBand cls="bot" mini />
          <div className="ver">{_t('Велес · предварительная версия')}</div>
        </div>
      </div>

      {modal === 'settings' && <SettingsModal onClose={() => setModal(null)} onWipe={() => setModal('wipe')} onLang={changeLang} />}
      {modal === 'credits' && <CreditsModal onClose={() => setModal(null)} />}
      {modal === 'sandbox' && onSandbox && <SandboxPicker onClose={() => setModal(null)} onPick={m => { setModal(null); onSandbox(m); }} />}
      {modal === 'load' && <LoadModal onClose={() => setModal(null)} onLoad={onLoad} confirmLoad={started} />}
      {modal === 'save' && onSave && <SaveModal onClose={() => setModal(null)} onSave={onSave} />}
      {modal === 'wipe' && <ConfirmModal title={_t('Удалить прогресс')} text={started ? _t('Все сохранения и автосохранение будут удалены безвозвратно, а текущая партия начнётся заново. Удалить прогресс?') : _t('Все сохранения и автосохранение будут удалены безвозвратно. Удалить прогресс?')} yes={_t('Удалить всё')} onYes={doWipe} onClose={() => setModal('settings')} />}
      {toast && <div className="vm-toast">{toast}</div>}
      {modal === 'newconf' && <ConfirmModal title={_t('Новая игра')} text={_t('Текущее поселение будет потеряно, а мир создан заново. Начать сначала?')} yes={_t('Начать заново')} onYes={() => { setModal(null); onNew(); }} onClose={() => setModal(null)} />}
      {modal === 'exit' && <ConfirmModal title={_t('Выход')} text={started ? _t('Покинуть игру? Партия сохранится автоматически — продолжить можно кнопкой «Продолжить» в главном меню.') : _t('Покинуть игру?')} yes={_t('Выйти')} onYes={exit} onClose={() => setModal(null)} />}
      {modal === 'bye' && (
        <div className="vm-modal-bg" style={{ background: 'rgba(0,0,0,.9)' }}>
          <div style={{ textAlign: 'center' }}>
            <div style={{ fontFamily: 'Podkova, serif', fontWeight: 800, fontSize: 'clamp(40px,10vw,90px)', color: '#d8cfbd' }}>{_t('До встречи!')}</div>
            <div style={{ color: '#b8aa88', margin: '8px 0 20px' }}>{_t('Можно закрыть вкладку. Да хранят вас боги.')}</div>
            <button className="vm-cbtn" onClick={() => setModal(null)}>{_t('Вернуться в меню')}</button>
          </div>
        </div>
      )}
    </div>
  );
}
