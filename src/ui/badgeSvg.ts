/**
 * Badges de succès : médaillon (couleur selon la rareté) et pictogramme. Chaînes SVG pures, sans DOM.
 * Boîte de 64 × 64. Un succès verrouillé est dessiné en gris, sans éclat.
 */

import { ICONS } from './icons';
import type { Glyph, Rarity } from '../game/achievements';

const OUT = '#2b2233';

/** Tracés 24 × 24 (style trait) ; les icônes de l'appli sont réutilisées quand elles existent. */
export const GLYPHS: Record<Glyph, string> = {
  trophy: '<path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3M12 14v4M8 20h8"/>',
  flag: ICONS.flag,
  users: ICONS.users,
  flame: '<path d="M12 3c1 4 5 5 5 10a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-4-1-6 1-9z"/>',
  target: ICONS.laser,
  eye: ICONS.eye,
  fog: '<path d="M6 13a4 4 0 0 1 7-3 4 4 0 0 1 5 3 3 3 0 0 1-1 6H7a3 3 0 0 1-1-6z"/><path d="M4 21h16"/>',
  star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
  ghost: '<path d="M6 20V10a6 6 0 0 1 12 0v10l-3-2-3 2-3-2z"/><path d="M9.5 11h.01M14.5 11h.01"/>',
  robot: ICONS.robot,
  wand: ICONS.wand,
  book: ICONS.book,
  puzzle: '<path d="M10 4a2 2 0 0 1 4 0v2h4v4h-2a2 2 0 0 0 0 4h2v4h-4v-2a2 2 0 0 0-4 0v2H6v-4h2a2 2 0 0 0 0-4H6V6h4z"/>',
  crown: '<path d="M4 18L3 8l5 4 4-7 4 7 5-4-1 10z"/><path d="M5 21h14"/>',
  anchor: '<circle cx="12" cy="5" r="2"/><path d="M12 7v14M8 11h8M5 14a7 7 0 0 0 14 0M5 14H3M19 14h2"/>',
  laser: ICONS.laser,
  wave: '<path d="M2 9q3-4 5 0t5 0t5 0t5 0M2 14q3-4 5 0t5 0t5 0t5 0M2 19q3-4 5 0t5 0t5 0t5 0"/>',
  mode: ICONS.board,
  bolt: '<path d="M13 3L5 14h6l-1 7 8-11h-6z"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4"/>',
  skull: '<path d="M6 12a6 6 0 1 1 12 0v3l-2 1v3H8v-3l-2-1z"/><path d="M9.5 12h.01M14.5 12h.01M11 17v2M13 17v2"/>',
  gem: '<path d="M6 4h12l3 5-9 11L3 9z"/><path d="M3 9h18M9 4l-1 5 4 11M15 4l1 5-4 11"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  sail: '<path d="M12 3v15M12 4l7 12h-7M12 8L6 16h6M4 20h16"/>',
  compass: '<circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/>',
};

interface Palette {
  light: string;
  mid: string;
  dark: string;
  ink: string;
}
const PALETTE: Record<Rarity, Palette> = {
  bronze: { light: '#f3bf8c', mid: '#c9803f', dark: '#8f5226', ink: OUT },
  argent: { light: '#f4f6fa', mid: '#aab2bf', dark: '#6f7889', ink: OUT },
  or: { light: '#ffeb99', mid: '#e5a91f', dark: '#a8730c', ink: OUT },
  legendaire: { light: '#ffd6f2', mid: '#a36bf0', dark: '#5b34b0', ink: '#ffffff' },
};

/** Libellé des teintes de rareté pour l'interface (pastille de texte). */
export const RARITY_COLORS: Record<Rarity, { bg: string; ink: string }> = {
  bronze: { bg: '#f3d3b3', ink: '#5a3213' },
  argent: { bg: '#dfe3ea', ink: '#2f3644' },
  or: { bg: '#fbe59a', ink: '#5a3d00' },
  legendaire: { bg: '#e3d3fb', ink: '#3d1f84' },
};

/** Contenu d'un badge dans une boîte de 64 × 64. */
export function badgeInner(glyph: Glyph, rarity: Rarity, locked: boolean, uid: string): string {
  const id = `${uid}-bg`;
  if (locked) {
    return `<circle cx="32" cy="34" r="27" fill="#d8d3c6" stroke="#8a8476" stroke-width="3"/><circle cx="32" cy="34" r="21" fill="#e9e5da" stroke="#bdb7a8" stroke-width="2"/><g transform="translate(19 21) scale(1.08)" fill="none" stroke="#8a8476" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${GLYPHS[glyph]}</g>`;
  }
  const p = PALETTE[rarity];
  const burst =
    rarity === 'legendaire'
      ? `<g class="fr-spin"><path d="M32 1l4 9 9-4-4 9 9 4-9 4 4 9-9-4-4 9-4-9-9 4 4-9-9-4 9-4-4-9 9 4z" fill="#ffd84d" stroke="${OUT}" stroke-width="2" stroke-linejoin="round" transform="translate(0 2)"/></g>`
      : '';
  return (
    `<defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${p.light}"/><stop offset=".55" stop-color="${p.mid}"/><stop offset="1" stop-color="${p.dark}"/></linearGradient></defs>` +
    burst +
    `<circle cx="32" cy="34" r="27" fill="url(#${id})" stroke="${OUT}" stroke-width="3"/>` +
    `<circle cx="32" cy="34" r="21" fill="${p.mid}" fill-opacity=".35" stroke="${OUT}" stroke-opacity=".55" stroke-width="1.6"/>` +
    `<path d="M16 26a17 17 0 0 1 14-8" fill="none" stroke="#fff" stroke-opacity=".6" stroke-width="3" stroke-linecap="round"/>` +
    `<g transform="translate(19 21) scale(1.08)" fill="none" stroke="${p.ink}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">${GLYPHS[glyph]}</g>`
  );
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

let seq = 0;

export function badgeSvg(glyph: Glyph, rarity: Rarity, opts: { locked?: boolean; size?: number; label?: string | null; className?: string; uid?: string } = {}): string {
  const uid = opts.uid ?? `bd${(seq = (seq + 1) % 1e6).toString(36)}`;
  const size = opts.size ? ` width="${opts.size}" height="${opts.size}"` : '';
  const aria = opts.label ? ` role="img" aria-label="${esc(opts.label)}"` : ' aria-hidden="true" focusable="false"';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"${size} class="badge-art${opts.className ? ` ${esc(opts.className)}` : ''}"${aria}>${badgeInner(glyph, rarity, opts.locked === true, uid)}</svg>`;
}
