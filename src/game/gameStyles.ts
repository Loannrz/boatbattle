/**
 * Styles de partie : des modèles nommés de réglages (mode, sorts, jeu de pièces, chrono, joueurs).
 * Logique pure, sans DOM : le stockage (`KeyValueStore`) est injecté, comme ailleurs.
 *
 * Stockage : `bb.styles` (liste ordonnée) et `bb.activeStyle` (identifiant du style actif). Tout est relu et
 * nettoyé à chaque lecture. Le style actif ÉCRIT ses valeurs dans les clés historiques (`bb.gameMode`,
 * `bb.spellCfg`, `bb.turnLimit`, `bb.activeSet`, `bb.online.seats`) : le reste de l'appli (partie en ligne,
 * robot, téléphone passé, revanche) lit ces clés comme avant. Les styles restent sur ce téléphone.
 *
 * POUR AJOUTER UN RÉGLAGE À UN STYLE : l'ajouter à `GameStyle`, à `cleanStyle`, à `applyStyle` et à
 * `styleSummary`, puis à l'éditeur (`src/ui/screens/styles.ts`).
 */

import { BUILTIN_SETS, COLOR_IDS, DEFAULT_SET } from '../config/pieces';
import { DEFAULT_SPELL_CONFIG, SPELL_IDS, catalogFits, cloneSpellConfig, gridSizeOf, pieceSetErrors, sanitizeSpellConfig, withNewSpells, type PieceSet, type SpellConfig } from '../engine';
import { DEFAULT_MODE, isModeId, modeDef, type GameModeId } from '../engine/modes';
import { SEAT_CHOICES } from './lobby';
import type { KeyValueStore } from './session';
import { TURN_LIMITS, turnLimitLabel } from './turnClock';

/** Clés des styles. */
export const KEY_STYLES = 'bb.styles';
export const KEY_ACTIVE_STYLE = 'bb.activeStyle';

/**
 * Clés historiques où le style actif écrit ses valeurs. Mêmes noms que dans `ui/library.ts`,
 * `ui/storage.ts` et `ui/onlineCtl.ts` (qui les lisent) : à garder alignés.
 */
export const LEGACY_KEYS = { mode: 'bb.gameMode', spells: 'bb.spellCfg', turnLimit: 'bb.turnLimit', set: 'bb.activeSet', seats: 'bb.online.seats', sets: 'bb.sets' } as const;

export const MAX_STYLE_NAME = 24;
export const DEFAULT_STYLE_NAME = 'Style';
/** Nombre maximal de styles gardés (protège le stockage d'une liste démesurée). */
export const MAX_STYLES = 50;

export interface GameStyle {
  id: string;
  name: string;
  mode: GameModeId;
  spells: SpellConfig;
  /** Jeu de pièces (fixe aussi la taille de la grille). */
  setId: string;
  /** Chrono par tour en secondes (0 = aucun). */
  turnLimit: number;
  /** Nombre de joueurs des parties en ligne. */
  seats: number;
}

export interface StylesState {
  styles: GameStyle[];
  activeId: string;
}

/** Jeux de pièces utilisables : prédéfinis, et jeux enregistrés qui passent la validation. */
export interface StyleEnv {
  sets: readonly { id: string; name: string; grid: number }[];
}

// ---------- lecture du stockage ----------

