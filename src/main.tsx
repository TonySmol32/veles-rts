import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";
import { initMusic } from "./game/music";
import { sfx } from "./game/sfx";

initMusic();
sfx.init();
createRoot(document.getElementById("root")!).render(<App />);
