import { createRoot } from "react-dom/client";
import { fontsReady } from "./fonts";
import "./index.css";
import App from "./App";
import { initMusic } from "./game/music";
import { sfx } from "./game/sfx";
import { warmupImages } from "./game/imageWarmup";

// шрифты начинают качаться сразу, не дожидаясь, пока интерфейс впервые нарисует текст
void fontsReady();
initMusic();
sfx.init();
// Картинки интерфейса (фон меню, портреты, иконки зданий) качаются сразу, параллельно со стартом игры:
// к моменту показа они уже готовы, а заставка из index.html и экран загрузки игры это ожидание прикрывают.
warmupImages();
createRoot(document.getElementById("root")!).render(<App />);
