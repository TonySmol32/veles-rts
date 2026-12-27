/* =====================================================================
   Портреты героев и рассказчиков — один список для интерфейса и для предзагрузки.

   Картинки лежат в src/assets и импортируются как модули: Vite кладёт их в сборку
   и сам подставляет адрес с учётом base ('./' — работает и в корне, и в подпапке GitHub Pages).
   Раньше портреты подключались прямо в common.tsx и TutorialUI.tsx и начинали качаться
   только в момент первого показа (в диалоге обучения, в карточке персонажа).
   Теперь тот же список читает imageWarmup.ts и запускает загрузку сразу при старте игры.
   ===================================================================== */
import woman from '../assets/woman.webp';
import woodcutter from '../assets/woodcutter.webp';
import hunter from '../assets/hunter.webp';
import druzhinnik from '../assets/druzhinnik.webp';
import volkhv from '../assets/volkhv.webp';
import bogatyr from '../assets/bogatyr.webp';
import leshy from '../assets/leshy.webp';
import wolf from '../assets/wolf.webp';
import bear from '../assets/bear.webp';
import bandit from '../assets/bandit.webp';
import ataman from '../assets/ataman.webp';
import militia from '../assets/militia.jpg';
import merchant from '../assets/merchant.jpg';

export const PORTRAITS = {
  woman,
  woodcutter,
  hunter,
  druzhinnik,
  volkhv,
  bogatyr,
  leshy,
  wolf,
  bear,
  bandit,
  ataman,
  militia,
  merchant,
};
