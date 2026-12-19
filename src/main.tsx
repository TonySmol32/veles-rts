import { createRoot } from "react-dom/client";
import { installFonts, fontsReady } from "./fonts";
import "./index.css";
import App from "./App";
import { initMusic } from "./game/music";
import { sfx } from "./game/sfx";
import { warmupImages } from "./game/imageWarmup";

// шрифты: по умолчанию Podkova / Philosopher / Inter; древний облик (Monomakh / Ponomar) — для древнерусского языка
// и по переключателю «Древнерусский шрифт» в настройках. Ставим до первой отрисовки.
installFonts();
// шрифты начинают качаться сразу, не дожидаясь, пока интерфейс впервые нарисует текст
void fontsReady();
initMusic();
sfx.init();
// Картинки интерфейса (фон меню, портреты, иконки зданий) качаются сразу, параллельно со стартом игры:
// к моменту показа они уже готовы, а заставка из index.html и экран загрузки игры это ожидание прикрывают.
warmupImages();
createRoot(document.getElementById("root")!).render(<App />);