function readJson(store: KeyValueStore, key: string): unknown {
  try {
    const raw = store.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/** Jeux de pièces lus de la bibliothèque du téléphone (`bb.sets`) : mêmes règles de validité que `ui/library.ts`. */
export function storeEnv(store: KeyValueStore): StyleEnv {
  const custom = readJson(store, LEGACY_KEYS.sets);
  const list: PieceSet[] = Array.isArray(custom) ? (custom as PieceSet[]).filter((s) => s && typeof s.id === 'string' && Array.isArray(s.entries) && Array.isArray(s.shapes)) : [];
  const valid = list.filter((s) => {
    try {
      return pieceSetErrors(s, COLOR_IDS, (c) => catalogFits(c)).length === 0;
    } catch {
      return false;
    }
  });
  return { sets: [...BUILTIN_SETS, ...valid].map((s) => ({ id: s.id, name: typeof s.name === 'string' ? s.name : s.id, grid: gridSizeOf(s) })) };
}

// ---------- nettoyage ----------

export function cleanName(x: unknown): string {
  const t = typeof x === 'string' ? x.replace(/\s+/g, ' ').trim().slice(0, MAX_STYLE_NAME).trim() : '';
  return t || DEFAULT_STYLE_NAME;
}

const clampInt = (x: unknown, min: number, max: number, fallback: number): number => {
  const n = typeof x === 'number' ? x : Number(x);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback;
};

/** Valeur autorisée la plus proche (liste non vide). */
function nearest(x: unknown, allowed: readonly number[], fallback: number): number {
  const n = typeof x === 'number' ? x : Number(x);
  if (!Number.isFinite(n)) return fallback;
  return allowed.reduce((best, v) => (Math.abs(v - n) < Math.abs(best - n) ? v : best), allowed[0]);
}

/** Réglages de sorts d'un style (ou de `bb.spellCfg`) : valeurs hors bornes ramenées dans les bornes, sorts inconnus retirés, sorts nouveaux activés. */
export function cleanSpells(raw: unknown): SpellConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return cloneSpellConfig(DEFAULT_SPELL_CONFIG);
  const o = raw as Record<string, unknown>;
  const pool = Array.isArray(o.pool) ? [...new Set(o.pool.filter((p): p is string => typeof p === 'string' && SPELL_IDS.includes(p)))] : [...DEFAULT_SPELL_CONFIG.pool];
  const cfg = sanitizeSpellConfig({
    enabled: typeof o.enabled === 'boolean' ? o.enabled : DEFAULT_SPELL_CONFIG.enabled,
    everyTurns: clampInt(o.everyTurns, 0, 20, DEFAULT_SPELL_CONFIG.everyTurns),
    onSink: typeof o.onSink === 'boolean' ? o.onSink : DEFAULT_SPELL_CONFIG.onSink,
    pool,
  });
  return cfg ? withNewSpells(cfg, o.known) : cloneSpellConfig(DEFAULT_SPELL_CONFIG);
}

/** Style relu : forme vérifiée, valeurs ramenées dans les bornes. `null` si ce n'est même pas un objet. */
export function cleanStyle(raw: unknown, env: StyleEnv, fallbackId: string): GameStyle | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const setId = typeof o.setId === 'string' && env.sets.some((s) => s.id === o.setId) ? o.setId : DEFAULT_SET.id;
  return {
    id: typeof o.id === 'string' && o.id.length > 0 && o.id.length <= 64 ? o.id : fallbackId,
    name: cleanName(o.name),
    mode: isModeId(o.mode) ? o.mode : DEFAULT_MODE,
    spells: cleanSpells(o.spells),
    setId,
    turnLimit: nearest(o.turnLimit, TURN_LIMITS, 0),
    seats: nearest(o.seats, SEAT_CHOICES, 2),
  };
}

