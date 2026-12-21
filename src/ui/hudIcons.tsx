import type { SVGProps } from 'react';
import type { Res } from '../game/defs';

/* Иконки HUD в стиле референса: ресурсы — «рисованные» значки с объёмом и бликами, интерфейс — залитые силуэты кремово-золотого цвета.
   Градиенты объявлены прямо в каждом значке (одинаковые id у одинаковых значков безопасны: описание идентично). */

type P = Omit<SVGProps<SVGSVGElement>, 'ref'> & { size?: number };
const base = (size: number, p: P): SVGProps<SVGSVGElement> => {
  const { size: _s, ...rest } = p;
  return { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true, focusable: false, ...rest } as SVGProps<SVGSVGElement>;
};
const Grad = ({ id, stops, v = true }: { id: string; stops: [number, string][]; v?: boolean }) => (
  <linearGradient id={id} x1="0" y1="0" x2={v ? 0 : 1} y2={v ? 1 : 0}>{stops.map(([o, c]) => <stop key={o} offset={o} stopColor={c} />)}</linearGradient>
);

/* ================= Ресурсы ================= */
function Food({ size = 18, ...p }: P) { // колос
  const g = (cx: number, cy: number, r: number) => <ellipse key={`${cx}${cy}`} cx={cx} cy={cy} rx="1.85" ry="3.1" transform={`rotate(${r} ${cx} ${cy})`} fill="url(#hi-food)" stroke="#8a5412" strokeWidth=".55" />;
  return (
    <svg {...base(size, p)}>
      <defs><Grad id="hi-food" stops={[[0, '#fff3a8'], [.45, '#f2b53c'], [1, '#c07a1c']]} /></defs>
      <path d="M12 22V8.5" stroke="#a8721f" strokeWidth="1.5" strokeLinecap="round" />
      {g(8.8, 14.6, -32)}{g(15.2, 14.6, 32)}{g(8.9, 10.2, -32)}{g(15.1, 10.2, 32)}{g(9.9, 6, -26)}{g(14.1, 6, 26)}
      <ellipse cx="12" cy="4.2" rx="1.85" ry="3.2" fill="url(#hi-food)" stroke="#8a5412" strokeWidth=".55" />
    </svg>
  );
}
function Wood({ size = 18, ...p }: P) { // брёвна
  const log = (x: number, y: number) => (
    <g key={`${x}${y}`}>
      <rect x={x} y={y} width="15.5" height="6.6" rx="3.3" fill="url(#hi-wood)" stroke="#4a2a12" strokeWidth=".7" />
      <path d={`M${x + 5} ${y + 1.2}H${x + 14}`} stroke="#fff" strokeOpacity=".16" strokeWidth=".8" strokeLinecap="round" />
      <circle cx={x + 3.3} cy={y + 3.3} r="3.1" fill="#f0cf94" stroke="#6a3f1c" strokeWidth=".7" />
      <circle cx={x + 3.3} cy={y + 3.3} r="1.7" stroke="#b07a3e" strokeWidth=".6" />
      <circle cx={x + 3.3} cy={y + 3.3} r=".6" fill="#b07a3e" />
    </g>
  );
  return (
    <svg {...base(size, p)}>
      <defs><Grad id="hi-wood" stops={[[0, '#c98d52'], [.5, '#9a6330'], [1, '#6d4220']]} /></defs>
      {log(1.6, 14.4)}{log(6.4, 8.2)}{log(2.4, 2)}
    </svg>
  );
}
function Stone({ size = 18, ...p }: P) { // валун
  return (
    <svg {...base(size, p)}>
      <path d="M2.8 19.4 4.6 11 9 5.6 14.8 4.6 20 8.6 21.4 15.4 19.4 19.8Z" fill="#8b939d" stroke="#3d444c" strokeWidth=".8" strokeLinejoin="round" />
      <path d="M4.6 11 9 5.6 14.8 4.6 12.2 11Z" fill="#dfe4ea" />
      <path d="M12.2 11 14.8 4.6 20 8.6 21.4 15.4 16.4 14Z" fill="#a3abb5" />
      <path d="M2.8 19.4 4.6 11 12.2 11 16.4 14 21.4 15.4 19.4 19.8Z" fill="#767e88" />
      <path d="M9 5.6 12.2 11 16.4 14" stroke="#4d555e" strokeWidth=".6" strokeOpacity=".6" />
    </svg>
  );
}
function Iron({ size = 18, ...p }: P) { // кирка
  return (
    <svg {...base(size, p)}>
      <defs><Grad id="hi-steel" v={false} stops={[[0, '#eef2f6'], [.5, '#a6b0bc'], [1, '#6b7684']]} /></defs>
      <path d="M5.4 21 15.8 8.2" stroke="#6d4220" strokeWidth="2.6" strokeLinecap="round" />
      <path d="M5.4 21 15.8 8.2" stroke="#b07a3e" strokeWidth="1.1" strokeLinecap="round" />
      <path d="M3.2 9.4C6.4 3.8 14.6 2.4 21 7.6L19.2 9.6C15 6.8 10.6 7.2 7.4 10.8Z" fill="url(#hi-steel)" stroke="#3d4650" strokeWidth=".8" strokeLinejoin="round" />
      <path d="M5.6 8.6C9 5.4 14 5 18 7" stroke="#fff" strokeOpacity=".55" strokeWidth=".8" strokeLinecap="round" />
    </svg>
  );
}
function Silver({ size = 18, ...p }: P) { // монета
  return (
    <svg {...base(size, p)}>
      <defs><Grad id="hi-coin" stops={[[0, '#ffffff'], [.5, '#c3cddb'], [1, '#8795a8']]} /></defs>
      <path d="M8.6 2.8h6.8l4.8 4.8v6.8l-4.8 4.8H8.6l-4.8-4.8V7.6Z" fill="url(#hi-coin)" stroke="#59677a" strokeWidth=".9" strokeLinejoin="round" transform="translate(0 1)" />
      <circle cx="12" cy="11" r="6.2" fill="none" stroke="#fff" strokeOpacity=".75" strokeWidth="1" />
      <path d="M12 6.9l3.1 4.1-3.1 4.1-3.1-4.1Z" fill="#7e8da1" stroke="#4b586a" strokeWidth=".5" />
    </svg>
  );
}
function Honey({ size = 18, ...p }: P) { // сота с каплей
  return (
    <svg {...base(size, p)}>
      <defs><Grad id="hi-honey" stops={[[0, '#ffe98a'], [.5, '#f4b02a'], [1, '#b86e0e']]} /></defs>
      <path d="M12 2.4 19.4 6.7v8.4L12 19.4 4.6 15.1V6.7Z" fill="url(#hi-honey)" stroke="#7a4708" strokeWidth=".9" strokeLinejoin="round" />
      <path d="M12 6.2 16 8.5v4.6L12 15.4 8 13.1V8.5Z" fill="#8a4f0a" fillOpacity=".38" stroke="#fff3b0" strokeOpacity=".7" strokeWidth=".7" />
      <path d="M12 17.4c0 0-2.3 2.5-2.3 3.9a2.3 2.3 0 0 0 4.6 0c0-1.4-2.3-3.9-2.3-3.9Z" fill="url(#hi-honey)" stroke="#7a4708" strokeWidth=".7" transform="translate(0 -1.3) scale(1 .9) translate(0 2.2)" />
    </svg>
  );
}
function Fur({ size = 18, ...p }: P) { // шкура зверя, растянутая лапами в стороны, с пушистым хвостом
  return (
    <svg {...base(size, p)}>
      <defs><Grad id="hi-fur2" stops={[[0, '#e9b783'], [.55, '#b97a45'], [1, '#7a4a26']]} /><Grad id="hi-fur2t" stops={[[0, '#f6e2c6'], [.6, '#d9a56e'], [1, '#a9703f']]} /></defs>
      <path d="M12 18.6C10.2 19.8 10 22.4 12 23.2C14 22.4 13.8 19.8 12 18.6Z" fill="url(#hi-fur2t)" stroke="#5b3519" strokeWidth=".8" strokeLinejoin="round" />
      <path d="M12 2C13.7 2 14.8 3.1 14.9 4.6L18.7 4.1L21.4 7.3L17.9 10C17.3 11.6 17.3 12.9 17.9 14.3L21.2 17.3L18.5 20.5L14.5 18.6L9.5 18.6L5.5 20.5L2.8 17.3L6.1 14.3C6.7 12.9 6.7 11.6 6.1 10L2.6 7.3L5.3 4.1L9.1 4.6C9.2 3.1 10.3 2 12 2Z" fill="url(#hi-fur2)" stroke="#4a2a12" strokeWidth=".9" strokeLinejoin="round" />
      <path d="M12 7.4V16M9.4 9.4L12 11.4L14.6 9.4M9 13.4L12 15L15 13.4" stroke="#5b3519" strokeOpacity=".5" strokeWidth=".8" strokeLinecap="round" fill="none" />
      <path d="M7 5.8L9.4 6.6M17 5.8L14.6 6.6M4.6 8L6.4 9M19.4 8L17.6 9" stroke="#fff" strokeOpacity=".45" strokeWidth=".9" strokeLinecap="round" />
      <circle cx="10.8" cy="4.2" r=".55" fill="#2a1608" /><circle cx="13.2" cy="4.2" r=".55" fill="#2a1608" />
    </svg>
  );
}
function Spirit({ size = 18, ...p }: P) { // дух — голубое «блуждающее пламя» с искрами
  return (
    <svg {...base(size, p)}>
      <defs>
        <Grad id="hi-spirit2" stops={[[0, '#f2fcff'], [.45, '#7fd6f5'], [1, '#2a86c8']]} />
        <radialGradient id="hi-spirit2g" cx=".5" cy=".6" r=".6"><stop offset="0" stopColor="#bdf0ff" stopOpacity=".6" /><stop offset="1" stopColor="#bdf0ff" stopOpacity="0" /></radialGradient>
      </defs>
      <circle cx="12" cy="13.4" r="9.4" fill="url(#hi-spirit2g)" />
      <path d="M12 1.8C12.8 5.2 17.6 8 17.6 13.4A5.6 5.6 0 0 1 6.4 13.4C6.4 10.8 7.9 9.4 8.9 7.9C9.3 9.5 10.1 10.3 10.9 10.6C10.5 7.2 10.9 4.4 12 1.8Z" fill="url(#hi-spirit2)" stroke="#1d6fa6" strokeWidth=".9" strokeLinejoin="round" />
      <path d="M12 10.4C12.5 12.2 14.4 13.2 14.4 15.2A2.4 2.4 0 0 1 9.6 15.2C9.6 14 10.4 13.5 10.9 12.7C11.6 13 11.9 12 12 10.4Z" fill="#f4fdff" fillOpacity=".92" />
      <path d="M20 4.2L20.6 5.8L22.2 6.4L20.6 7L20 8.6L19.4 7L17.8 6.4L19.4 5.8Z" fill="#e6faff" stroke="#2a86c8" strokeWidth=".4" strokeLinejoin="round" />
      <path d="M4.2 7.2L4.6 8.2L5.6 8.6L4.6 9L4.2 10L3.8 9L2.8 8.6L3.8 8.2Z" fill="#e6faff" stroke="#2a86c8" strokeWidth=".35" strokeLinejoin="round" />
    </svg>
  );
}
function Tools({ size = 18, ...p }: P) { // молот
  return (
    <svg {...base(size, p)}>
      <defs><Grad id="hi-hammer" v={false} stops={[[0, '#e7ebf0'], [.5, '#9aa4b0'], [1, '#5f6a77']]} /></defs>
      <g transform="rotate(42 12 12)">
        <rect x="10.8" y="8" width="2.6" height="15" rx="1.2" fill="#9a6330" stroke="#4a2a12" strokeWidth=".7" />
        <rect x="4.6" y="2.6" width="14.6" height="6.6" rx="1.4" fill="url(#hi-hammer)" stroke="#3d4650" strokeWidth=".8" />
        <path d="M6 4.2h11.6" stroke="#fff" strokeOpacity=".6" strokeWidth=".8" strokeLinecap="round" />
      </g>
    </svg>
  );
}
const RES_SVG: Record<Res, (p: P) => React.ReactElement> = { food: Food, wood: Wood, stone: Stone, iron: Iron, silver: Silver, honey: Honey, fur: Fur, spirit: Spirit, tools: Tools };
export function ResGlyph({ r, size = 18, ...p }: { r: Res } & P) { const C = RES_SVG[r]; return <C size={size} {...p} />; }

