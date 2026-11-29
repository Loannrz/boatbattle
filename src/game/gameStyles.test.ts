import { describe, expect, it } from 'vitest';
import { FX_FEATURES } from '../config/features';
import { detectFxPreset, fxPresetValues } from '../config/fxPresets';
import { DEFAULT_SET } from '../config/pieces';
import { SPELL_IDS } from '../engine';
import { DEFAULT_MODE, MODES } from '../engine/modes';
import {
  KEY_ACTIVE_STYLE,
  KEY_STYLES,
  LEGACY_KEYS,
  MAX_STYLE_NAME,
  activeStyle,
  applyStyle,
  captureActiveStyle,
  cleanName,
  cleanStyle,
  createStyle,
  deleteStyle,
  duplicateStyle,
  loadStyles,
  moveStyle,
  renameStyle,
  storeEnv,
  styleSummary,
  updateStyle,
  useStyle,
} from './gameStyles';
import type { KeyValueStore } from './session';

function fakeStore(initial: Record<string, string> = {}): KeyValueStore & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

const names = (s: KeyValueStore) => loadStyles(s).styles.map((x) => x.name);

describe('migration depuis les anciennes clés', () => {
  it('premier lancement : « Mon style » reprend les réglages actuels, suivi des styles de départ', () => {
    const s = fakeStore({
      [LEGACY_KEYS.mode]: 'race3',
      [LEGACY_KEYS.turnLimit]: '60',
      [LEGACY_KEYS.seats]: '3',
      [LEGACY_KEYS.spells]: JSON.stringify({ enabled: true, everyTurns: 4, onSink: false, pool: ['front'] }),
    });
    const state = loadStyles(s);
    const mine = state.styles[0];
    expect(mine.name).toBe('Mon style');
    expect(state.activeId).toBe(mine.id);
    expect(mine).toMatchObject({ mode: 'race3', turnLimit: 60, seats: 3, setId: DEFAULT_SET.id });
    expect(mine.spells).toMatchObject({ enabled: true, everyTurns: 4, onSink: false });
    expect(mine.spells.pool).toContain('front');
    expect(names(s)).toEqual(['Mon style', 'Classique', 'Pluie de sorts', 'Partie express']);
    expect(s.getItem(KEY_STYLES)).not.toBeNull(); // enregistré
    expect(s.getItem(KEY_ACTIVE_STYLE)).toBe(mine.id);
  });

  it('la migration ne change aucune valeur des anciennes clés lues, et ne se refait pas', () => {
    const s = fakeStore({ [LEGACY_KEYS.turnLimit]: '90' });
    const first = loadStyles(s);
    const again = loadStyles(s);
    expect(again.styles.map((x) => x.id)).toEqual(first.styles.map((x) => x.id));
    expect(s.getItem(LEGACY_KEYS.turnLimit)).toBe('90');
  });

  it('réglages anciens absents ou abîmés : valeurs par défaut', () => {
    const s = fakeStore({ [LEGACY_KEYS.mode]: 'inconnu', [LEGACY_KEYS.spells]: '{pas du json', [LEGACY_KEYS.turnLimit]: 'abc', [LEGACY_KEYS.seats]: '9' });
    expect(loadStyles(s).styles[0]).toMatchObject({ mode: DEFAULT_MODE, turnLimit: 0, seats: 4 });
  });

  it('styles de départ : Pluie de sorts active les sorts, Partie express a un chrono de 30 s', () => {
    const [, , rain, express] = loadStyles(fakeStore()).styles;
    expect(rain.spells.enabled).toBe(true);
    expect(express.turnLimit).toBe(30);
  });
});