/** Identifiant neuf, absent de `taken`. */
export function newStyleId(taken: readonly string[] = []): string {
  let id: string;
  do id = `style-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  while (taken.includes(id));
  return id;
}

function cleanList(raw: unknown, env: StyleEnv): GameStyle[] {
  if (!Array.isArray(raw)) return [];
  const out: GameStyle[] = [];
  for (const item of raw.slice(0, MAX_STYLES)) {
    const taken = out.map((s) => s.id);
    const st = cleanStyle(item, env, newStyleId(taken));
    if (!st) continue;
    if (taken.includes(st.id)) st.id = newStyleId(taken); // deux styles de même identifiant : le second en reçoit un neuf
    out.push(st);
  }
  return out;
}

// ---------- migration et styles de départ ----------

/** Style fait des réglages actuels (anciennes clés) : un joueur existant ne voit rien changer. */
export function styleFromLegacy(store: KeyValueStore, env: StyleEnv, name = 'Mon style'): GameStyle {
  return (
    cleanStyle(
      {
        name,
        mode: store.getItem(LEGACY_KEYS.mode),
        spells: readJson(store, LEGACY_KEYS.spells),
        setId: store.getItem(LEGACY_KEYS.set),
        turnLimit: Number(store.getItem(LEGACY_KEYS.turnLimit)),
        seats: Number(store.getItem(LEGACY_KEYS.seats)),
      },
      env,
      newStyleId(),
    ) as GameStyle
  );
}

/** Styles proposés au premier lancement, après « Mon style ». */
export function starterStyles(env: StyleEnv, taken: readonly string[] = []): GameStyle[] {
  const small = [...env.sets].filter((s) => s.grid < 10).sort((a, b) => a.grid - b.grid)[0]; // jeu à petite grille, s'il en existe un
  const make = (name: string, patch: Partial<Omit<GameStyle, 'id' | 'name'>>): GameStyle => ({
    id: newStyleId(taken.concat(created)),
    name,
    mode: DEFAULT_MODE,
    spells: cloneSpellConfig(DEFAULT_SPELL_CONFIG),
    setId: DEFAULT_SET.id,
    turnLimit: 0,
    seats: 2,
    ...patch,
  });
  const created: string[] = [];
  const list: GameStyle[] = [];
  const add = (st: GameStyle) => {
    created.push(st.id);
    list.push(st);
  };
  add(make('Classique', {}));
  add(make('Pluie de sorts', { mode: isModeId('rain') ? 'rain' : DEFAULT_MODE, spells: { enabled: true, everyTurns: 2, onSink: true, pool: [...SPELL_IDS] } }));
  add(make('Partie express', { turnLimit: 30, setId: small?.id ?? DEFAULT_SET.id }));
  return list;
}

// ---------- état ----------

function persist(store: KeyValueStore, state: StylesState): void {
  store.setItem(KEY_STYLES, JSON.stringify(state.styles.map((s) => ({ ...s, spells: { ...s.spells, known: [...SPELL_IDS] } }))));
  store.setItem(KEY_ACTIVE_STYLE, state.activeId);
}

/**
 * Styles enregistrés, nettoyés. Au premier lancement (ou si tout est abîmé) : « Mon style » fait des
 * réglages actuels, plus les styles de départ ; l'état créé est enregistré. Il y a toujours au moins un style,
 * et le style actif existe toujours.
 */
export function loadStyles(store: KeyValueStore, env: StyleEnv = storeEnv(store)): StylesState {
  const styles = cleanList(readJson(store, KEY_STYLES), env);
  if (styles.length === 0) {
    const mine = styleFromLegacy(store, env);
    const all = [mine, ...starterStyles(env, [mine.id])];
    const state = { styles: all, activeId: mine.id };
    persist(store, state);
    return state;
  }
  const stored = store.getItem(KEY_ACTIVE_STYLE);
  return { styles, activeId: styles.some((s) => s.id === stored) ? (stored as string) : styles[0].id };
}

export function activeStyle(state: StylesState): GameStyle {
  return state.styles.find((s) => s.id === state.activeId) ?? state.styles[0];
}

/** Écrit les valeurs du style dans les clés historiques lues par le reste de l'appli. */
export function applyStyle(store: KeyValueStore, style: GameStyle): void {
  store.setItem(LEGACY_KEYS.mode, style.mode);
  store.setItem(LEGACY_KEYS.spells, JSON.stringify({ ...style.spells, known: [...SPELL_IDS] }));
  store.setItem(LEGACY_KEYS.turnLimit, String(style.turnLimit));
  store.setItem(LEGACY_KEYS.set, style.setId);
  store.setItem(LEGACY_KEYS.seats, String(style.seats));
}

// ---------- actions (chacune charge, modifie, enregistre et rend le nouvel état) ----------

function commit(store: KeyValueStore, state: StylesState, applyActive = false): StylesState {
  persist(store, state);
  if (applyActive) applyStyle(store, activeStyle(state));
  return state;
}

/** Choisit le style actif et applique ses valeurs. Identifiant inconnu : rien ne change. */
export function useStyle(store: KeyValueStore, id: string, env?: StyleEnv): StylesState {
  const state = loadStyles(store, env);
  if (!state.styles.some((s) => s.id === id)) return state;
  return commit(store, { ...state, activeId: id }, true);
}

/** Nouveau style : copie du style actif, placé en fin de liste (il n'est pas activé). */
export function createStyle(store: KeyValueStore, name?: string, env?: StyleEnv): { state: StylesState; created: GameStyle } {
  const state = loadStyles(store, env);
  const base = activeStyle(state);
  const created: GameStyle = { ...base, spells: cloneSpellConfig(base.spells), id: newStyleId(state.styles.map((s) => s.id)), name: cleanName(name ?? 'Nouveau style') };
  return { state: commit(store, { ...state, styles: [...state.styles, created] }), created };
}

export function renameStyle(store: KeyValueStore, id: string, name: string, env?: StyleEnv): StylesState {
  return updateStyle(store, id, { name: cleanName(name) }, env);
}

/** Modifie des champs d'un style (le résultat est nettoyé). Si c'est le style actif, ses valeurs sont réappliquées. */
export function updateStyle(store: KeyValueStore, id: string, patch: Partial<Omit<GameStyle, 'id'>>, env: StyleEnv = storeEnv(store)): StylesState {
  const state = loadStyles(store, env);
  const styles = state.styles.map((s) => (s.id === id ? (cleanStyle({ ...s, ...patch, id }, env, id) as GameStyle) : s));
  return commit(store, { ...state, styles }, id === state.activeId);
}

/**
 * Recopie dans le style actif les réglages changés ailleurs (écran « Créer une partie » : jeu, mode, sorts,
 * chrono, joueurs). Le style actif et ce qui sert réellement aux parties restent ainsi toujours alignés.
 */
export function captureActiveStyle(store: KeyValueStore, env: StyleEnv = storeEnv(store)): StylesState {
  const state = loadStyles(store, env);
  const cur = activeStyle(state);
  const now = styleFromLegacy(store, env, cur.name);
  return updateStyle(store, cur.id, { mode: now.mode, spells: now.spells, setId: now.setId, turnLimit: now.turnLimit, seats: now.seats }, env);
}

/** Copie un style juste après l'original (« X (copie) », 24 caractères au plus). Elle n'est pas activée. */
export function duplicateStyle(store: KeyValueStore, id: string, env?: StyleEnv): { state: StylesState; created: GameStyle | null } {
  const state = loadStyles(store, env);
  const i = state.styles.findIndex((s) => s.id === id);
  if (i < 0 || state.styles.length >= MAX_STYLES) return { state, created: null };
  const src = state.styles[i];
  const suffix = ' (copie)';
  const created: GameStyle = { ...src, spells: cloneSpellConfig(src.spells), id: newStyleId(state.styles.map((s) => s.id)), name: cleanName(`${src.name.slice(0, MAX_STYLE_NAME - suffix.length)}${suffix}`) };
  const styles = [...state.styles.slice(0, i + 1), created, ...state.styles.slice(i + 1)];
  return { state: commit(store, { ...state, styles }), created };
}

/** Supprime un style. Refusé s'il n'en reste qu'un. Si c'est le style actif, son voisin devient actif (et est appliqué). */
export function deleteStyle(store: KeyValueStore, id: string, env?: StyleEnv): StylesState {
  const state = loadStyles(store, env);
  const i = state.styles.findIndex((s) => s.id === id);
  if (i < 0 || state.styles.length <= 1) return state;
  const styles = state.styles.filter((s) => s.id !== id);
  if (id !== state.activeId) return commit(store, { ...state, styles });
  return commit(store, { styles, activeId: styles[Math.min(i, styles.length - 1)].id }, true);
}

/** Déplace un style de `delta` rangs (-1 : monter, +1 : descendre). Arrêt aux bornes. */
export function moveStyle(store: KeyValueStore, id: string, delta: number, env?: StyleEnv): StylesState {
  const state = loadStyles(store, env);
  const i = state.styles.findIndex((s) => s.id === id);
  const j = Math.max(0, Math.min(state.styles.length - 1, i + delta));
  if (i < 0 || i === j) return state;
  const styles = [...state.styles];
  const [item] = styles.splice(i, 1);
  styles.splice(j, 0, item);
  return commit(store, { ...state, styles });
}

// ---------- résumé ----------

/** Une ligne : mode · grille · sorts · chrono · joueurs. */
export function styleSummary(style: GameStyle, env: StyleEnv): string {
  const set = env.sets.find((s) => s.id === style.setId);
  const grid = set?.grid ?? 10;
  const spells = style.spells.enabled ? `${style.spells.pool.length} sort${style.spells.pool.length > 1 ? 's' : ''}` : 'sans sort';
  const clock = style.turnLimit === 0 ? 'sans chrono' : `chrono ${turnLimitLabel(style.turnLimit).toLowerCase()}`;
  return [modeDef(style.mode).name, `${grid}×${grid}`, spells, clock, `${style.seats} joueurs`].join(' · ');
}