/* ================= Интерфейс (кремово-золотые силуэты, цвет — currentColor) ================= */
export const IcPeople = ({ size = 18, ...p }: P) => (
  <svg {...base(size, p)} fill="currentColor">
    <circle cx="9" cy="7.6" r="3.5" /><path d="M2.4 20.6c0-4 2.9-6.6 6.6-6.6s6.6 2.6 6.6 6.6Z" />
    <path d="M15.2 4.4a3.3 3.3 0 0 1 0 6.4 4.9 4.9 0 0 0 0-6.4Z" opacity=".75" /><path d="M16.5 13.6c3 .5 5.1 2.8 5.1 7h-4.2c0-2.7-.4-5-.9-7Z" opacity=".75" />
  </svg>
);
export const IcSwords = ({ size = 18, ...p }: P) => {
  const sw = (
    <g>
      <path d="M12 .8 14.3 4.6V15.2H9.7V4.6Z" />
      <rect x="6.4" y="15.2" width="11.2" height="2.3" rx="1.15" />
      <rect x="10.8" y="17.4" width="2.4" height="3.6" rx=".6" />
      <circle cx="12" cy="22" r="1.5" />
      <path d="M12 3.4V14.6" stroke="#1a1208" strokeOpacity=".38" strokeWidth=".9" strokeLinecap="round" />
    </g>
  );
  return <svg {...base(size, p)} fill="currentColor"><g transform="rotate(40 12 13) translate(0 .6)">{sw}</g><g transform="rotate(-40 12 13) translate(0 .6)">{sw}</g></svg>;
};
export const IcBook = ({ size = 18, ...p }: P) => (
  <svg {...base(size, p)}>
    <path d="M2.2 5.2 10.6 3.6 11.6 5V20.6L2.2 19Z" fill="currentColor" /><path d="M21.8 5.2 13.4 3.6 12.4 5V20.6L21.8 19Z" fill="currentColor" />
    <path d="M5.2 8.4 9 7.8M5.2 11.6 9 11M5.2 14.8 9 14.2M18.8 8.4 15 7.8M18.8 11.6 15 11M18.8 14.8 15 14.2" stroke="#2a1608" strokeOpacity=".5" strokeWidth="1" strokeLinecap="round" />
  </svg>
);
export const IcGear = ({ size = 18, ...p }: P) => (
  <svg {...base(size, p)} fill="currentColor">
    {[0, 45, 90, 135].map(a => <rect key={a} x="10" y="1.6" width="4" height="20.8" rx="1.1" transform={`rotate(${a} 12 12)`} />)}
    <path fillRule="evenodd" d="M12 4.9a7.1 7.1 0 1 0 0 14.2 7.1 7.1 0 0 0 0-14.2ZM12 9a3 3 0 1 1 0 6 3 3 0 0 1 0-6Z" />
  </svg>
);
export const IcPause = ({ size = 18, ...p }: P) => (<svg {...base(size, p)} fill="currentColor"><rect x="5.4" y="4.2" width="4.4" height="15.6" rx="1" /><rect x="14.2" y="4.2" width="4.4" height="15.6" rx="1" /></svg>);
export const IcPlay = ({ size = 18, ...p }: P) => (<svg {...base(size, p)} fill="currentColor" strokeLinejoin="round" stroke="currentColor" strokeWidth="1.6"><path d="M7 4.6 19 12 7 19.4Z" /></svg>);
export const IcPlay2 = ({ size = 18, ...p }: P) => (<svg {...base(size, p)} fill="currentColor" strokeLinejoin="round" stroke="currentColor" strokeWidth="1.4"><path d="M3.6 5.2 12 12 3.6 18.8Z" /><path d="M12.2 5.2 20.6 12 12.2 18.8Z" /></svg>);
export const IcPlay3 = ({ size = 18, ...p }: P) => (<svg {...base(size, p)} fill="currentColor" strokeLinejoin="round" stroke="currentColor" strokeWidth="1.2"><path d="M1.6 6 8.4 12 1.6 18Z" /><path d="M8.6 6 15.4 12 8.6 18Z" /><path d="M15.6 6 22.4 12 15.6 18Z" /></svg>);
export const IcHammer = ({ size = 18, ...p }: P) => (
  <svg {...base(size, p)} fill="currentColor">
    <g transform="rotate(-45 12 12)"><rect x="10.6" y="8" width="2.8" height="15" rx="1.2" /><path d="M3.4 2.6h14.6a2 2 0 0 1 2 2v3.4a2 2 0 0 1-2 2H3.4Z" /></g>
  </svg>
);
export const IcHouse = ({ size = 18, ...p }: P) => (
  <svg {...base(size, p)} fill="currentColor"><path fillRule="evenodd" d="M12 2.6 1.8 11.4h2.6V20.6h5.2v-5.8h4.8v5.8h5.2V11.4h2.6ZM9.8 9.4h4.4v2.6H9.8Z" /></svg>
);
export const IcLeaf = ({ size = 18, ...p }: P) => (
  <svg {...base(size, p)}>
    <defs><Grad id="hi-leaf" stops={[[0, '#b8e86a'], [1, '#4f9a2c']]} /></defs>
    <path d="M4.2 20C2.4 10.4 9 3.6 21 3.4 21 14 15.6 20.6 8 19.6" fill="url(#hi-leaf)" stroke="#2c5e18" strokeWidth=".8" strokeLinejoin="round" />
    <path d="M3.6 21C8 15.4 12 11.6 17 8" stroke="#2c5e18" strokeWidth="1.1" strokeLinecap="round" />
  </svg>
);
export const IcFir = ({ size = 18, ...p }: P) => (
  <svg {...base(size, p)} fill="currentColor"><path d="M12 1.8 16.4 8h-2.2l4.2 5.6h-3l4 5.6H4.6l4-5.6h-3L9.8 8H7.6Z" /><rect x="10.6" y="19" width="2.8" height="3.2" rx=".6" /></svg>
);
export const IcFirGreen = ({ size = 18, ...p }: P) => (
  <svg {...base(size, p)}>
    <defs><Grad id="hi-firg" stops={[[0, '#9ed65a'], [1, '#3f8a2a']]} /></defs>
    <path d="M12 1.8 16.4 8h-2.2l4.2 5.6h-3l4 5.6H4.6l4-5.6h-3L9.8 8H7.6Z" fill="url(#hi-firg)" stroke="#2a5a1a" strokeWidth=".6" strokeLinejoin="round" /><rect x="10.6" y="19" width="2.8" height="3.2" rx=".6" fill="#7a5a2c" />
  </svg>
);
export const IcPin = ({ size = 18, ...p }: P) => (
  <svg {...base(size, p)} fill="currentColor"><path fillRule="evenodd" d="M12 1.8a7 7 0 0 0-7 7c0 5.2 7 13.4 7 13.4s7-8.2 7-13.4a7 7 0 0 0-7-7Zm0 4.6a2.4 2.4 0 1 1 0 4.8 2.4 2.4 0 0 1 0-4.8Z" /></svg>
);
export const IcShieldSword = ({ size = 18, ...p }: P) => (
  <svg {...base(size, p)} fill="currentColor"><path d="M12 2 20 5v6.4c0 5-3.4 8.6-8 10.6-4.6-2-8-5.6-8-10.6V5Z" opacity=".95" /><path d="M12 6.4v11M8.4 10.2h7.2" stroke="#1a1208" strokeOpacity=".55" strokeWidth="1.6" strokeLinecap="round" /></svg>
);

