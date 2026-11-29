// Le projet n'a pas @types/node : ces trois modules de Node (disponibles sous vitest) sont importés sans leurs types.
// @ts-ignore
import { readFileSync, readdirSync, statSync } from 'node:fs';
// @ts-ignore
import { join } from 'node:path';
// @ts-ignore
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FX_FEATURES, FX_KEY_PREFIX, type FxFeature, type FxId } from '../config/features';
import { applyFx, clearFx, fx, fxAttrValue, fxDefaultOf, fxStored, resetFx, saveFx, setFx } from './fx';

const FEATURES = FX_FEATURES as readonly (FxFeature & { id: FxId })[];

/** Faux localStorage en mémoire. */
function stubStorage(): Map<string, string> {
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) });
  return data;
}

/** Faux élément : garde ses attributs. */
function fakeEl() {
  const attrs = new Map<string, string>();
  return { attrs, setAttribute: (k: string, v: string) => void attrs.set(k, v), removeAttribute: (k: string) => void attrs.delete(k) };
}

/** Faux matchMedia : « réduire les animations » demandé ou non. */
function stubMotion(reduce: boolean) {
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: reduce && q.includes('prefers-reduced-motion'), addEventListener: () => undefined }));
}

afterEach(() => vi.unstubAllGlobals());

describe.each(FEATURES.map((f) => [f.id, f] as const))('option « %s »', (id, f) => {
  const key = (FX_KEY_PREFIX + id) as string;
  const attr = `data-fx-${id}`;

  it('valeur par défaut : celle du registre', () => {
    stubStorage();
    stubMotion(false);
    expect(fxStored(f.id)).toBeNull();
    expect(fx(f.id)).toBe(f.defaultOn);
  });

  it('lit une valeur enregistrée (on / off), la clé est bb.fx.<id>', () => {
    const data = stubStorage();
    stubMotion(false);
    data.set(key, 'on');
    expect(fx(f.id)).toBe(true);
    data.set(key, 'off');
    expect(fx(f.id)).toBe(false);
  });

  it('valeur inconnue : retour au défaut', () => {
    const data = stubStorage();
    stubMotion(false);
    for (const bad of ['', 'oui', 'ON', '1', 'true', 'null']) {
      data.set(key, bad);
      expect(fxStored(f.id), bad).toBeNull();
      expect(fx(f.id), bad).toBe(f.defaultOn);
    }
  });

  it('enregistre puis relit, avec le bon format', () => {
    const data = stubStorage();
    stubMotion(false);
    saveFx(f.id, !f.defaultOn);
    expect(data.get(key)).toBe(f.defaultOn ? 'off' : 'on');
    expect(fx(f.id)).toBe(!f.defaultOn);
    saveFx(f.id, f.defaultOn);
    expect(fx(f.id)).toBe(f.defaultOn);
  });

  it('pose l’attribut quand l’option est éteinte, le retire quand elle est allumée', () => {
    stubStorage();
    stubMotion(false);
    const el = fakeEl();
    saveFx(f.id, false);
    applyFx(el);
    expect(el.attrs.get(attr)).toBe('off');
    saveFx(f.id, true);
    applyFx(el);
    expect(el.attrs.has(attr)).toBe(false);
  });

  it('setFx enregistre et applique tout de suite sur <html>', () => {
    const data = stubStorage();
    stubMotion(false);
    const root = fakeEl();
    vi.stubGlobal('document', { documentElement: root });
    setFx(f.id, false);
    expect(data.get(key)).toBe('off');
    expect(root.attrs.get(attr)).toBe('off');
    setFx(f.id, true);
    expect(root.attrs.has(attr)).toBe(false);
  });

  it('réduire les animations : ' + (f.motion ? 'éteinte par défaut, le joueur peut la rallumer' : 'ne change rien au défaut'), () => {
    const data = stubStorage();
    stubMotion(true);
    expect(fxDefaultOf(f.id)).toBe(f.motion ? false : f.defaultOn);
    expect(fx(f.id)).toBe(f.motion ? false : f.defaultOn);
    const el = fakeEl();
    applyFx(el);
    if (f.motion) {
      expect(el.attrs.get(attr)).toBe('off');
      // rallumée explicitement : active, et marquée « forced » pour lever la coupure globale du CSS
      data.set(key, 'on');
      expect(fx(f.id)).toBe(true);
      applyFx(el);
      expect(el.attrs.get(attr)).toBe('forced');
    } else if (f.defaultOn) {
      expect(el.attrs.has(attr)).toBe(false);
    }
    // sans « réduire les animations », jamais de « forced »
    stubMotion(false);
    data.set(key, 'on');
    expect(fxAttrValue(f.id)).toBeNull();
  });
});

