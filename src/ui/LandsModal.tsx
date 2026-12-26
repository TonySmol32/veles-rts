import type { Game } from '../game/game';
import { BDEFS } from '../game/defs';
import { Bar, ModalShell, ResIcon } from './common';
import { Globe2, Flag, Crosshair } from 'lucide-react';
import { useState } from 'react';
import { MenuButton } from './MenuButton';
import { mapExitLocked, requestReturnToMap } from '../game/nav';
import { _t } from '../i18n';

function zoneInfo(g: Game, zi: number) {
  const w = g.world;
  let trees = 0, wood = 0, stone = 0, iron = 0, stoneN = 0, ironN = 0;
  for (const t of w.trees) if (t.zone === zi && t.amt > 0 && g.cellExplored(t.x, t.z)) { trees++; wood += t.amt; }
  for (const n of w.nodes) if (n.zone === zi && n.amt > 0 && g.cellExplored(n.x, n.z)) { if (n.kind === 'stone') { stone += n.amt; stoneN++; } else { iron += n.amt; ironN++; } }
  const animals: Record<string, number> = {};
  for (const u of g.units) if (!u.dead && u.zone === zi && u.team !== 'player' && g.cellExplored(u.x, u.z)) animals[u.kind] = (animals[u.kind] ?? 0) + 1;
  const blds: Record<string, number> = {};
  for (const b of g.buildings) if (b.zone === zi && !b.dead && b.done && !b.def.wall && !b.def.gate) blds[b.type] = (blds[b.type] ?? 0) + 1;
  const workers = g.units.filter(u => !u.dead && u.team === 'player' && u.job && u.job.zone === zi).length;
  return { trees, wood, stone, iron, stoneN, ironN, animals, blds, workers };
}
const ANIMAL: Record<string, string> = { deer: _t('🦌 олени'), boar: _t('🐗 кабаны'), wolf: _t('🐺 волки'), bear: _t('🐻 медведь'), bandit: _t('🪓 разбойники'), banditarcher: _t('🏹 стрелки'), ataman: _t('👑 атаман'), leshy: _t('🌲 Хозяин Рощи') };
const ANIMAL_ORDER = Object.keys(ANIMAL);

/** «На карту мира» — та же каменная кнопка, что «Вернуться на карту» в главном меню (стили vm-btn из menu.css) */
function ToWorldMap({ g, onClose }: { g: Game; onClose: () => void }) {
  const [on, setOn] = useState(false);
  const locked = mapExitLocked(g); // в Граде у рощи выход на карту мира откроет сюжет
  return (
    <div className="lands-map" style={{ ['--btn-h' as string]: '50px' }}>
      <MenuButton label={_t('На карту мира')} icon="map" on={on && !locked} disabled={locked}
        onMouseEnter={() => setOn(true)} onMouseLeave={() => setOn(false)} onFocus={() => setOn(true)} onBlur={() => setOn(false)}
        onClick={() => { onClose(); requestReturnToMap(g); }} />
      <span className="lands-map-note">{locked ? _t('Выход на карту мира пока закрыт — он откроется по ходу истории.') : _t('Поселение сохранится — на карте можно отправить в другой град обоз, крестьян или дружину.')}</span>
    </div>
  );
}

