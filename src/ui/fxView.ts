/** Section « Effets et animations » des Réglages : une ligne par option, regroupées par catégorie. Le changement s'applique tout de suite. */

import { FX_CATEGORIES, FX_FEATURES, type FxId } from '../config/features';
import { FX_PRESETS, detectFxPreset, fxPresetValues, type FxPreset, type FxValues } from '../config/fxPresets';
import { h, toast } from './dom';
import { applyFx, fx, prefersReducedMotion, resetFx, saveFx, setFx } from './fx';
import { playSound, unlockAudio } from './sound';

/** Valeurs actuelles de toutes les options. */
export function currentFxValues(): FxValues {
  return Object.fromEntries(FX_FEATURES.map((f) => [f.id, fx(f.id)]));
}

/** Préréglage actif, ou `'custom'` (Personnalisé) si l'état ne correspond à aucun. */
export function currentFxPreset(): FxPreset | 'custom' {
  return detectFxPreset(currentFxValues(), prefersReducedMotion());
}

/** Applique un préréglage : « Normal » efface les choix (retour aux valeurs d'origine), les autres écrivent chaque option. */
export function applyFxPreset(preset: FxPreset): void {
  if (preset === 'normal') {
    resetFx();
    return;
  }
  const values = fxPresetValues(preset, prefersReducedMotion());
  for (const f of FX_FEATURES) saveFx(f.id as FxId, values[f.id]);
  applyFx();
}

/** Section « Niveau des effets » : trois préréglages ; « Personnalisé » quand une option a été changée à la main. `onChange` : l'écran se redessine. */
export function fxLevelSection(onChange: () => void): HTMLElement {
  const current = currentFxPreset();
  return h(
    'section',
    { class: 'paper-card fx-level' },
    h('h2', { class: 'section-title' }, 'Niveau des effets'),
    h('p', { class: 'muted small' }, 'Règle d’un coup toutes les animations et tous les effets. Ils restent sur ce téléphone. Le détail se règle plus bas.'),
    h(
      'div',
      { class: 'fx-level-list', role: 'radiogroup', 'aria-label': 'Niveau des effets' },
      ...FX_PRESETS.map((p) =>
        h(
          'button',
          {
            class: `fx-level-btn${p.id === current ? ' active' : ''}`,
            type: 'button',
            role: 'radio',
            'aria-checked': p.id === current ? 'true' : 'false',
            onclick: () => {
              applyFxPreset(p.id);
              onChange();
            },
          },
          h('strong', null, p.label),
          h('small', null, p.help),
        ),
      ),
    ),
    current === 'custom' ? h('p', { class: 'fx-custom small', role: 'status' }, h('span', { class: 'tag tag-muted' }, 'Personnalisé'), ' Tu as changé au moins une option à la main.') : null,
  );
}

export function fxSection(onChange?: () => void): HTMLElement {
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
        onChange?.();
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
    onChange?.();
  };

  return h(
    'section',
    { class: 'paper-card fx-settings' },
    h('h2', { class: 'section-title' }, 'Effets et animations'),
    h('p', { class: 'muted small' }, 'Allume ou éteins chaque effet. Ces choix restent sur ce téléphone : les autres joueurs ne sont pas touchés. Éteins le flou et les animations si le jeu rame. Si ton téléphone demande de réduire les animations, les plus marquées sont éteintes au départ.'),
    ...FX_CATEGORIES.flatMap((cat) => [h('h3', { class: 'fx-group' }, cat), ...FX_FEATURES.filter((f) => f.category === cat).map(row)]),
    h('button', { class: 'btn btn-ghost fx-reset', type: 'button', onclick: reset }, 'Revenir aux valeurs par défaut'),
  );
}
