import type { KeyValueStore } from '../game/session';
import { sanitizeTurnLimit } from '../game/turnClock';
import { THEME_STORAGE_KEY, sanitizeThemeChoice, type ThemeChoice } from './themes';

/** localStorage protégé (navigation privée, quota, stockage bloqué…). */
export const store: KeyValueStore = {
  getItem(k) {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  setItem(k, v) {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* ignoré */
    }
  },
  removeItem(k) {
    try {
      localStorage.removeItem(k);
    } catch {
      /* ignoré */
    }
  },
};

// ---------- chrono par tour ----------

const KEY_TURN_LIMIT = 'bb.turnLimit';

/** Chrono par tour des nouvelles parties, en secondes (0 = désactivé, par défaut). Enregistré sur ce téléphone. */
export function turnLimit(): number {
  return sanitizeTurnLimit(Number(store.getItem(KEY_TURN_LIMIT)));
}

export function saveTurnLimit(seconds: number): void {
  store.setItem(KEY_TURN_LIMIT, String(sanitizeTurnLimit(seconds)));
}

// ---------- réactions émojis ----------

const KEY_EMOTES = 'bb.emotes';

/** Réactions émojis affichées (par défaut) ou masquées. Masquées : on ne voit plus celles des autres et on n'en envoie plus. */
export function emotesEnabled(): boolean {
  return store.getItem(KEY_EMOTES) !== 'off';
}

export function saveEmotesEnabled(on: boolean): void {
  store.setItem(KEY_EMOTES, on ? 'on' : 'off');
}

// ---------- thème visuel ----------

/** Thème choisi (ou « auto »). Valeur absente ou inconnue : Papier. Enregistré sur ce téléphone. */
export function themeChoice(): ThemeChoice {
  return sanitizeThemeChoice(store.getItem(THEME_STORAGE_KEY));
}

export function saveThemeChoice(choice: ThemeChoice): void {
  store.setItem(THEME_STORAGE_KEY, sanitizeThemeChoice(choice));
}
