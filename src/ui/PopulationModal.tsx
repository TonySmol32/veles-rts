import { useState } from 'react';
import type { Game } from '../game/game';
import type { Unit } from '../game/entities';
import { PROFS, type ProfId } from '../game/defs';
import { ModalShell, PROF_EMOJI, UnitPortrait } from './common';
import { taskText } from './Panels';
import { Users } from 'lucide-react';
import { _t, locale } from '../i18n';

type Tab = 'all' | 'free' | 'work' | 'war';
const TABS: [Tab, string][] = [['all', _t('Все')], ['free', _t('Свободные')], ['work', _t('Работники')], ['war', _t('Воины')]];

export function PopulationModal({ g, onClose }: { g: Game; onClose: () => void }) {
  const [tab, setTab] = useState<Tab>('all');
  const [sex, setSex] = useState<'all' | 'm' | 'f'>('all');
  const all = g.units.filter(u => !u.dead && u.team === 'player');
  const rows = all.filter(u => (tab === 'all' || (tab === 'free' && u.kind === 'villager' && u.prof === 'free') || (tab === 'work' && u.kind === 'villager' && u.prof !== 'free') || (tab === 'war' && u.isSoldier)) && (sex === 'all' || (sex === 'f') === u.female))
    .sort((a, b) => (a.isSoldier === b.isSoldier ? 0 : a.isSoldier ? 1 : -1) || a.title.localeCompare(b.title, locale) || a.name.localeCompare(b.name, locale));
  const fem = all.filter(u => u.female).length;
  const byProf: Record<string, number> = {};
  for (const u of all) { const k = u.isSoldier ? 'warrior' : u.prof; byProf[k] = (byProf[k] ?? 0) + 1; }
  const pick = (u: Unit) => { g.input.selectUnits([u]); g.centerOn(u.x, u.z); onClose(); };
  return (
    <ModalShell onClose={onClose} width={900} icon={<Users size={22} className="text-amber-200" />} title={<>{_t('Население')} <span className="text-sm text-slate-400 font-sans">· {g.pop}  {_t('из')} {g.housing}  {_t('мест')}</span></>}
      footer={<div className="text-[11px] text-slate-400">{_t('Клик по жителю — выбрать его и перейти к нему на карте. ♂ мужчин:')} {all.length - fem}  {_t('· ♀ женщин:')} {fem}  {_t('· свободных:')} {g.free}  {_t('· работают:')} {g.working}  {_t('· воинов:')} {g.military}</div>}>
      <div className="flex flex-wrap gap-1.5 mb-3">
        {(Object.keys(PROFS) as ProfId[]).filter(p => byProf[p]).map(p => <span key={p} className="chip px-2 py-1 text-xs">{PROF_EMOJI[p]} {PROFS[p].name} <b className="text-amber-300">{byProf[p]}</b></span>)}
      </div>
      <div className="flex items-center gap-1.5 mb-2 flex-wrap">
        {TABS.map(([id, name]) => <button key={id} className={`btn !py-1 !px-3 !text-xs ${tab === id ? 'gold' : ''}`} onClick={() => setTab(id)}>{name}</button>)}
        <span className="mx-1 text-slate-600">|</span>
        {([['all', _t('Любой пол')], ['m', _t('♂ Мужчины')], ['f', _t('♀ Женщины')]] as const).map(([id, name]) => <button key={id} className={`btn !py-1 !px-3 !text-xs ${sex === id ? 'gold' : ''}`} onClick={() => setSex(id)}>{name}</button>)}
      </div>
      <div className="rounded-lg border border-white/10 overflow-hidden">
        <div className="grid grid-cols-[40px_1.3fr_1.1fr_1.5fr_1.2fr_80px] gap-2 px-2 py-1.5 bg-white/5 text-[10px] uppercase tracking-wide text-slate-400">
          <div /><div>{_t('Имя')}</div><div>{_t('Профессия')}</div><div>{_t('Занятие')}</div><div>{_t('Место работы · земля')}</div><div>{_t('Здоровье')}</div>
        </div>
        <div className="divide-y divide-white/5">
          {rows.map(u => {
            const hp = u.hp / u.maxHp;
            return (
              <button key={u.id} onClick={() => pick(u)} className="w-full grid grid-cols-[40px_1.3fr_1.1fr_1.5fr_1.2fr_80px] gap-2 px-2 py-1 items-center text-left text-xs hover:bg-amber-300/10">
                <UnitPortrait u={u} size={30} />
                <div className="truncate"><b className="text-amber-100">{u.name}</b> <span className={u.female ? 'text-pink-300' : 'text-sky-300'}>{u.female ? '♀' : '♂'}</span></div>
                <div className="truncate">{u.kind === 'villager' ? PROF_EMOJI[u.prof] : '⚔️'} {u.title}</div>
                <div className="truncate text-emerald-300">{taskText(u)}</div>
                <div className="truncate text-slate-300">{u.job ? u.job.def.name : '—'} <span className="text-slate-500">· {g.zones[u.zone]?.def.name ?? ''}</span></div>
                <div className="h-2 rounded-full bg-black/60 overflow-hidden"><div className="h-full" style={{ width: `${Math.max(0, hp) * 100}%`, background: hp > 0.5 ? '#5ee05e' : hp > 0.25 ? '#e0c04e' : '#e05e4e' }} /></div>
              </button>
            );
          })}
          {!rows.length && <div className="p-4 text-center text-xs text-slate-500">{_t('Никого нет.')}</div>}
        </div>
      </div>
    </ModalShell>
  );
}
