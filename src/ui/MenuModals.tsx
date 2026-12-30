import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronRight, Trash2, X } from 'lucide-react';
import { settings, updateSettings, resetSettings, onSettings, isTouchDevice, type Quality, type FontMode } from '../game/settings';
import { fullscreenSupported, setFullscreen, useFullscreen } from '../game/fullscreen';
import { sfx } from '../game/sfx';
import { listSaves, describeMeta, deleteSave, AUTO_ID, CRASH_ID, slotIds, type SaveMeta } from '../game/saveStore';
import type { SaveResult } from '../game/save';
import { SB_MAPS, type SbMap } from '../game/sandboxInfo';
import { _t, type Lang } from '../i18n';
import './mainmenu.css';

/* Окна главного меню (и паузы в игре): тёмная панель с золотой кромкой и угловыми скобами, заголовок с ромбом,
   вкладки в настройках. Шрифты — игровые: заголовки и кнопки --ff-head, описания --ff-text. */

export function Modal({ title, onClose, children, width = 580, foot }: { title: string; onClose: () => void; children: ReactNode; width?: number; foot?: ReactNode }) {
  return (
    <div className="mm-modal-bg" onClick={onClose} role="dialog" aria-modal="true" aria-label={title}>
      <div className="mm-modal" style={{ ['--w' as string]: `${width}px` }} onClick={e => e.stopPropagation()}>
        <div className="mm-head">
          <div className="t"><i aria-hidden /><h2>{title}</h2></div>
          <button type="button" className="mm-x" onClick={onClose} aria-label={_t('Закрыть')}><X /></button>
        </div>
        <div className="mm-body">{children}</div>
        {foot && <div className="mm-foot-bar">{foot}</div>}
      </div>
    </div>
  );
}

function Seg<T extends string>({ value, opts, onChange }: { value: T; opts: [T, string][]; onChange: (v: T) => void }) {
  return <div className="mm-seg">{opts.map(([v, l]) => <button type="button" key={v} className={v === value ? 'on' : ''} onClick={() => onChange(v)}>{l}</button>)}</div>;
}
function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label?: string }) {
  return <button type="button" className={`mm-switch ${on ? 'on' : ''}`} role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} />;
}
function Row({ label, hint, children, stack, dim }: { label: string; hint?: string; children: ReactNode; stack?: boolean; dim?: boolean }) {
  return <div className={`mm-row ${stack ? 'stack' : ''} ${dim ? 'dim' : ''}`}><div className="lb">{label}{hint && <small>{hint}</small>}</div>{children}</div>;
}
function Slider({ label, value, min, max, step, disabled, fmt, onChange, onCommit }: {
  label: string; value: number; min: number; max: number; step: number; disabled?: boolean; fmt: (v: number) => string; onChange: (v: number) => void; onCommit?: () => void;
}) {
  return (
    <div className="mm-slider">
      <input className="mm-range" type="range" min={min} max={max} step={step} value={value} disabled={disabled} aria-label={label}
        onChange={e => onChange(+e.target.value)} onPointerUp={onCommit} onKeyUp={onCommit} />
      <output>{fmt(value)}</output>
    </div>
  );
}

type SfxKey = 'sfxVolume' | 'sfxUiVolume' | 'sfxVoiceVolume' | 'sfxWorldVolume' | 'sfxAmbientVolume';
/** ползунок громкости звуковой категории: при отпускании играет образец этой категории */
function SfxSlider({ label, hint, k, cat }: { label: string; hint: string; k: SfxKey; cat: 'master' | 'ui' | 'voice' | 'world' | 'ambient' }) {
  const off = !settings.sfx;
  return (
    <Row label={label} hint={hint} dim={off}>
      <Slider label={label} value={settings[k]} min={0} max={1} step={0.05} disabled={off} fmt={v => `${Math.round(v * 100)}%`}
        onChange={v => updateSettings({ [k]: v })} onCommit={() => sfx.preview(cat)} />
    </Row>
  );
}

/** описание выбранного режима шрифта (функции — чтобы строки переводились уже после загрузки языка) */
const FONT_HINT: Record<FontMode, () => string> = {
  standard: () => _t('Заголовки — древнерусские, а мелкий текст и описания — обычным, хорошо читаемым шрифтом'),
  old: () => _t('Весь текст — древнерусским шрифтом'),
  classic: () => _t('Обычный шрифт без древнерусских начертаний — для тех, кому сложно читать древнерусский'),
};

