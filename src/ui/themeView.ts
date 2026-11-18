/** Section « Thème » des Réglages : vignettes cliquables, le thème s'applique tout de suite. */

import type { Part } from '../engine';
import { drawParts } from './boardView';
import { h, s } from './dom';
import { saveThemeChoice, themeChoice } from './storage';
import { AUTO_DARK, AUTO_LIGHT, THEMES, applyTheme, type ThemeChoice, type ThemeId } from './themes';

const P = (r: number, c: number, corner?: Part['corner']): Part => (corner ? { r, c, corner } : { r, c });

/** Mini grille de 6 x 6 cases avec trois pièces et un laser, dessinée avec les couleurs du thème `id`. */
export function themeThumb(id: ThemeId): HTMLElement {
  const grid = Array.from({ length: 5 }, (_, i) => `M${(i + 1) * 10} 0v60M0 ${(i + 1) * 10}h60`).join('');
  const board = s(
    'g',
    { transform: 'translate(3 3) scale(0.9)' },
    s('rect', { x: 0, y: 0, width: 60, height: 60, class: 'theme-thumb-paper' }),
    s('path', { d: grid, class: 'gridlines' }),
    s('rect', { x: 0, y: 0, width: 60, height: 60, class: 'gridframe' }),
    drawParts([P(1, 3), P(1, 4)], 'bleu', 'normal', 0, 0),
    drawParts([P(4, 1)], 'rouge', 'normal', 0, 0),
    drawParts([P(3, 4, 'NW')], 'mauve', 'normal', 0, 0),
    s('polyline', { points: '0,15 30,15', class: 'laser' }),
    s('circle', { cx: 0, cy: 15, r: 1, class: 'laser-dot' }),
    s('polyline', { points: '0,45 10,45', class: 'laser' }),
    s('circle', { cx: 0, cy: 45, r: 1, class: 'laser-dot' }),
  );
  const svg = s('svg', { viewBox: '0 0 60 60', class: 'theme-thumb-svg', 'aria-hidden': 'true' }, s('rect', { x: 0, y: 0, width: 60, height: 60, class: 'theme-thumb-table' }), board);
  return h('span', { class: 'theme-thumb', 'data-theme-preview': id }, svg);
}

export function themeSection(): HTMLElement {
  let choice: ThemeChoice = themeChoice();
  const options: { value: ThemeChoice; el: HTMLElement }[] = [];

  const select = (value: ThemeChoice) => {
    choice = value;
    saveThemeChoice(value);
    applyTheme(value);
    for (const o of options) o.el.setAttribute('aria-checked', String(o.value === choice));
  };

  const option = (value: ThemeChoice, className: string, thumbs: HTMLElement[], name: string, desc: string): HTMLElement => {
    const el = h(
      'button',
      { class: `theme-opt ${className}`, role: 'radio', 'aria-checked': String(value === choice), onclick: () => select(value) },
      h('span', { class: 'theme-thumbs' }, ...thumbs),
      h('span', { class: 'theme-label' }, h('strong', null, name), h('small', null, desc)),
      h('span', { class: 'radio', 'aria-hidden': 'true' }),
    );
    options.push({ value, el });
    return el;
  };

  const auto = option('auto', 'theme-auto', [themeThumb(AUTO_LIGHT), themeThumb(AUTO_DARK)], 'Automatique', 'Suit le mode clair ou sombre du téléphone : Papier en clair, Nuit en sombre.');

  return h(
    'section',
    { class: 'paper-card theme-settings' },
    h('h2', { class: 'section-title' }, 'Thème'),
    h('p', { class: 'muted small' }, 'L’apparence de l’app sur ce téléphone. Les couleurs des pièces gardent leur nom (rouge, bleu…) : seul leur rendu s’adapte au thème. Chaque joueur choisit le sien.'),
    h('div', { class: 'theme-grid', role: 'radiogroup', 'aria-label': 'Thème' }, auto, ...THEMES.map((t) => option(t.id, '', [themeThumb(t.id)], t.name, t.desc))),
  );
}
