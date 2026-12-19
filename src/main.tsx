import { createRoot } from "react-dom/client";
import { lang } from "./i18n";
import { installOrvFonts } from "./orvFonts";
import { fontsReady } from "./fonts";
import "./index.css";
import App from "./App";
import { initMusic } from "./game/music";
import { sfx } from "./game/sfx";
import { warmupImages } from "./game/imageWarmup";

// древнерусский язык: подменяем шрифты интерфейса на Monomakh / Ponomar (до первой отрисовки)
if (lang === "orv") installOrvFonts();
// шрифты начинают качаться сразу, не дожидаясь, пока интерфейс впервые нарисует текст
void fontsReady();
initMusic();
sfx.init();
// Картинки интерфейса (фон меню, портреты, иконки зданий) качаются сразу, параллельно со стартом игры:
// к моменту показа они уже готовы, а заставка из index.html и экран загрузки игры это ожидание прикрывают.
warmupImages();
createRoot(document.getElementById("root")!).render(<App />);