export function SettingsModal({ onClose, onWipe, onLang }: { onClose: () => void; onWipe: () => void; onLang: (l: Lang) => void }) {
  const [, force] = useState(0);
  const [tab, setTab] = useState<'gen' | 'snd' | 'gfx'>('gen');
  useEffect(() => onSettings(() => force(x => x + 1)), []);
  const touch = isTouchDevice(), fs = useFullscreen();
  const x = (v: number) => `${v.toFixed(1)}×`;
  return (
    <Modal title={_t('Настройки')} onClose={onClose} width={640} foot={<>
      <div className="grp">
        <button type="button" className="mm-btn ghost" onClick={resetSettings}>{_t('По умолчанию')}</button>
        <button type="button" className="mm-btn danger" title={_t('Удалит все сохранения и автосохранение — безвозвратно')} onClick={onWipe}>{_t('Удалить прогресс')}</button>
      </div>
      <button type="button" className="mm-btn" onClick={onClose}>{_t('Готово')}</button>
    </>}>
      <div className="mm-tabs" role="tablist">
        {([['gen', _t('Общие')], ['snd', _t('Звук')], ['gfx', _t('Графика')]] as const).map(([id, l]) =>
          <button type="button" key={id} role="tab" aria-selected={tab === id} className={`mm-tab ${tab === id ? 'on' : ''}`} onClick={() => setTab(id)}>{l}</button>)}
      </div>

      {tab === 'gen' && <>
        <Row label="Язык / Language" hint={_t('Применяется после перезагрузки страницы')} stack>
          <Seg<Lang> value={settings.lang} opts={[['ru', 'Русский'], ['en', 'English'], ['orv', 'Древнерусскій']]} onChange={onLang} />
        </Row>
        {/* Шрифт: три режима, применяются сразу, без перезагрузки (подробно — src/fonts.ts) */}
        <Row label={_t('Шрифт')} hint={FONT_HINT[settings.fontMode]()} stack>
          <Seg<FontMode> value={settings.fontMode} opts={[['standard', _t('Стандартный')], ['old', _t('Старинный')], ['classic', _t('Классический')]]} onChange={m => updateSettings({ fontMode: m })} />
        </Row>
        {fullscreenSupported() && <Row label={_t('На весь экран')} hint={_t('Игра занимает весь монитор (Esc — выйти)')}><Switch on={fs} onChange={v => setFullscreen(v)} /></Row>}
        {!touch && <Row label={_t('Прокрутка у края экрана')} hint={_t('Камера движется, когда курсор у границы окна')}><Switch on={settings.edgeScroll} onChange={v => updateSettings({ edgeScroll: v })} /></Row>}
        <Row label={_t('Скорость камеры')} hint={touch ? _t('Чувствительность свайпа') : _t('Тяга и вращение')}>
          <Slider label={_t('Скорость камеры')} value={settings.camSpeed} min={0.5} max={2} step={0.1} fmt={x} onChange={v => updateSettings({ camSpeed: v })} />
        </Row>
        <Row label={_t('Скорость зума')} hint={touch ? _t('Чувствительность щипка') : _t('Колесо мыши')}>
          <Slider label={_t('Скорость зума')} value={settings.zoomSpeed} min={0.5} max={2} step={0.1} fmt={x} onChange={v => updateSettings({ zoomSpeed: v })} />
        </Row>
        <Row label={_t('Счётчик FPS')} hint={_t('Показывать кадры в секунду в углу экрана')}><Switch on={settings.showFps} onChange={v => updateSettings({ showFps: v })} /></Row>
      </>}

      {tab === 'snd' && <>
        <Row label={_t('Музыка')} hint={_t('Фоновая музыка в меню и в игре')}><Switch on={settings.music} onChange={v => updateSettings({ music: v })} /></Row>
        <Row label={_t('Громкость музыки')} hint={_t('Ползунок вправо — громче')} dim={!settings.music}>
          <Slider label={_t('Громкость музыки')} value={settings.musicVolume} min={0} max={1} step={0.05} disabled={!settings.music} fmt={v => `${Math.round(v * 100)}%`} onChange={v => updateSettings({ musicVolume: v })} />
        </Row>
        <Row label={_t('Звуковые эффекты')} hint={_t('Стройка, здания, бой, кличи воинов, петух и волки')}><Switch on={settings.sfx} onChange={v => updateSettings({ sfx: v })} /></Row>
        <SfxSlider label={_t('Громкость эффектов')} hint={_t('Общий уровень всех звуков')} k="sfxVolume" cat="master" />
        <SfxSlider label={_t('Интерфейс и уведомления')} hint={_t('Мягкий «тук» по кнопкам')} k="sfxUiVolume" cat="ui" />
        <SfxSlider label={_t('Кличи воинов')} hint={_t('Боевой клич воинов, когда они бросаются в бой')} k="sfxVoiceVolume" cat="voice" />
        <SfxSlider label={_t('Стройка, работа и бой')} hint={_t('Удары молотков рабочих, взмахи мечей и копий, лязг клинков, выстрелы, звуки выбранных зданий')} k="sfxWorldVolume" cat="world" />
        <SfxSlider label={_t('Природа вокруг')} hint={_t('Петух на рассвете, вой волка ночью, пчёлы на пасеке')} k="sfxAmbientVolume" cat="ambient" />
        <Row label={_t('Поменять левый и правый каналы')} dim={!settings.sfx}
          hint={_t('Источник справа на экране должен звучать справа, слева — слева. Если у вас выходит наоборот (каналы устройства или наушники перепутаны) — включите')}>
          <Switch on={settings.sfxSwapLR} onChange={v => updateSettings({ sfxSwapLR: v })} />
        </Row>
      </>}

      {tab === 'gfx' && <>
        <Row label={_t('Качество графики')} hint={_t('Разрешение отрисовки и размер теней')} stack>
          <Seg<Quality> value={settings.quality} opts={[['low', _t('Низкое')], ['medium', _t('Среднее')], ['high', _t('Высокое')]]} onChange={q => updateSettings({ quality: q })} />
        </Row>
        <Row label={_t('Тени')} hint={_t('Отключите, если игра тормозит')}><Switch on={settings.shadows} onChange={v => updateSettings({ shadows: v })} /></Row>
        <Row label={_t('Анимация меню')} hint={_t('Туман, листья, дым, птицы')}><Switch on={settings.menuAnim} onChange={v => updateSettings({ menuAnim: v })} /></Row>
      </>}
    </Modal>
  );
}