describe('nettoyage à la lecture', () => {
  it('mode inconnu : Standard ; jeu absent : jeu par défaut ; bornes ramenées ; nom limité', () => {
    const st = cleanStyle(
      { id: 'a', name: '  x'.repeat(30), mode: 'nimporte', setId: 'jeu-disparu', turnLimit: 7000, seats: 1, spells: { enabled: true, everyTurns: 999, onSink: true, pool: ['front', 'zzz', 'front'] } },
      storeEnv(fakeStore()),
      'b',
    );
    expect(st).not.toBeNull();
    expect(st!.mode).toBe(DEFAULT_MODE);
    expect(st!.setId).toBe(DEFAULT_SET.id);
    expect(st!.turnLimit).toBe(120);
    expect(st!.seats).toBe(2);
    expect(st!.spells.everyTurns).toBe(20);
    expect(st!.spells.pool.filter((p) => p === 'front')).toHaveLength(1);
    expect(st!.spells.pool).not.toContain('zzz');
    expect(st!.name.length).toBeLessThanOrEqual(MAX_STYLE_NAME);
  });

  it('nom vide ou absent : « Style »', () => {
    expect(cleanName('   ')).toBe('Style');
    expect(cleanName(undefined)).toBe('Style');
    expect(cleanName(42)).toBe('Style');
  });

  it('liste abîmée : éléments non objets retirés, identifiants en double rendus uniques', () => {
    const s = fakeStore({ [KEY_STYLES]: JSON.stringify([null, 'x', 3, { id: 'a', name: 'Un' }, { id: 'a', name: 'Deux' }]) });
    const list = loadStyles(s).styles;
    expect(list.map((x) => x.name)).toEqual(['Un', 'Deux']);
    expect(new Set(list.map((x) => x.id)).size).toBe(2);
  });

  it('stockage totalement abîmé ou vide : on repart des styles de départ', () => {
    for (const bad of ['{oups', '[]', '{"a":1}', '"texte"']) {
      const s = fakeStore({ [KEY_STYLES]: bad });
      expect(loadStyles(s).styles.length).toBeGreaterThanOrEqual(1);
    }
  });

  it('style actif inconnu : le premier de la liste', () => {
    const s = fakeStore();
    const st = loadStyles(s);
    s.setItem(KEY_ACTIVE_STYLE, 'fantome');
    expect(loadStyles(s).activeId).toBe(st.styles[0].id);
  });

  it('tous les modes du registre sont acceptés', () => {
    for (const m of MODES) expect(cleanStyle({ id: 'a', mode: m.id }, storeEnv(fakeStore()), 'x')!.mode).toBe(m.id);
  });
});

describe('actions', () => {
  it('création : copie du style actif, en fin de liste, sans l’activer', () => {
    const s = fakeStore({ [LEGACY_KEYS.turnLimit]: '30' });
    const before = loadStyles(s);
    const { state, created } = createStyle(s, 'Mon test');
    expect(state.styles).toHaveLength(before.styles.length + 1);
    expect(state.styles.at(-1)!.id).toBe(created.id);
    expect(created.name).toBe('Mon test');
    expect(created.turnLimit).toBe(30);
    expect(state.activeId).toBe(before.activeId);
  });

  it('renommage : nom nettoyé et limité', () => {
    const s = fakeStore();
    const id = loadStyles(s).styles[1].id;
    renameStyle(s, id, 'Un nom beaucoup beaucoup trop long pour tenir');
    expect(loadStyles(s).styles[1].name.length).toBeLessThanOrEqual(MAX_STYLE_NAME);
    renameStyle(s, id, '   ');
    expect(loadStyles(s).styles[1].name).toBe('Style');
  });

  it('duplication : juste après l’original, nom « (copie) » de 24 caractères au plus, identifiant neuf', () => {
    const s = fakeStore();
    const first = loadStyles(s).styles[0];
    const { state, created } = duplicateStyle(s, first.id);
    expect(state.styles[1].id).toBe(created!.id);
    expect(created!.id).not.toBe(first.id);
    expect(created!.name).toBe('Mon style (copie)');
    renameStyle(s, first.id, 'a'.repeat(30));
    const long = duplicateStyle(s, first.id).created!;
    expect(long.name.length).toBeLessThanOrEqual(MAX_STYLE_NAME);
    expect(long.name.endsWith('(copie)')).toBe(true);
    expect(duplicateStyle(s, 'inconnu').created).toBeNull();
  });

  it('suppression : jamais en dessous d’un style', () => {
    const s = fakeStore();
    let state = loadStyles(s);
    for (const st of [...state.styles]) state = deleteStyle(s, st.id);
    expect(state.styles).toHaveLength(1);
    expect(deleteStyle(s, state.styles[0].id).styles).toHaveLength(1);
  });

  it('suppression du style actif : un autre devient actif, et ses valeurs sont appliquées', () => {
    const s = fakeStore();
    const state = loadStyles(s);
    const express = state.styles[3];
    useStyle(s, express.id);
    expect(s.getItem(LEGACY_KEYS.turnLimit)).toBe('30');
    const next = deleteStyle(s, express.id);
    expect(next.styles.some((x) => x.id === express.id)).toBe(false);
    expect(next.activeId).not.toBe(express.id);
    expect(next.styles.some((x) => x.id === next.activeId)).toBe(true);
    expect(s.getItem(KEY_ACTIVE_STYLE)).toBe(next.activeId);
    expect(s.getItem(LEGACY_KEYS.turnLimit)).toBe(String(activeStyle(next).turnLimit));
  });

  it('suppression d’un style non actif : l’actif ne change pas', () => {
    const s = fakeStore();
    const state = loadStyles(s);
    expect(deleteStyle(s, state.styles[2].id).activeId).toBe(state.activeId);
  });

  it('déplacement : monter, descendre, et arrêt aux bornes', () => {
    const s = fakeStore();
    const [a, b, c, d] = loadStyles(s).styles.map((x) => x.id);
    expect(moveStyle(s, c, -1).styles.map((x) => x.id)).toEqual([a, c, b, d]);
    expect(moveStyle(s, c, 1).styles.map((x) => x.id)).toEqual([a, b, c, d]);
    expect(moveStyle(s, a, -1).styles.map((x) => x.id)).toEqual([a, b, c, d]); // déjà en haut
    expect(moveStyle(s, d, 1).styles.map((x) => x.id)).toEqual([a, b, c, d]); // déjà en bas
    expect(moveStyle(s, 'inconnu', 1).styles.map((x) => x.id)).toEqual([a, b, c, d]);
    expect(moveStyle(s, d, -1).styles.map((x) => x.id)).toEqual([a, b, d, c]);
    expect(loadStyles(s).styles.map((x) => x.id)).toEqual([a, b, d, c]); // enregistré
  });

  it('modification du style actif : valeurs réécrites dans les clés ; style non actif : clés intactes', () => {
    const s = fakeStore();
    const state = loadStyles(s);
    updateStyle(s, state.activeId, { turnLimit: 90, mode: 'rain' });
    expect(s.getItem(LEGACY_KEYS.turnLimit)).toBe('90');
    expect(s.getItem(LEGACY_KEYS.mode)).toBe('rain');
    updateStyle(s, state.styles[1].id, { turnLimit: 30 });
    expect(s.getItem(LEGACY_KEYS.turnLimit)).toBe('90');
  });
});

