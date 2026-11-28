/**
 * Petits composants partagés par les écrans Profil, Avatar et Succès (DOM, sans framework).
 */

import './profile.css';
import { h, icon } from './dom';
import { ICONS } from './icons';
import { GLYPHS } from './badgeSvg';

/** Icônes propres au profil (24 × 24, trait). */
export const PI = {
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-7 8-7s8 3 8 7"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5"/><path d="M5 20h14"/>',
  upload: '<path d="M12 15V3M7 8l5-5 5 5"/><path d="M5 20h14"/>',
  trophy: GLYPHS.trophy,
  dice: ICONS.dice,
  share: ICONS.share,
  check: ICONS.check,
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13 7l4 4"/>',
} as const;

/** Élément qui contient une chaîne SVG (déjà échappée par les fonctions de dessin). */
export function svgBox(svg: string, className = ''): HTMLElement {
  return h('span', { class: className, html: svg });
}

export const fmt = (n: number): string => n.toLocaleString('fr-FR');

/** Date courte, en français. */
export function dateShort(t: number): string {
  try {
    return new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
  } catch {
    return '';
  }
}

export const plural = (n: number, one: string, many: string): string => `${fmt(n)} ${n > 1 ? many : one}`;

export interface ChoiceItem {
  id: string;
  label: string;
  /** Contenu visuel du bouton (chaîne SVG ou élément). */
  visual: () => string;
  /** Verrouillé : visible, grisé ; un appui explique comment le débloquer. */
  locked?: boolean;
  /** Texte secondaire (par exemple le succès qui débloque). */
  hint?: string;
}

export interface ChoiceGrid {
  el: HTMLElement;
  /** Met à jour la sélection et les visuels SANS recréer les boutons (le focus clavier est conservé). */
  update(current: string): void;
  /** Rafraîchit seulement les visuels (par exemple après un changement d'avatar). */
  refresh(): void;
}

/**
 * Rangée de choix : boutons exclusifs (aria-pressed) avec miniature et libellé.
 * `onPick` est appelé pour un choix déverrouillé ; `onLocked` pour un choix verrouillé.
 */
export function choiceGrid(opts: { label: string; items: ChoiceItem[]; current: string; className?: string; showLabels?: boolean; onPick: (id: string) => void; onLocked?: (item: ChoiceItem) => void }): ChoiceGrid {
  const buttons = new Map<string, HTMLButtonElement>();
  const visuals = new Map<string, HTMLElement>();
  const mk = (it: ChoiceItem) => {
    const vis = h('span', { class: 'choice-visual', html: it.visual() });
    visuals.set(it.id, vis);
    const btn = h(
      'button',
      {
        type: 'button',
        class: `choice${it.locked ? ' is-locked' : ''}${opts.showLabels === false ? ' no-label' : ''}`,
        'aria-pressed': it.id === opts.current ? 'true' : 'false',
        'aria-label': it.locked ? `${it.label}, verrouillé${it.hint ? `. ${it.hint}` : ''}` : it.label,
        'aria-disabled': it.locked ? 'true' : undefined,
        title: it.label,
        onclick: () => (it.locked ? opts.onLocked?.(it) : opts.onPick(it.id)),
      },
      vis,
      opts.showLabels === false ? null : h('span', { class: 'choice-label' }, it.label),
      it.locked ? h('span', { class: 'choice-lock', 'aria-hidden': 'true' }, icon(PI.lock)) : null,
      it.locked && it.hint ? h('span', { class: 'choice-hint' }, it.hint) : null,
    );
    buttons.set(it.id, btn);
    return btn;
  };
  const el = h('div', { class: `choice-grid ${opts.className ?? ''}`, role: 'group', 'aria-label': opts.label }, ...opts.items.map(mk));
  return {
    el,
    update(current) {
      for (const [id, b] of buttons) b.setAttribute('aria-pressed', id === current ? 'true' : 'false');
    },
    refresh() {
      for (const it of opts.items) {
        const v = visuals.get(it.id);
        if (v) v.innerHTML = it.visual();
      }
    },
  };
}

/** Barre de progression accessible. */
export function progressBar(ratio: number, label: string, className = 'pf-xp'): HTMLElement {
  const pct = Math.round(Math.max(0, Math.min(1, ratio)) * 100);
  return h(
    'div',
    { class: className, role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': pct, 'aria-label': label },
    h('span', { class: `${className}-fill`, style: { transform: `scaleX(${pct / 100})` } }),
  );
}