export function CreditsModal({ onClose }: { onClose: () => void }) {
  return (
    <Modal title={_t('Авторы')} onClose={onClose} width={500} foot={<><span /><button type="button" className="mm-btn" onClick={onClose}>{_t('Назад')}</button></>}>
      <div className="mm-credits">
        <div className="nm">{_t('Земли Велеса')}</div>
        <div className="tg">{_t('Построй новый мир')}</div>
        <div className="k">{_t('Автор игры')}</div>
        <div className="v big">TonySmol32</div>
        <div className="k">{_t('Движок')}</div>
        <div className="v">Three.js · React · Vite · Tailwind CSS</div>
        <div className="k">{_t('Шрифты')}</div>
        <div className="v">Monomakh · Ponomar · Philosopher · Inter · Podkova</div>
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
export function SaveModal({ onClose, onSave }: { onClose: () => void; onSave: (id: string) => SaveResult | Promise<SaveResult> }) {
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
    <Modal title={_t('Сохранить игру')} onClose={onClose} width={680} foot={<><span className="mm-note" style={{ maxWidth: 440 }}>{_t('При выходе из игры она также сохраняется автоматически — продолжить можно кнопкой «Продолжить» в главном меню.')}</span><button type="button" className="mm-btn" onClick={onClose}>{_t('Назад')}</button></>}>
      <div className={`mm-msg ${msg?.err ? 'err' : ''}`}>{msg?.t}</div>
      {slotIds().map(id => {
        const m = list.find(x => x.id === id);
        return (
          <div key={id} className={`mm-sv ${m ? '' : 'empty'}`}>
            {m ? <SlotInfo m={m} label={_t('Ячейка {0}', id)} /> : <><div className="thumb">◈</div><div className="info"><b>{_t('Ячейка')} {id}</b><div className="t">{_t('Пусто')}</div></div></>}
            <div className="acts">
              {ask === id
                ? <><span className="ask">{_t('Перезаписать?')}</span><button type="button" className="mm-btn sm" onClick={() => void doSave(id)}>{_t('Да')}</button><button type="button" className="mm-btn sm ghost" onClick={() => setAsk(null)}>{_t('Нет')}</button></>
                : <button type="button" className="mm-btn sm" disabled={busy} onClick={() => (m ? setAsk(id) : void doSave(id))}>{m ? _t('Перезаписать') : _t('Сохранить')}</button>}
            </div>
          </div>
        );
      })}
    </Modal>
  );
}

/** Задержка перед стартом загрузки: за это время в строке сохранения заполняется красная полоса (как на экране загрузки игры) */
const LOAD_BAR_MS = 480;

/** Загрузка: автосохранение и ячейки; у каждого сохранения — «Загрузить» и «Удалить» (оба с подтверждением, где это нужно) */
export function LoadModal({ onClose, onLoad, confirmLoad }: { onClose: () => void; onLoad: (id: string) => void; confirmLoad: boolean }) {
  const [list, setList] = useState<SaveMeta[]>(() => listSaves());
  const [ask, setAsk] = useState<{ id: string; k: 'del' | 'load' } | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const del = (id: string) => { deleteSave(id); setAsk(null); setList(listSaves()); };
  const start = (id: string) => {
    if (loading) return;
    setAsk(null); setLoading(id);
    timer.current = window.setTimeout(() => onLoad(id), LOAD_BAR_MS);
  };
  return (
    <Modal title={_t('Загрузить игру')} onClose={() => { if (!loading) onClose(); }} width={680} foot={<><span /><button type="button" className="mm-btn" disabled={!!loading} onClick={onClose}>{_t('Назад')}</button></>}>
      {list.length === 0 && (
        <div className="mm-sv empty"><div className="thumb">◈</div><div className="info"><b>{_t('Сохранений пока нет')}</b><small>{_t('Сохраните игру через меню (Esc → «Сохранить игру»). При выходе игра сохраняется автоматически.')}</small></div></div>
      )}
      {list.map(m => {
        const auto = m.id === AUTO_ID, crash = m.id === CRASH_ID, mine = ask?.id === m.id, busy = loading === m.id;
        return (
          <div key={m.id} className={`mm-sv ${auto ? 'auto' : ''} ${busy ? 'busy' : ''}`}>
            <SlotInfo m={m} label={auto ? _t('Автосохранение') : crash ? _t('Аварийное сохранение') : _t('Ячейка {0}', m.id)} auto={auto || crash} tag={crash ? _t('сбой') : undefined} />
            <div className="acts">
              {mine && ask!.k === 'del' ? (
                <><span className="ask">{_t('Удалить сохранение?')}</span><button type="button" className="mm-btn sm danger" onClick={() => del(m.id)}>{_t('Да')}</button><button type="button" className="mm-btn sm ghost" onClick={() => setAsk(null)}>{_t('Нет')}</button></>
              ) : mine && ask!.k === 'load' ? (
                <><span className="ask">{_t('Текущая партия будет потеряна')}</span><button type="button" className="mm-btn sm" onClick={() => start(m.id)}>{_t('Загрузить')}</button><button type="button" className="mm-btn sm ghost" onClick={() => setAsk(null)}>{_t('Отмена')}</button></>
              ) : (
                <>
                  <button type="button" className="mm-btn sm" disabled={!!loading} onClick={() => (confirmLoad ? setAsk({ id: m.id, k: 'load' }) : start(m.id))}>{_t('Загрузить')}</button>
                  <button type="button" className="mm-btn sm danger" disabled={!!loading} title={_t('Удалить сохранение')} aria-label={_t('Удалить сохранение')} onClick={() => setAsk({ id: m.id, k: 'del' })}><Trash2 />{_t('Удалить')}</button>
                </>
              )}
            </div>
            {busy && <><span className="busy-cap">{_t('Загрузка…')}</span><div className="mm-bar fill" style={{ ['--t' as string]: `${LOAD_BAR_MS}ms` }}><span /></div></>}
          </div>
        );
      })}
    </Modal>
  );
}

export function ConfirmModal({ title, text, yes, onYes, onClose }: { title: string; text: string; yes: string; onYes: () => void; onClose: () => void }) {
  return (
    <Modal title={title} onClose={onClose} width={460} foot={<><span /><div className="grp"><button type="button" className="mm-btn ghost" onClick={onClose}>{_t('Отмена')}</button><button type="button" className="mm-btn" onClick={onYes}>{yes}</button></div></>}>
      <p className="mm-lead" style={{ margin: 0 }}>{text}</p>
    </Modal>
  );
}

/* Окно «Песочница»: выбор одной из двух карт. Игра без сюжета — все постройки открыты, все районы можно захватывать, на карте есть задачи. */
const imgUrl = (p: string) => { try { return new URL(p, document.baseURI).href; } catch { return p; } };

export function SandboxModal({ onClose, onPick }: { onClose: () => void; onPick: (m: SbMap) => void }) {
  return (
    <Modal title={_t('Песочница')} onClose={onClose} width={1180}>
      <p className="mm-lead">{_t('Игра без сюжета: все постройки открыты, любой район можно захватить, а рынок ставится где угодно. Выберите карту и выполняйте задачи — выполнены все, и уровень пройден.')}</p>
      <div className="mm-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))' }}>
        {SB_MAPS.map(m => (
          <button type="button" key={m.id} className="mm-card" onClick={() => onPick(m.id)}>
            <span className="img" style={{ backgroundImage: `url(${imgUrl(m.img)})` }} />
            <span className="bd">
              <span className="ti">{m.title}</span>
              <span className="su">{m.sub}</span>
              <span className="de">{m.desc}</span>
              <span className="tk">{m.tasks.map(t => <span key={t}><i />{t}</span>)}</span>
              <span className="go">{_t('Начать на этой карте')}<ChevronRight /></span>
            </span>
          </button>
        ))}
      </div>
    </Modal>
  );
}