/* ================= Медальоны-эмблемы времён года (внутренность круга) ================= */
export function SeasonEmblem({ season, size = 30 }: { season: number; size?: number }) {
  const common = { width: size, height: size, viewBox: '0 0 32 32', fill: 'none', 'aria-hidden': true } as const;
  if (season === 0) return ( // весна: росток
    <svg {...common}>
      <defs><Grad id="hi-sp" stops={[[0, '#eaf8a0'], [1, '#8ec43e']]} /></defs>
      <path d="M16 3.4c4 4.6 4.2 10 0 14.4-4.2-4.4-4-9.8 0-14.4Z" fill="url(#hi-sp)" stroke="#3f6a1c" strokeWidth=".7" />
      <path d="M14.2 18.4C9 18.8 5.8 16 5.2 11.8c4.6-.2 8 2.4 9 6.6Z" fill="url(#hi-sp)" stroke="#3f6a1c" strokeWidth=".7" />
      <path d="M17.8 18.4c5.2.4 8.4-2.4 9-6.6-4.6-.2-8 2.4-9 6.6Z" fill="url(#hi-sp)" stroke="#3f6a1c" strokeWidth=".7" />
      <path d="M11.2 10.2c-2.4-.2-4.2-1.4-4.8-3.4 2.4-.2 4.2.8 4.8 3.4ZM20.8 10.2c2.4-.2 4.2-1.4 4.8-3.4-2.4-.2-4.2.8-4.8 3.4Z" fill="url(#hi-sp)" stroke="#3f6a1c" strokeWidth=".5" />
      <path d="M16 18V29" stroke="#b7dd62" strokeWidth="1.8" strokeLinecap="round" /><path d="M16 29l-1.4-3h2.8Z" fill="#b7dd62" />
    </svg>
  );
  if (season === 1) return ( // лето: солнце
    <svg {...common}>
      <defs><Grad id="hi-su" stops={[[0, '#fff2a0'], [1, '#f0a830']]} /></defs>
      {Array.from({ length: 12 }, (_, i) => <path key={i} d="M16 2.6 17.8 8h-3.6Z" fill="#f6c54a" transform={`rotate(${i * 30} 16 16)`} />)}
      <circle cx="16" cy="16" r="7.2" fill="url(#hi-su)" stroke="#a86a12" strokeWidth=".8" />
    </svg>
  );
  if (season === 2) return ( // осень: дубовый лист
    <svg {...common}>
      <defs><Grad id="hi-au" stops={[[0, '#ffc872'], [1, '#d2602a']]} /></defs>
      <path d="M16 3.4c1.6 3 3.4 3.4 5.4 3-.6 2.2.2 3.4 2.2 4.2-1 1.6-.6 3 .8 4.4-2.4.4-3.4 1.4-3.6 3.4-1.6-.8-3-.4-4.8 1.4-1.8-1.8-3.2-2.2-4.8-1.4-.2-2-1.2-3-3.6-3.4 1.4-1.4 1.8-2.8.8-4.4 2-.8 2.8-2 2.2-4.2 2 .4 3.8 0 5.4-3Z" fill="url(#hi-au)" stroke="#7a2e10" strokeWidth=".7" strokeLinejoin="round" transform="translate(0 1.4)" />
      <path d="M16 8V28" stroke="#7a2e10" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
  return ( // зима: снежинка
    <svg {...common} stroke="#cfeeff" strokeLinecap="round" strokeWidth="1.8">
      {[0, 60, 120].map(a => <g key={a} transform={`rotate(${a} 16 16)`}><path d="M16 3.6V28.4" /><path d="M12.6 6.4 16 9.4l3.4-3M12.6 25.6 16 22.6l3.4 3" strokeWidth="1.5" /></g>)}
      <circle cx="16" cy="16" r="2" fill="#e8f8ff" stroke="none" />
    </svg>
  );
}

/* Малый кружок-эмблема дома — для медальона панели поселения */
export const HouseEmblem = ({ size = 30 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 32 32" fill="currentColor" aria-hidden>
    <path d="M16 4 8.4 9.6V13H6V9.4L16 2l10 7.4V13h-2.4V9.6Z" opacity="0" />
    <path fillRule="evenodd" d="M16 5.2 5.6 14.4h2.8V25h5.2v-6.6h4.8V25h5.2V14.4h2.8ZM13.2 12.4h5.6v3.2h-5.6Z" />
    <path d="M2.6 25.6 6 19.2l3.4 6.4ZM22.6 25.6 26 19.2l3.4 6.4Z" opacity=".9" />
    <rect x="2" y="25" width="28" height="2" rx="1" />
  </svg>
);
/* Компас для угла миникарты (чисто декоративный) */
export const CompassMark = ({ size = 22 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 32 32" fill="none" stroke="currentColor" aria-hidden>
    <circle cx="16" cy="16" r="11.4" strokeWidth="1" opacity=".6" /><circle cx="16" cy="16" r="8.2" strokeWidth=".7" opacity=".4" />
    <path d="M16 3.4 18.4 16 16 28.6 13.6 16Z" fill="currentColor" fillOpacity=".55" strokeWidth=".8" strokeLinejoin="round" />
    <path d="M3.4 16 16 13.6 28.6 16 16 18.4Z" fill="currentColor" fillOpacity=".28" strokeWidth=".8" strokeLinejoin="round" />
  </svg>
);
