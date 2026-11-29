import { afterEach, describe, expect, it, vi } from 'vitest';
import { COLORS, COLOR_IDS } from '../config/pieces';
import indexHtml from '../../index.html?raw';
import { themeChoice, saveThemeChoice } from './storage';
import themesCss from './themes.css?raw';
import { DEFAULT_THEME, THEMES, THEME_IDS, THEME_STORAGE_KEY, THEME_TOKENS, pieceColorCss, resolveTheme, sanitizeThemeChoice } from './themes';

const css = themesCss.replace(/\/\*[\s\S]*?\*\//g, '');

/** Variables définies pour un thème : le bloc dont le sélecteur contient data-theme="id". */
function themeVars(id: string): Record<string, string> {
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (let m = re.exec(css); m; m = re.exec(css)) {
    if (!m[1].includes(`data-theme="${id}"`)) continue;
    const vars: Record<string, string> = {};
    for (const d of m[2].matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) vars[d[1]] = d[2].trim();
    return vars;
  }
  throw new Error(`Aucun bloc de thème « ${id} » dans themes.css`);
}

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
const isHex = (v: string | undefined): v is string => !!v && /^#[0-9a-f]{6}$/i.test(v);

describe('thèmes : variables', () => {
  it('liste sept thèmes, Arène par défaut', () => {
    expect(THEME_IDS).toHaveLength(7);
    expect(THEMES.map((t) => t.id)).toEqual([...THEME_IDS]);
    expect(DEFAULT_THEME).toBe('arene');
  });

  for (const id of THEME_IDS) {
    it(`${id} définit toutes les variables requises`, () => {
      const vars = themeVars(id);
      const missing = THEME_TOKENS.filter((t) => !(t in vars) || vars[t] === '');
      expect(missing).toEqual([]);
    });
    it(`${id} ne définit pas de variable inconnue`, () => {
      expect(Object.keys(themeVars(id)).filter((k) => !THEME_TOKENS.includes(k))).toEqual([]);
    });
  }

  it('a une variable de rendu par couleur de pièce, sans changer la palette du jeu', () => {
    for (const id of COLOR_IDS) expect(THEME_TOKENS).toContain(`piece-${id}`);
    // Papier garde exactement les couleurs d'origine du jeu.
    const papier = themeVars('papier');
    for (const id of COLOR_IDS) expect(papier[`piece-${id}`].toLowerCase()).toBe(COLORS[id].hex.toLowerCase());
  });

  it('pieceColorCss garde la couleur du jeu en secours', () => {
    expect(pieceColorCss('rouge', '#C4473A')).toBe('var(--piece-rouge, #C4473A)');
  });
});

describe('thèmes : accessibilité', () => {
  const textPairs: [string, string][] = [
    ['ink', 'table'], ['ink', 'paper'], ['ink', 'paper-2'], ['ink', 'paper-3'],
    ['graphite', 'paper'], ['graphite', 'paper-2'], ['graphite', 'paper-3'],
    ['muted', 'table'], ['muted', 'paper'], ['muted', 'paper-2'], ['muted', 'paper-3'],
    ['accent', 'paper'], ['accent', 'paper-2'], ['on-accent', 'accent'],
    ['ok', 'paper'], ['warn', 'paper'], ['danger', 'paper'], ['danger', 'table'], ['on-danger', 'danger'],
    ['spell-ink', 'paper'], ['on-spell', 'spell'], ['on-spell-ink', 'spell-ink'], ['on-tag', 'tag-multi'], ['on-tag', 'tag-mode'],
    ['toast-ink', 'toast-bg'], ['on-bar', 'bar-a'], ['on-bar', 'bar-b'], ['on-gold', 'gold'], ['on-gold', 'gold-hi'], ['on-gold', 'gold-lo'], ['on-ribbon', 'ribbon'], ['on-ribbon', 'ribbon-lo'], ['ink', 'board'], ['ink', 'board-2'], ['on-graphite', 'graphite'], ['on-graphite', 'thread'], ['ink', 'banner-warn'], ['ink', 'danger-faint'],
  ];
  for (const id of THEME_IDS) {
    it(`${id} : texte d'au moins 4,5:1 sur ses fonds`, () => {
      const v = themeVars(id);
      const low: string[] = [];
      for (const [fg, bg] of textPairs) {
        if (!isHex(v[fg]) || !isHex(v[bg])) continue;
        const ratio = contrast(v[fg], v[bg]);
        if (ratio < 4.5) low.push(`${fg}/${bg} = ${ratio.toFixed(2)}`);
      }
      expect(low).toEqual([]);
    });
    it(`${id} : le focus se voit sur les fonds (3:1)`, () => {
      const v = themeVars(id);
      for (const bg of ['table', 'paper', 'paper-2', 'paper-3']) expect(contrast(v.focus, v[bg])).toBeGreaterThanOrEqual(3);
    });
    it(`${id} : les couleurs de pièces se distinguent du fond et entre elles`, () => {
      const v = themeVars(id);
      const cols = COLOR_IDS.map((c) => v[`piece-${c}`]);
      for (const c of cols) expect(isHex(c)).toBe(true);
      for (const c of cols) expect(contrast(c, v.paper)).toBeGreaterThanOrEqual(1.5);
      expect(new Set(cols.map((c) => c.toLowerCase())).size).toBe(cols.length);
      if (isHex(v['on-piece'])) for (const c of cols) expect(contrast(v['on-piece'], c)).toBeGreaterThanOrEqual(4.5);
    });
  }
});

describe('thème enregistré', () => {
  afterEach(() => vi.unstubAllGlobals());
  const fakeStorage = (initial?: string) => {
    const data = new Map<string, string>(initial === undefined ? [] : [[THEME_STORAGE_KEY, initial]]);
    vi.stubGlobal('localStorage', { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) });
    return data;
  };

  it('valeur inconnue, vide ou absente : Arène', () => {
    for (const bad of ['violet', '', 'AUTO', 'constructor', undefined, null, 3, {}]) expect(sanitizeThemeChoice(bad)).toBe('arene');
    fakeStorage('violet');
    expect(themeChoice()).toBe('arene');
    fakeStorage();
    expect(themeChoice()).toBe('arene');
  });

  it('relit un thème valide ou « auto »', () => {
    for (const id of [...THEME_IDS, 'auto'] as const) {
      fakeStorage(id);
      expect(themeChoice()).toBe(id);
    }
  });

  it('enregistre le choix', () => {
    const data = fakeStorage();
    saveThemeChoice('neon');
    expect(data.get(THEME_STORAGE_KEY)).toBe('neon');
    expect(themeChoice()).toBe('neon');
  });

  it('stockage indisponible : Arène', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('bloqué'); } });
    expect(themeChoice()).toBe('arene');
  });

  it('« automatique » suit le mode du système : Papier en clair, Nuit en sombre', () => {
    expect(resolveTheme('auto', false)).toBe('papier');
    expect(resolveTheme('auto', true)).toBe('nuit');
    expect(resolveTheme('ocean', true)).toBe('ocean');
  });
});

describe('index.html (script anti-flash)', () => {
  it('connaît les mêmes couleurs de barre que THEMES et la même clé de stockage', () => {
    expect(indexHtml).toContain(`'${THEME_STORAGE_KEY}'`);
    const script = /var colors = \{([^}]*)\}/.exec(indexHtml)?.[1] ?? '';
    for (const t of THEMES) expect(script).toContain(`${t.id}: '${t.themeColor}'`);
    expect(indexHtml).toMatch(/dark = \{ arene: 1, nuit: 1, neon: 1, ardoise: 1, ocean: 1 \}/);
  });
});
