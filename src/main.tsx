import { createRoot } from "react-dom/client";
import { installFonts, fontsReady } from "./fonts";
import "./index.css";
import App from "./App";
import { Boundary } from "./ui/Boundary";
import { initMusic } from "./game/music";
import { sfx } from "./game/sfx";
import { warmupImages } from "./game/imageWarmup";
import { installGlobalErrorHandlers } from "./game/errors";
import { initSaveStorage } from "./game/saveStore";

// шрифты: по умолчанию Podkova / Philosopher / Inter; древний облик (Monomakh / Ponomar) — для древнерусского языка
// и по переключателю «Древнерусский шрифт» в настройках. Ставим до первой отрисовки.
installGlobalErrorHandlers(); // window error / unhandledrejection → кольцевой журнал veles-errlog
installFonts();
// шрифты начинают качаться сразу, не дожидаясь, пока интерфейс впервые нарисует текст
void fontsReady();
initMusic();
sfx.init();
// Картинки интерфейса (фон меню, портреты, иконки зданий) качаются сразу, параллельно со стартом игры:
// к моменту показа они уже готовы, а заставка из index.html и экран загрузки игры это ожидание прикрывают.
warmupImages();
// Тела сохранений лежат в IndexedDB: сначала один раз грузим их в память (и переносим старые из localStorage), потом показываем интерфейс —
// так остальной код читает сохранения синхронно, как раньше. Заставка из index.html это ожидание прикрывает; при сбое IndexedDB — localStorage.
void initSaveStorage().catch(() => undefined).then(() => {
  createRoot(document.getElementById("root")!).render(<Boundary name="App" variant="screen"><App /></Boundary>);
});
