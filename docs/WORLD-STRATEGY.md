# Глобальная стратегия на карте земель (годы, обозы, дружины)

Проект теперь работает на Next.js (клиентская игра грузится в `src/app/veles-entry.tsx`, без SSR). Исходный Vite-репозиторий: TonySmol32/veles-rts.
Картинки интерфейса лежат в `public/assets`, карта — в `public/map`, модели — в `public/models`.

## Как это работает

| Что | Где |
| --- | --- |
| Календарь мира (секунды от прибытия, год 1 = обучение, после обучения — год 2) | `MapState.clock` (`src/game/mapState.ts`), `defs.YEAR_LEN` |
| Год в поселении идёт по тому же календарю | `Game.calOff` + `Game.seasonF` (`src/game/game.ts`), `worldSim.calendarOffset` |
| Снимок экономики поселения (доход/расход в секунду по видам добычи, запасы земель) | `src/game/ecoSnapshot.ts` → `SaveMeta.eco` |
| Подсчёт года без игрока: сезоны, зима (еда ×1.5, дрова), голод, рост, склады, запасы земель | `simulate()` в `src/game/worldSim.ts` |
| Окно «Вернуться на карту?» с прогнозом на год | `src/ui/ReturnToMap.tsx`, `ForecastTable.tsx`, `nav.requestReturnToMap` |
| Кнопка «Конец года», окно деревни, обозы и дружины, отчёт | `src/ui/worldmap/WorldGame.tsx`, подключено в `src/ui/WorldMap.tsx` |
| Приказы обозов, проверка складов и жилья | `worldSim.planConvoy()` |
| Конец года: погрузка → отрезок пути → доставка → год жизни деревень | `worldSim.endYear()` |
| «Пока вас не было» после выхода из поселения | `worldSim.leaveSettlement()` → `MapState.report` |
| Лимит 5 лет подряд без захода в игру («Вашей деревне требуется помощь») | `mapState.IDLE_LIMIT`, `worldSim.pickHelpSid()` |
| Что деревня добыла со своих земель без игрока (рубка леса, жилы) применяется при входе | `ecoSnapshot.applyOffscreenWork()` |

Правила: обоз и дружина отправляются только по тропам (`LINKS`), за год проходят один отрезок; ресурсы не больше склада соседа,
воины не больше свободного жилья. Приказ выполняется по «Концу года» (ресурсы и воины уходят со склада/из деревни именно тогда).

## Пометки для поиска

В коде ищите **`МНОГО-ДЕРЕВЕНЬ`** — это места, которые надо обобщить, когда на карте станет больше двух деревень:

1. `src/game/worldTypes.ts` — тип `Sid`;
2. `src/game/mapState.ts` — `SETTLEMENTS`, `LINKS`;
3. `src/ui/worldmap/data.ts` — `VILLAGE_POINT`, `POINT_VILLAGE`, `ROAD_BETWEEN`, `POINTS`, `ROADS`;
4. `src/game/worldSim.ts` — `findPath()` (поиск в ширину уже готов для любого числа деревень), `pickHelpSid()` (сюда придут настоящие события «нужна помощь»),
   `leaveSettlement()` (обозы в пути пока двигаются только по «Концу года»), `villageName()`;
5. `src/game/enter.ts` / `src/GameApp.tsx` — `sid === 's1' | 's2'`.

Запас древесины Соснового бора (≈5000 «деревьев») задаётся константой `PINE_WOOD_TREES` в `src/game/world.ts`.
