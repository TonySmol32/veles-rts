import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";
import { initMusic } from "./game/music";

initMusic();
createRoot(document.getElementById("root")!).render(<App />);
