import { useState } from 'react';
import { Wheat, TreePine, Mountain, Pickaxe, Coins, Hexagon, PawPrint, Sparkles, Hammer, ChevronDown, Users, Swords, Handshake, Globe2 } from 'lucide-react';
import { RES_LIST, type Res } from '../../game/defs';
import type { WorldStats } from '../../game/worldStats';
import type { Sid } from '../../game/mapState';
import { _t, plural, locale } from '../../i18n';

/* «Казна Велеса» — общая статистика по всем основанным градам. Свёрнутая лента всегда на виду, по клику раскрывается
   таблица «ресурс × город». Внизу — задел под следующие системы: обмен между регионами и политику. */
function Icon({ r, size = 16 }: { r: Res; size?: number }) {
  const color = RES_LIST.find(x => x.id === r)!.color;
  const P = { size, color, strokeWidth: 2.2 };
  switch (r) {
    case 'food': return <Wheat {...P} />;
    case 'wood': return <TreePine {...P} />;
    case 'stone': return <Mountain {...P} />;
    case 'iron': return <Pickaxe {...P} />;
    case 'silver': return <Coins {...P} />;
    case 'honey': return <Hexagon {...P} fill={color} fillOpacity={0.3} />;
    case 'fur': return <PawPrint {...P} />;
    case 'spirit': return <Sparkles {...P} />;
    case 'tools': return <Hammer {...P} />;
  }
}

const fmt = (n: number) => { const v = Math.floor(n); return v >= 100000 ? `${Math.round(v / 1000)}k` : v >= 10000 ? `${(v / 1000).toFixed(1).replace('.0', '')}k` : v.toLocaleString(locale); };
const fmtRate = (n: number) => { const v = Math.round(n * 10) / 10; return `${v > 0 ? '+' : ''}${v.toLocaleString(locale)}`; };

export function Treasury({ stats, names, hide }: { stats: WorldStats; names: Record<Sid, string | null>; hide?: boolean }) {
  const [open, setOpen] = useState(false);
  const { cities, total } = stats;
  const nameOf = (sid: Sid) => names[sid] ?? (sid === 's1' ? _t('Первый Град') : sid === 's3' ? _t('Скальный Град') : _t('Град у рощи'));
  const none = cities.length === 0;
  return (
    <div data-ui className={`wm-ui wm-tre ${open ? 'open' : ''} ${hide ? 'hide' : ''}`}>
      <button className="wm-tre-head" onClick={() => setOpen(o => !o)} aria-expanded={open} title={_t('Общие запасы всех градов Велеса')}>
        <span className="wm-tre-title"><Globe2 size={16} /><span><b>{_t('Казна Велеса')}</b><i>{none ? _t('градов пока нет') : _t('{0} {1} · {2} жит.', cities.length, plural(cities.length, [_t('град'), _t('града'), _t('градов')], ['city', 'cities']), fmt(total.pop))}</i></span></span>
        <span className="wm-tre-strip">
          {RES_LIST.map(r => (
            <span key={r.id} className="wm-tre-res" title={`${r.name}: ${Math.floor(total.res[r.id])}${total.hasRate ? _t(' · {0} в минуту', fmtRate(total.rate[r.id])) : ''}`}>
              <Icon r={r.id} size={15} /><b>{fmt(total.res[r.id])}</b>
            </span>
          ))}
        </span>
        <ChevronDown className="wm-tre-chev" size={18} />
      </button>

      {open && (
        <div className="wm-tre-body">
          {none ? <p className="wm-tre-empty">{_t('Здесь будут общие запасы всех ваших градов. Основайте поселение — и казна начнёт наполняться.')}</p> : (
            <>
              <div className="wm-tre-scroll">
                <table className="wm-tre-table">
                  <thead>
                    <tr><th />{cities.map(c => <th key={c.sid}>{nameOf(c.sid)}</th>)}<th className="tot">{_t('Всего')}</th>{total.hasRate && <th className="rt">{_t('в мин.')}</th>}</tr>
                  </thead>
                  <tbody>
                    {RES_LIST.map(r => (
                      <tr key={r.id}>
                        <td className="nm"><Icon r={r.id} size={15} />{r.name}</td>
                        {cities.map(c => <td key={c.sid}>{fmt(c.res[r.id])}</td>)}
                        <td className="tot">{fmt(total.res[r.id])}</td>
                        {total.hasRate && <td className={`rt ${total.rate[r.id] > 0.05 ? 'up' : total.rate[r.id] < -0.05 ? 'dn' : ''}`}>{fmtRate(total.rate[r.id])}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="wm-tre-sum">
                <span title={_t('Жителей во всех градах')}><Users size={15} />{_t('Жителей')} <b>{fmt(total.pop)}</b></span>
                <span title={_t('Построек во всех градах')}>{_t('Построек')} <b>{fmt(total.buildings)}</b></span>
                <span title={_t('Захваченных земель-районов')}>{_t('Земель')} <b>{fmt(total.zones)}</b></span>
                {cities.some(c => c.army !== null) && <span title={_t('Дружина: воины всех градов')}><Swords size={15} />{_t('Дружина')} <b>{fmt(total.army)}</b></span>}
              </div>
              <div className="wm-tre-note">{_t('Цифры обновляются при каждом сохранении города — при возвращении на карту они свежие.')}</div>
            </>
          )}
          <div className="wm-tre-soon">
            <span title={_t('Кнопка «Передача» внизу слева: выберите на карте, откуда и куда отправить припасы и воинов')}><Handshake size={14} />{_t('Обмен между градами')}<em>{_t('кнопка «Передача»')}</em></span>
            <span><Globe2 size={14} />{_t('Политика и союзы')}<em>{_t('скоро')}</em></span>
          </div>
        </div>
      )}
    </div>
  );
}
