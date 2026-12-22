import { useState } from 'react';
import { DialogueBox } from '../DialogueBox';
import { COUNCIL_TALK } from '../../game/dialogTexts';
import { _t } from '../../i18n';

/* Совет деревень на карте земель: реплики по очереди, каждая — отдельным окном с портретом. Говорят люди из разных градов
   (откуда — подписано рядом с именем). Когда договорили — onDone: в дневник попадает запись про рынок, и совет считается проведённым. */
export function CouncilTalk({ s1, s2, onDone }: { s1: string; s2: string; onDone: () => void }) {
  const [i, setI] = useState(0);
  const l = COUNCIL_TALK[i], last = i === COUNCIL_TALK.length - 1;
  const from = l.from === 's1' ? s1 : l.from === 's2' ? s2 : undefined;
  return (
    <DialogueBox key={i} who={l.who} name={from ? _t('из «{0}»', from) : undefined} kicker={_t('Совет деревень')} z={95} bottom={28} text={l.text}
      options={[{ label: last ? _t('Решено') : _t('Далее'), onPick: () => (last ? onDone() : setI(n => n + 1)) }]} />
  );
}