export function LandsModal({ g, onClose }: { g: Game; onClose: () => void }) {
  const owned = g.zonesOwned();
  const known = g.zones.filter(z => z.explored > 0.05).length;
  const go = (zi: number) => { const p = g.zonePoint(zi); g.centerOn(p.x, p.z); g.input.selectZone(zi); onClose(); };
  return (
    <ModalShell onClose={onClose} width={980} icon={<Globe2 size={22} className="text-amber-200" />}
      title={<>{_t('Земли')} <span className="text-sm text-slate-400 font-sans">{_t('· под вашей властью')} {owned}/{g.expansionLimit()}  {_t('· разведано')} {known}/{g.zones.length}</span></>}
      footer={<div className="text-[11px] text-slate-400">{_t('Сведения о ресурсах и зверях учитывают только то, что вы уже видели. Нажмите «К земле», чтобы перейти на карте и открыть захват.')}</div>}>
      {g.sid && g.started && <ToWorldMap g={g} onClose={onClose} />}
      <div className="grid grid-cols-2 gap-3">
        {g.zones.map(z => {
          const d = z.def, seen = z.explored > 0.05;
          if (!seen) return (
            <div key={d.id} className="chip p-3 opacity-70">
              <div className="font-title text-lg text-slate-300">{_t('Неизведанная земля')}</div>
              <div className="text-xs text-slate-500 mt-1">{_t('Отправьте разведчиков на карту, чтобы узнать, что здесь скрыто.')}</div>
            </div>
          );
          const info = zoneInfo(g, d.id);
          const used = Object.values(info.blds).reduce((a, b) => a + b, 0) - (info.blds.townhall ?? 0);
          const err = z.owner ? null : g.captureCheck(d.id);
          const animals = ANIMAL_ORDER.filter(k => info.animals[k]);
          return (
            <div key={d.id} className={`rounded-xl p-3 border ${z.owner ? 'border-emerald-400/40 bg-emerald-900/10' : 'border-white/10 bg-white/5'}`}>
              <div className="flex items-baseline gap-2">
                <div className="font-title text-lg text-amber-200 leading-none flex-1">{d.name}</div>
                <span className={`text-[11px] px-1.5 py-0.5 rounded ${z.owner ? 'bg-emerald-500/20 text-emerald-300' : 'bg-white/10 text-slate-300'}`}>{z.owner ? _t('Ваша земля') : g.zoneLocked(d.id) ? _t('Закрыто') : _t('Нейтральная')}</span>
              </div>
              <div className="text-[11px] text-slate-300 mt-1 leading-snug">{d.desc}</div>
              <div className="flex flex-wrap gap-1 mt-1.5">{d.features.map(f => <span key={f} className="chip px-1.5 py-0.5 text-[10px]">{f}</span>)}</div>
              <div className="mt-2"><Bar v={z.explored} color="#6ab0e0" h={9} label={_t('Разведано {0}%', Math.round(z.explored * 100))} /></div>
              <div className="grid grid-cols-4 gap-1 mt-2 text-[10px]">
                <div className="chip p-1.5">{_t('Места')}<div className="font-bold text-xs">{used}/{d.slots}</div></div>
                <div className="chip p-1.5">{_t('Плодородие')}<div className="font-bold text-xs">{d.fertility ? `×${d.fertility}` : _t('нет')}</div></div>
                <div className="chip p-1.5">{_t('Магия')}<div className="font-bold text-xs">×{d.magic}</div></div>
                <div className={`chip p-1.5 ${z.hostile ? 'text-red-300' : ''}`}>{_t('Угроза')}<div className="font-bold text-xs">{z.explored > 0.12 ? (z.hostile ? _t('враги: {0}', z.hostile) : d.id === 8 && !g.flags.shrineUnlocked ? _t('печать') : _t('нет')) : '?'}</div></div>
              </div>
              <div className="mt-2 space-y-0.5 text-[11px]">
                {info.trees > 0 && <div className="flex items-center gap-1.5"><ResIcon r="wood" size={13} />  {_t('Деревьев:')} <b>{info.trees}</b> <span className="text-slate-400">(≈{Math.round(info.wood)}  {_t('дерева)')}</span></div>}
                {info.stoneN > 0 && <div className="flex items-center gap-1.5"><ResIcon r="stone" size={13} />  {_t('Каменных россыпей:')} <b>{info.stoneN}</b> <span className="text-slate-400">(≈{Math.round(info.stone)})</span></div>}
                {info.ironN > 0 && <div className="flex items-center gap-1.5"><ResIcon r="iron" size={13} />  {_t('Железных жил:')} <b>{info.ironN}</b> <span className="text-slate-400">(≈{Math.round(info.iron)})</span></div>}
                {d.flowers && <div className="flex items-center gap-1.5"><ResIcon r="honey" size={13} />  {_t('Цветущие луга — подходят для пасеки')}</div>}
                {d.fertility > 0 && <div className="flex items-center gap-1.5"><ResIcon r="food" size={13} />  {_t('Плодородная земля — подходит для ферм')}</div>}
                {d.id === 4 && <div className="flex items-center gap-1.5"><ResIcon r="food" size={13} />  {_t('Берег залива — подходит для рыбацкой пристани')}</div>}
                {d.id === 5 && <div className="flex items-center gap-1.5"><ResIcon r="spirit" size={13} />  {_t('Редкие травы, духовная сила ×')}{d.magic}</div>}
                {animals.length > 0 && <div className="flex flex-wrap gap-x-2">{_t('Обитатели:')} {animals.map(k => <b key={k}>{info.animals[k]} {ANIMAL[k]}</b>)}</div>}
              </div>
              {Object.keys(info.blds).length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1">
                  {Object.entries(info.blds).map(([t, n]) => <span key={t} className="chip px-1.5 py-0.5 text-[10px]">{BDEFS[t].name}{n > 1 ? ` ×${n}` : ''}</span>)}
                  {info.workers > 0 && <span className="chip px-1.5 py-0.5 text-[10px] text-amber-200">{_t('Работников:')} {info.workers}</span>}
                </div>
              )}
              <div className="flex items-center gap-2 mt-2.5">
                <button className="btn !py-1 !px-2.5 !text-xs" onClick={() => go(d.id)}><Crosshair size={13} />  {_t('К земле')}</button>
                {!z.owner && <>
                  <span className="text-[11px] flex items-center gap-1 text-slate-300">{_t('Захват:')} <ResIcon r="silver" size={13} /><b>{d.cost}</b></span>
                  {z.capUnit ? <button className="btn red !py-1 !px-2.5 !text-xs ml-auto" onClick={() => g.cancelCapture(d.id)}>{_t('✕ Отменить захват')}</button> : <button className={`btn gold !py-1 !px-2.5 !text-xs ml-auto ${err ? 'off' : ''}`} title={err ?? ''} onClick={() => { if (g.startCapture(d.id)) onClose(); }}><Flag size={13} />  {_t('Захватить')}</button>}
                </>}
              </div>
              {!z.owner && err && <div className="text-[10px] text-red-300 mt-1">{err}</div>}
            </div>
          );
        })}
      </div>
    </ModalShell>
  );
}
