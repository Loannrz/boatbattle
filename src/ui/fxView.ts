/** Section « Effets et animations » des Réglages : une ligne par option, regroupées par catégorie. Le changement s'applique tout de suite. */

import { FX_CATEGORIES, FX_FEATURES } from '../config/features';
import { h, toast } from './dom';
import { fx, resetFx, setFx } from './fx';
import { playSound, unlockAudio } from './sound';

export function fxSection(): HTMLElement {
  const boxes = new Map<string, HTMLInputElement>();

  const row = (f: (typeof FX_FEATURES)[number]): HTMLElement => {
    const box = h('input', {
      type: 'checkbox',
      checked: fx(f.id),
      onchange: (e: Event) => {
        const on = (e.target as HTMLInputElement).checked;
        setFx(f.id, on);
        // Les sons ne naissent qu'après un geste du joueur : cet interrupteur en est un, et on joue un petit tic pour essayer.
        if (f.id === 'sounds' && on && unlockAudio()) playSound('hit');
      },
    });
    boxes.set(f.id, box);
    return h('label', { class: 'check-row' }, box, h('span', null, f.label, h('small', { class: 'muted' }, f.help)));
  };

  const reset = () => {
    resetFx();
    for (const f of FX_FEATURES) {
      const box = boxes.get(f.id);
      if (box) box.checked = fx(f.id);
    }
    toast('Effets remis aux valeurs par défaut.', 'ok');
  };

  return h(
    'section',
    { class: 'paper-card fx-settings' },
    h('h2', { class: 'section-title' }, 'Effets et animations'),
    h('p', { class: 'muted small' }, 'Allume ou éteins chaque effet. Ces choix restent sur ce téléphone : les autres joueurs ne sont pas touchés. Éteins le flou et les animations si le jeu rame. Si ton téléphone demande de réduire les animations, les plus marquées sont éteintes au départ.'),
    ...FX_CATEGORIES.flatMap((cat) => [h('h3', { class: 'fx-group' }, cat), ...FX_FEATURES.filter((f) => f.category === cat).map(row)]),
    h('button', { class: 'btn btn-ghost fx-reset', type: 'button', onclick: reset }, 'Tout réactiver par défaut'),
  );
}
