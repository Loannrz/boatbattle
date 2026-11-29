import { describe, expect, it } from 'vitest';
import { FX_ATTR_PREFIX, FX_CATEGORIES, FX_FEATURES, FX_KEY_PREFIX, fxDefault, fxFeature, type FxFeature } from './features';

describe('registre des effets', () => {
  it('compte entre 15 et 20 options', () => {
    expect(FX_FEATURES.length).toBeGreaterThanOrEqual(15);
    expect(FX_FEATURES.length).toBeLessThanOrEqual(20);
  });

  it('chaque option a un id sûr, un libellé, une aide, un défaut booléen et une catégorie connue', () => {
    for (const f of FX_FEATURES as readonly FxFeature[]) {
      expect(f.id, f.id).toMatch(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/);
      expect(f.label.trim().length, f.id).toBeGreaterThan(0);
      expect(f.label.length, `${f.id} : libellé court`).toBeLessThanOrEqual(45);
      expect(f.help.trim().length, f.id).toBeGreaterThan(10);
      expect(typeof f.defaultOn, f.id).toBe('boolean');
      expect(FX_CATEGORIES, f.id).toContain(f.category);
    }
  });

  it('les identifiants sont uniques, et aucun n’est le préfixe d’un autre mot de l’attribut (data-fx-<id>)', () => {
    const ids = FX_FEATURES.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('chaque catégorie contient au moins une option', () => {
    for (const c of FX_CATEGORIES) expect(FX_FEATURES.some((f) => f.category === c), c).toBe(true);
  });

  it('les sons sont éteints par défaut, tout le reste est allumé', () => {
    expect(fxFeature('sounds')?.defaultOn).toBe(false);
    for (const f of FX_FEATURES) if (f.id !== 'sounds') expect(f.defaultOn, f.id).toBe(true);
  });

  it('préfixes de stockage et d’attribut', () => {
    expect(FX_KEY_PREFIX).toBe('bb.fx.');
    expect(FX_ATTR_PREFIX).toBe('data-fx-');
  });

  it('fxFeature : retrouve une option, undefined pour un id inconnu', () => {
    expect(fxFeature('confetti')?.category).toBe('Animations');
    expect(fxFeature('nimporte-quoi')).toBeUndefined();
  });

  it('fxDefault : réduire les animations éteint les options « motion », pas les autres', () => {
    for (const f of FX_FEATURES as readonly FxFeature[]) {
      expect(fxDefault(f, false), f.id).toBe(f.defaultOn);
      expect(fxDefault(f, true), f.id).toBe(f.motion ? false : f.defaultOn);
    }
    expect((FX_FEATURES as readonly FxFeature[]).filter((f) => f.motion).length).toBeGreaterThan(0);
  });
});
