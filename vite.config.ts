import path from "path";
import { fileURLToPath } from "url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/* =====================================================================
   СБОРКА БЕЗ viteSingleFile

   Раньше весь код инлайнился в один index.html (~2.2 МБ gzip на старте, all-in-one).
   Возврат из поселения на карту идёт через location.reload(), а значит этот монолит
   качался и парсился заново каждый раз — отсюда «карта грузится слишком долго».
   Плюс viteSingleFile принудительно склеивает динамические импорты, из-за чего
   lazy(() => import('./GameApp')) не работал: three.js ехал на карту вместе с кодом игры.

   Теперь: entry маленький, three.js и React — в отдельных долгоживущих чанках
   (кэш браузера переживает обновления игры), GameApp подгружается по требованию.

   base: './' — адреса относительные: сборка работает и в корне домена, и в подпапке
   GitHub Pages (/имя-репозитория/).
   ===================================================================== */
export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
  build: {
    target: "es2020",
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        /* Разделение по библиотекам, а не по файлам: правка любой строки в src/
           меняет только свой чанк, вендорные остаются в кэше. */
        manualChunks(id) {
          if (!id.includes("node_modules")) return;
          if (id.includes("three") || id.includes("meshoptimizer")) return "three";
          if (id.includes("react") || id.includes("scheduler")) return "react";
          return "vendor";
        },
      },
    },
  },
});