describe('application', () => {
  it('« Utiliser » écrit mode, sorts, chrono, jeu de pièces et places dans les clés existantes', () => {
    const s = fakeStore();
    const state = loadStyles(s);
    const id = state.styles[2].id; // Pluie de sorts
    updateStyle(s, id, { turnLimit: 60, seats: 4 });
    const next = useStyle(s, id);
    expect(next.activeId).toBe(id);
    expect(s.getItem(KEY_ACTIVE_STYLE)).toBe(id);
    expect(s.getItem(LEGACY_KEYS.mode)).toBe('rain');
    expect(s.getItem(LEGACY_KEYS.turnLimit)).toBe('60');
    expect(s.getItem(LEGACY_KEYS.seats)).toBe('4');
    expect(s.getItem(LEGACY_KEYS.set)).toBe(DEFAULT_SET.id);
    const cfg = JSON.parse(s.getItem(LEGACY_KEYS.spells)!);
    expect(cfg).toMatchObject({ enabled: true, everyTurns: 2, onSink: true });
    expect(cfg.pool).toEqual(SPELL_IDS);
    expect(cfg.known).toEqual(SPELL_IDS);
  });

  it('identifiant inconnu : rien ne change', () => {
    const s = fakeStore();
    const before = loadStyles(s);
    const after = useStyle(s, 'fantome');
    expect(after.activeId).toBe(before.activeId);
    expect(s.getItem(LEGACY_KEYS.mode)).toBeNull();
  });

  it('applyStyle seul écrit les cinq clés', () => {
    const s = fakeStore();
    applyStyle(s, loadStyles(s).styles[3]);
    for (const k of [LEGACY_KEYS.mode, LEGACY_KEYS.spells, LEGACY_KEYS.turnLimit, LEGACY_KEYS.set, LEGACY_KEYS.seats]) expect(s.getItem(k), k).not.toBeNull();
  });
});