describe('effets : ensemble', () => {
  it('applyFx pose un attribut par option éteinte et aucun autre', () => {
    const data = stubStorage();
    stubMotion(false);
    data.set(FX_KEY_PREFIX + 'confetti', 'off');
    data.set(FX_KEY_PREFIX + 'sounds', 'on');
    const el = fakeEl();
    applyFx(el);
    expect([...el.attrs.keys()]).toEqual(['data-fx-confetti']);
  });

  it('applyFx sans élément ni document : ne plante pas', () => {
    stubStorage();
    expect(() => applyFx()).not.toThrow();
  });

  it('resetFx efface tous les choix et réapplique les défauts (« Revenir aux valeurs par défaut »)', () => {
    const data = stubStorage();
    stubMotion(false);
    const root = fakeEl();
    vi.stubGlobal('document', { documentElement: root });
    for (const f of FEATURES) saveFx(f.id, !f.defaultOn);
    applyFx();
    expect(root.attrs.size).toBe(FEATURES.filter((f) => f.defaultOn).length);
    resetFx();
    expect([...data.keys()].filter((k) => k.startsWith(FX_KEY_PREFIX))).toEqual([]);
    for (const f of FEATURES) expect(fx(f.id), f.id).toBe(f.defaultOn);
    expect(root.attrs.size).toBe(FEATURES.filter((f) => !f.defaultOn).length); // les options éteintes par défaut (sons) gardent leur attribut
  });

  it('clearFx ne touche pas aux autres clés', () => {
    const data = stubStorage();
    data.set('bb.emotes', 'off');
    data.set('bb.theme', 'nuit');
    saveFx('confetti', false);
    clearFx();
    expect(data.get('bb.emotes')).toBe('off');
    expect(data.get('bb.theme')).toBe('nuit');
  });

  it('stockage bloqué : valeurs par défaut, aucune erreur', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('bloqué');
      },
      setItem: () => {
        throw new Error('bloqué');
      },
      removeItem: () => {
        throw new Error('bloqué');
      },
    });
    stubMotion(false);
    for (const f of FEATURES) expect(fx(f.id), f.id).toBe(f.defaultOn);
    expect(() => saveFx('confetti', false)).not.toThrow();
  });

  it('matchMedia absent : pas de réduction des animations', () => {
    stubStorage();
    vi.stubGlobal('matchMedia', undefined);
    for (const f of FEATURES) expect(fx(f.id), f.id).toBe(f.defaultOn);
  });
});

// ---------- chaque option du registre fait vraiment quelque chose ----------

/** Tous les fichiers .ts (hors tests) et .css de `src/`, lus sur le disque (le plugin CSS de vitest vide les .css importés). */
function walk(dir: string): [string, string][] {
  const out: [string, string][] = [];
  for (const name of readdirSync(dir) as string[]) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if ((name.endsWith('.ts') && !name.endsWith('.test.ts') && !name.endsWith('.d.ts')) || name.endsWith('.css')) out.push([full, readFileSync(full, 'utf8')]);
  }
  return out;
}
const sources = walk(fileURLToPath(new URL('..', import.meta.url)));
const cssFiles = sources.filter(([p]) => p.endsWith('.css'));
const codeFiles = sources.filter(([p]) => p.endsWith('.ts') && !p.endsWith(join('config', 'features.ts')));

/** Sélecteur CSS `data-fx-<id>` (sans commentaires), ou appel `fx('<id>')` dans le code. */
function usedBy(id: string, css: readonly (readonly [string, string])[], code: readonly (readonly [string, string])[]): string[] {
  const out: string[] = [];
  const sel = new RegExp(`data-fx-${id}(?![\\w-])`);
  const call = new RegExp(`\\bfx\\(\\s*['"]${id}['"]`);
  for (const [p, text] of css) if (sel.test(text.replace(/\/\*[\s\S]*?\*\//g, ''))) out.push(p);
  for (const [p, text] of code) if (call.test(text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, ''))) out.push(p);
  return out;
}

describe('chaque option du registre est utilisée', () => {
  it('le balayage voit bien les fichiers du projet', () => {
    expect(cssFiles.length).toBeGreaterThan(3);
    expect(codeFiles.length).toBeGreaterThan(20);
  });

  it.each(FEATURES.map((f) => f.id))('« %s » : un sélecteur CSS data-fx-<id> ou un appel fx(\'<id>\')', (id) => {
    expect(usedBy(id, cssFiles, codeFiles), `l’option « ${id} » ne fait rien : ajoute son sélecteur CSS ou son appel fx('${id}')`).not.toHaveLength(0);
  });

  it('une option inventée (sans effet) serait détectée', () => {
    expect(usedBy('option-fantome', cssFiles, codeFiles)).toHaveLength(0);
  });

  it('un id cité seulement dans un commentaire ne compte pas', () => {
    const css: [string, string][] = [['a.css', "/* :root[data-fx-zzz='off'] .x {} */"]];
    const code: [string, string][] = [['a.ts', "/* fx('zzz') */\n// fx('zzz')\n"]];
    expect(usedBy('zzz', css, code)).toHaveLength(0);
  });

  it('un id plus long ne valide pas un id plus court', () => {
    const css: [string, string][] = [["a.css", ":root[data-fx-laser-draw-extra='off'] .x {}"]];
    expect(usedBy('laser-draw', css, [])).toHaveLength(0);
  });
});

describe('préférences locales : jamais dans la partie, le réseau ni l’empreinte', () => {
  const FORBIDDEN = [join('game', 'session.ts'), join('game', 'protocol.ts'), join('src', 'net') + '/', join('src', 'engine') + '/'];
  it('aucun fichier de jeu ou de réseau ne lit ces options', () => {
    let seen = 0;
    for (const [p, text] of codeFiles) {
      if (!FORBIDDEN.some((f) => p.includes(f))) continue;
      seen++;
      expect(text, p).not.toMatch(/\bfx\(|bb\.fx\.|config\/features/);
    }
    expect(seen).toBeGreaterThan(5);
  });
});
