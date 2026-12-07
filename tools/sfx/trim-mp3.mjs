/* Обрезка MP3 по границе кадра — БЕЗ перекодирования (качество не меняется, нужны только node и сам файл).
   Запуск:  node tools/sfx/trim-mp3.mjs <файл.mp3> <секунд>
   Оставляет первые <секунд> звука (с точностью до кадра: 1152 отсчёта = 36 мс при 32 кГц), остальное отбрасывает и поправляет
   счётчик кадров/байт в служебном кадре Xing/Info (если он есть), чтобы браузер правильно считал длительность.
   Отрезать надо в паузе или в хвосте затухания — тогда обрыв не слышен.

   Как были обрезаны записи в этой версии:
     stroika_sel.mp3  3,6 с → 1,8 с   (шесть ударов молотков; пауза и второй залп из шести ударов убраны)
     knock.mp3        1,0 с → 0,79 с  (звук старта стройки: остались три удара, четвёртый убран)
   Если пересобирать записи скриптом build.py, там длительности уже обновлены (строки 'stroika_sel' и 'knock'). */
import fs from 'fs';

const [file, secStr] = process.argv.slice(2);
if (!file || !(+secStr > 0)) { console.error('node tools/sfx/trim-mp3.mjs <файл.mp3> <секунд>'); process.exit(1); }
const b = fs.readFileSync(file);
const BR = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];   // MPEG-1 Layer III, кбит/с
const SR = [44100, 48000, 32000];

let i = 0;
if (b.slice(0, 3).toString() === 'ID3') i = 10 + ((b[6] << 21) | (b[7] << 14) | (b[8] << 7) | b[9]);
const frames = [];
let sr = 0;
while (i < b.length - 4 && b[i] === 0xff && (b[i + 1] & 0xe0) === 0xe0) {
  const h = b.readUInt32BE(i);
  if (((h >> 19) & 3) !== 3 || ((h >> 17) & 3) !== 1) throw new Error('ожидался MPEG-1 Layer III');
  sr = SR[(h >> 10) & 3];
  const len = Math.floor((144 * BR[(h >> 12) & 15] * 1000) / sr) + ((h >> 9) & 1);
  if (!len) break;
  frames.push([i, len]);
  i += len;
}
if (!frames.length) throw new Error('кадры не найдены');

const head = b.subarray(frames[0][0], frames[0][0] + 64).toString('latin1');
const tagAt = Math.max(head.indexOf('Xing'), head.indexOf('Info'));
const first = tagAt >= 0 ? 1 : 0;                                  // служебный кадр звука не содержит
const audio = frames.length - first;
const keep = Math.min(audio, Math.max(1, Math.round((+secStr * sr) / 1152)));
const end = frames[first + keep - 1][0] + frames[first + keep - 1][1];
const out = Buffer.from(b.subarray(frames[0][0], end));

if (tagAt >= 0) {
  const flags = out.readUInt32BE(tagAt + 4);
  let p = tagAt + 8;
  if (flags & 1) { out.writeUInt32BE(keep, p); p += 4; }            // число кадров
  if (flags & 2) { out.writeUInt32BE(out.length, p); }              // размер в байтах
}
fs.writeFileSync(file, out);
console.log(`${file}: ${audio} → ${keep} кадров, ${(audio * 1152 / sr).toFixed(2)} → ${(keep * 1152 / sr).toFixed(2)} с, ${b.length} → ${out.length} байт`);
