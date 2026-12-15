/* Значки глобальной карты, нарисованные под эпоху (Русь, X век) вместо эмодзи.
   Одноцветные (currentColor), поэтому красятся под любую кнопку и окно. */
type P = { size?: number; className?: string };

/** Обоз: гружёная телега — деревянный кузов, спицованное колесо, оглобли, мешки с припасом */
export function CartIcon({ size = 22, className }: P) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {/* мешки с зерном */}
      <path d="M8.5 12 C8 8.2 11.6 7.2 12.8 9.8 C13.8 6.6 18.2 7.2 18 12" />
      <path d="M19.5 12 C19.6 9.4 22.4 8.8 23.2 11" />
      {/* кузов с бортами-«лесенкой» */}
      <path d="M4.5 12 H25 L23.6 20 H6.4 Z" />
      <path d="M10 12 L10.8 20 M15 12 V20 M20 12 L19.4 20" strokeWidth="1.2" />
      {/* оглобли */}
      <path d="M24.4 16 L30 12.8 M23.8 19 L30 16" />
      {/* колесо со спицами */}
      <circle cx="13.5" cy="23.2" r="5" />
      <circle cx="13.5" cy="23.2" r="1.1" fill="currentColor" stroke="none" />
      <path d="M13.5 18.2 V28.2 M8.5 23.2 H18.5 M10 19.7 L17 26.7 M17 19.7 L10 26.7" strokeWidth="1.1" />
    </svg>
  );
}

/** Дружина: круглый щит с умбоном и копьё — то, с чем ходили в поход */
export function SquadIcon({ size = 22, className }: P) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {/* копьё за щитом: древко и листовидный наконечник */}
      <path d="M5 29 L24.5 7.5" />
      <path d="M22.6 9.6 L25.2 3.2 L30 7.4 L24.2 9.4 Z" fill="currentColor" fillOpacity=".25" />
      {/* щит */}
      <circle cx="14.5" cy="18.5" r="9.2" fill="#140a08" />
      <circle cx="14.5" cy="18.5" r="9.2" />
      <circle cx="14.5" cy="18.5" r="6.2" strokeWidth="1.1" strokeDasharray="1.2 2.1" />
      {/* умбон и пластины-«лучи» */}
      <circle cx="14.5" cy="18.5" r="2.7" fill="currentColor" fillOpacity=".35" />
      <path d="M14.5 9.3 V13.2 M14.5 23.8 V27.7 M5.3 18.5 H9.2 M19.8 18.5 H23.7" strokeWidth="1.3" />
    </svg>
  );
}

/** Рог (герб града) */
export function HornIcon({ size = 28, className }: P) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 40 40" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M20 31 C11 31 6 24 6 15 C6 11 8 8 10 6 C9.5 11 12 16 17 18.5" />
      <path d="M20 31 C29 31 34 24 34 15 C34 11 32 8 30 6 C30.5 11 28 16 23 18.5" />
      <path d="M20 13 V33" />
    </svg>
  );
}
