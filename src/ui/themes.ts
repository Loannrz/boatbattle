/**
 * Thèmes visuels. Les valeurs des variables CSS sont dans `themes.css` (une section par thème) ;
 * ce fichier connaît la liste des thèmes, la liste des variables obligatoires et applique le choix.
 *
 * Les couleurs des PIÈCES (palette de `src/config/pieces.ts`) sont des données de jeu :
 * un thème ne change que leur rendu, via `--piece-<couleur>`, jamais leur nom ni la palette.
 */

import { COLOR_IDS } from '../config/pieces';

export const THEME_IDS = ['arene', 'papier', 'nuit', 'neon', 'ardoise', 'ocean', 'contraste'] as const;
export type ThemeId = (typeof THEME_IDS)[number];
/** Choix enregistré : un thème précis, ou « auto » (suit le mode clair ou sombre du système). */
export type ThemeChoice = ThemeId | 'auto';

export const DEFAULT_THEME: ThemeId = 'arene';
/** Thèmes choisis par « Automatique ». */
export const AUTO_LIGHT: ThemeId = 'papier';
export const AUTO_DARK: ThemeId = 'nuit';

/** Clé de stockage (aussi lue par le petit script de index.html, qui évite le flash au démarrage). */
export const THEME_STORAGE_KEY = 'bb.theme';

export interface ThemeInfo {
  id: ThemeId;
  name: string;
  desc: string;
  /** Couleur de la barre du navigateur (meta theme-color) : la barre du haut du thème. */
  themeColor: string;
  dark: boolean;
}

export const THEMES: readonly ThemeInfo[] = [
  { id: 'arene', name: 'Arène', desc: 'Bleu royal vif, or et relief, façon jeu de stratégie.', themeColor: '#1A3FA8', dark: true },
  { id: 'papier', name: 'Papier', desc: 'Feuille crème, crayon et fil rouge.', themeColor: '#F3EEE3', dark: false },
  { id: 'nuit', name: 'Nuit', desc: 'Sombre et doux pour les yeux.', themeColor: '#161B26', dark: true },
  { id: 'neon', name: 'Néon', desc: 'Fond noir, traits et laser lumineux.', themeColor: '#090B16', dark: true },
  { id: 'ardoise', name: 'Ardoise', desc: 'Tableau noir et traits de craie.', themeColor: '#232B29', dark: true },
  { id: 'ocean', name: 'Océan', desc: 'Bleus profonds, ambiance marine.', themeColor: '#0A2238', dark: true },
  { id: 'contraste', name: 'Contraste élevé', desc: 'Noir et blanc francs, traits épais.', themeColor: '#FFFFFF', dark: false },
];

/** Variables que chaque thème doit définir dans `themes.css`. */
export const THEME_TOKENS: readonly string[] = [
  // surfaces, texte, bordures
  'table', 'paper', 'paper-2', 'paper-3', 'ink', 'graphite', 'muted', 'on-graphite', 'line', 'line-strong',
  // accent et états
  'accent', 'on-accent', 'accent-soft', 'thread', 'thread-soft', 'ok', 'ok-soft', 'ok-faint', 'warn', 'warn-faint',
  'danger', 'danger-soft', 'danger-faint', 'on-danger', 'focus', 'focus-width',
  // ombres, voile, grain
  'shadow-sm', 'shadow-md', 'shadow-lg', 'shadow-ink', 'scrim', 'grain',
  // grille, laser, traits des pièces
  'grid-line', 'grid-opacity', 'grid-width', 'frame-line', 'frame-opacity', 'frame-width',
  'laser-width', 'laser-filter', 'edge-width', 'edge-tone', 'edge-keep', 'mirror-keep',
  'piece-letter', 'on-piece', 'cell-border',
  // rendu des couleurs de pièces (une variable par couleur du jeu)
  ...COLOR_IDS.map((id) => `piece-${id}`),
  // sorts, étiquettes, bandeaux, notifications
  'spell', 'on-spell', 'spell-ink', 'on-spell-ink', 'spell-fill', 'spell-faint', 'spell-wash', 'spell-halo', 'spell-active',
  // pièces blindées (trait de la plaque et liseré)
  'armor-ink', 'armor-light',
  'tag-multi', 'tag-mode', 'on-tag', 'banner-warn', 'toast-bg', 'toast-ink',
  // relief : contour épais, reflet, ombre basse, or, ruban, plateau, barre de titre
  'outline', 'gloss', 'bevel-lo', 'lip', 'gold', 'gold-hi', 'gold-lo', 'on-gold', 'ribbon', 'ribbon-lo', 'on-ribbon', 'board', 'board-2', 'bar-a', 'bar-b', 'on-bar',
];

/** Valeur enregistrée inconnue ou absente : Arène. */
export function sanitizeThemeChoice(value: unknown): ThemeChoice {
  if (value === 'auto') return 'auto';
  return typeof value === 'string' && (THEME_IDS as readonly string[]).includes(value) ? (value as ThemeId) : DEFAULT_THEME;
}

export function resolveTheme(choice: ThemeChoice, prefersDark: boolean): ThemeId {
  if (choice === 'auto') return prefersDark ? AUTO_DARK : AUTO_LIGHT;
  return choice;
}

export function themeInfo(id: ThemeId): ThemeInfo {
  return THEMES.find((t) => t.id === id) ?? THEMES[0];
}

/**
 * Couleur d'une pièce à afficher : la variable du thème, avec la couleur d'origine du jeu en secours.
 * À utiliser pour tout aplat de couleur de pièce (pastilles, légendes…).
 */
export function pieceColorCss(colorId: string, hex: string | undefined): string {
  return `var(--piece-${colorId}, ${hex ?? '#888'})`;
}

// ---------- application ----------

let current: ThemeChoice = DEFAULT_THEME;
let watching = false;

function prefersDark(): boolean {
  try {
    return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;
  } catch {
    return false;
  }
}

function setMeta(name: string, content: string): void {
  const el = document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
  if (el) el.content = content;
}

/** Applique un choix : attribut `data-theme` sur <html>, meta `theme-color` et `color-scheme`. */
export function applyTheme(choice: ThemeChoice): ThemeId {
  current = choice;
  const id = resolveTheme(choice, prefersDark());
  if (typeof document === 'undefined') return id;
  const info = themeInfo(id);
  document.documentElement.setAttribute('data-theme', id);
  setMeta('theme-color', info.themeColor);
  setMeta('color-scheme', info.dark ? 'dark' : 'light');
  if (!watching && typeof matchMedia === 'function') {
    watching = true;
    try {
      matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
        if (current === 'auto') applyTheme('auto');
      });
    } catch {
      /* anciens navigateurs : le choix « automatique » se met à jour au prochain démarrage */
    }
  }
  return id;
}
