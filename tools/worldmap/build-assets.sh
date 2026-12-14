#!/usr/bin/env bash
# Сборка ассетов карты земель Велеса из исходного PNG (3358×1874).
# Нужен ImageMagick (convert). Использование:  tools/worldmap/build-assets.sh путь/к/veles-map.png
# Результат — в public/map/: veles-map-hd.webp, veles-map-mini.webp, fog-bottom.png, fog-top.png, waterfall-mask.png, water-mask.png
set -euo pipefail
SRC="${1:?укажите исходный PNG карты}"
OUT="$(cd "$(dirname "$0")/../.." && pwd)/public/map"
TMP="$(mktemp -d)"; mkdir -p "$OUT"
W=3358; H=1874

# 1. На исходной картинке нарисована кнопка «Esc Назад» — в игре её заменяет живая кнопка, поэтому закрашиваем океаном (зеркальный кусок рядом)
convert "$SRC" -crop 560x190+480+1672 +repage -flop "$TMP/patch.png"
convert -size 560x190 xc:black -fill white -draw "rectangle -60,4 505,186" -blur 0x6 "$TMP/pmask.png"
convert "$TMP/patch.png" "$TMP/pmask.png" -alpha off -compose CopyOpacity -composite "$TMP/patch_a.png"
convert "$SRC" "$TMP/patch_a.png" -geometry +0+1672 -compose over -composite "$TMP/clean.png"

# 2. HD (для экрана) и мини-копия (миникарта и мгновенная заставка, пока грузится большая)
convert "$TMP/clean.png" -define webp:method=6 -quality 91 "$OUT/veles-map-hd.webp"
convert "$TMP/clean.png" -resize 700x -define webp:method=6 -quality 80 "$OUT/veles-map-mini.webp"

# 3. Маски дымки: по цвету (серо-белое, не снег и не скалы) внутри нарисованных областей дыма / облаков
FW=560; FH=312
convert "$TMP/clean.png" -resize ${FW}x${FH}! -colorspace HSL -separate "$TMP/hsl_%d.png"   # 0=H 1=S 2=L
fog() { # $1 = имя, $2 = полигоны регионов (в долях 0..1 → переводим в пиксели)
  local name="$1"; shift
  convert -size ${FW}x${FH} xc:black -fill white -draw "$1" -blur 0x9 "$TMP/region_$name.png"
  convert "$TMP/hsl_1.png" "$TMP/hsl_2.png" -fx "max(0,min(1,1-(u-0.09)/0.13))*max(0,min(1,(v-0.34)/0.14))*max(0,min(1,1-(v-0.83)/0.09))" "$TMP/like_$name.png"
  convert "$TMP/like_$name.png" -blur 0x2.2 -level 0%,70% -gamma 0.8 "$TMP/like2_$name.png"
  convert "$TMP/like2_$name.png" "$TMP/region_$name.png" -compose Multiply -composite -blur 0x2 -level 6%,88% "$TMP/f_$name.png"
  convert -size ${FW}x${FH} xc:white "$TMP/f_$name.png" -alpha off -compose CopyOpacity -composite -define png:compression-level=9 "$OUT/fog-$name.png"
}
# нижний дым (юго-восток) и облака сверху (север и северо-восток)
fog bottom "polygon 280,312 290,250 340,190 420,170 520,150 560,130 560,312"
fog top "polygon 210,0 350,0 350,26 270,34 210,24 polygon 480,0 560,0 560,100 520,92 490,50"

# 4. Водопад: прямоугольник вокруг падающей воды (в пикселях исходника) и маска по цвету воды/пены
WX=3200; WY=925; WW=158; WH=270
convert "$TMP/clean.png" -crop ${WW}x${WH}+${WX}+${WY} +repage "$TMP/wf.png"
convert -size ${WW}x${WH} xc:black -fill white -draw "polygon 22,30 158,12 158,250 40,250 30,190 26,110" -blur 0x2 "$TMP/wf_region.png"
convert "$TMP/wf.png" -fx "max(0,min(1,(b-r+0.03)/0.10))*max(0,min(1,(intensity-0.33)/0.20))" "$TMP/wf_like.png"
convert "$TMP/wf_like.png" "$TMP/wf_region.png" -compose Multiply -composite -blur 0x1 -level 8%,70% "$TMP/wf_m.png"
convert -size ${WW}x${WH} xc:white "$TMP/wf_m.png" -alpha off -compose CopyOpacity -composite "$OUT/waterfall-mask.png"
# 5. Маска воды (рябь и блики): исходная из прототипа + закрашенное место старой кнопки «Esc Назад» (теперь там океан)
WM="$(dirname "$0")/water-mask-src.png"
convert "$WM" -channel A -separate +channel "$TMP/wm_a.png"
convert "$TMP/wm_a.png" -crop 112x50+114+419 +repage -flop "$TMP/wm_patch.png"
convert "$TMP/wm_a.png" "$TMP/wm_patch.png" -geometry +0+419 -compose over -composite "$TMP/wm_a2.png"
convert "$WM" -alpha off "$TMP/wm_a2.png" -compose CopyOpacity -composite -define png:compression-level=9 "$OUT/water-mask.png"
echo "box: x=$WX y=$WY w=$WW h=$WH (в пикселях ${W}x${H})"; echo "готово: $OUT"