describe('réglages changés à la création d’une partie', () => {
  it('sont recopiés dans le style actif, et seulement dans lui', () => {
    const st = fakeStore();
    const before = loadStyles(st);
    const active = activeStyle(before);
    const other = before.styles.find((x) => x.id !== active.id)!;
    st.setItem(LEGACY_KEYS.mode, 'race3');
    st.setItem(LEGACY_KEYS.turnLimit, '60');
    st.setItem(LEGACY_KEYS.seats, '3');
    const after = captureActiveStyle(st);
    const a = after.styles.find((x) => x.id === active.id)!;
    expect(a.mode).toBe('race3');
    expect(a.turnLimit).toBe(60);
    expect(a.seats).toBe(3);
    expect(a.name).toBe(active.name);
    expect(after.styles.find((x) => x.id === other.id)).toEqual(other);
    // et le style relu redonne les mêmes clés
    expect(st.getItem(LEGACY_KEYS.mode)).toBe('race3');
    expect(loadStyles(st).activeId).toBe(active.id);
  });

  it('nettoie une valeur abîmée au lieu de la recopier', () => {
    const st = fakeStore();
    loadStyles(st);
    st.setItem(LEGACY_KEYS.mode, 'mode-inconnu');
    st.setItem(LEGACY_KEYS.turnLimit, '-5');
    const a = activeStyle(captureActiveStyle(st));
    expect(MODES.some((m) => m.id === a.mode)).toBe(true);
    expect(a.turnLimit).toBeGreaterThanOrEqual(0);
  });
});

describe('résumé', () => {
  it('une ligne : mode, grille, sorts, chrono, joueurs', () => {
    const s = fakeStore();
    const env = storeEnv(s);
    const [mine, , rain, express] = loadStyles(s).styles;
    expect(styleSummary(mine, env)).toBe('Standard · 10×10 · sans sort · sans chrono · 2 joueurs');
    expect(styleSummary(rain, env)).toContain(`${SPELL_IDS.length} sorts`);
    expect(styleSummary(express, env)).toContain('chrono 30 s');
    expect(styleSummary({ ...mine, seats: 4, spells: { ...mine.spells, enabled: true, pool: ['front'] } }, env)).toContain('1 sort · ');
  });
});

describe('niveaux d’effets', () => {
  const all = (v: Record<string, boolean>, want: boolean) => FX_FEATURES.every((f) => v[f.id] === want);

  it('Complet : tout est allumé, sons compris', () => {
    const v = fxPresetValues('full');
    expect(all(v, true)).toBe(true);
    expect(v.sounds).toBe(true);
  });

  it('Normal : valeurs par défaut du registre (sons éteints) ; avec « réduire les animations », les animations lourdes sont éteintes', () => {
    const v = fxPresetValues('normal');
    for (const f of FX_FEATURES) expect(v[f.id], f.id).toBe(f.defaultOn);
    const reduced = fxPresetValues('normal', true);
    for (const f of FX_FEATURES) expect(reduced[f.id], f.id).toBe('motion' in f && f.motion ? false : f.defaultOn);
  });

  it('Économie : animations lourdes, flou, relief et fond animé éteints ; le reste comme Normal', () => {
    const v = fxPresetValues('economy');
    const off = ['laser-draw', 'sink-shards', 'screen-shake', 'confetti', 'turn-pulse', 'glass-blur', 'piece-relief', 'home-scene'];
    for (const id of off) expect(v[id], id).toBe(false);
    for (const f of FX_FEATURES) if (!off.includes(f.id)) expect(v[f.id], f.id).toBe(f.defaultOn);
    for (const f of FX_FEATURES) if ('motion' in f && f.motion) expect(v[f.id], f.id).toBe(false);
  });

  it('détection : chaque préréglage se reconnaît, un changement à la main donne « custom »', () => {
    expect(detectFxPreset(fxPresetValues('full'))).toBe('full');
    expect(detectFxPreset(fxPresetValues('normal'))).toBe('normal');
    expect(detectFxPreset(fxPresetValues('economy'))).toBe('economy');
    for (const p of ['full', 'normal', 'economy'] as const) {
      const v = { ...fxPresetValues(p), 'grid-coords': !fxPresetValues(p)['grid-coords'] };
      expect(detectFxPreset(v), p).toBe('custom');
    }
    expect(detectFxPreset(fxPresetValues('normal', true), true)).toBe('normal');
  });

  it('les trois préréglages sont distincts', () => {
    const s = new Set(['full', 'normal', 'economy'].map((p) => JSON.stringify(fxPresetValues(p as 'full'))));
    expect(s.size).toBe(3);
  });
});
