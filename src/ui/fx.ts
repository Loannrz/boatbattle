/**
 * Effets et animations : lecture, enregistrement et application des options du registre
 * `src/config/features.ts`. Préférences d'affichage LOCALES : jamais dans l'état de partie, le réseau
 * ni l'empreinte de version.
 *
 * Application : un attribut par option sur <html>.
 *   `data-fx-<id>="off"`    : option éteinte (le CSS coupe l'effet).
 *   `data-fx-<id>="forced"` : option d'animation rallumée par le joueur alors que le système demande de
 *                             réduire les animations (le CSS lève alors la coupure globale).
 *   attribut absent         : option allumée.
 * Le code lit `fx('<id>')`.
 */

import { FX_ATTR_PREFIX, FX_FEATURES, FX_KEY_PREFIX, fxDefault, fxFeature, type FxId } from '../config/features';
import { store } from './storage';

/** Le système demande-t-il de réduire les animations ? */
export function prefersReducedMotion(): boolean {
  try {
    return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/** Choix enregistré : `true` / `false`, ou `null` si absent ou inconnu (la valeur par défaut s'applique). */
export function fxStored(id: FxId): boolean | null {
  const v = store.getItem(FX_KEY_PREFIX + id);
  return v === 'on' ? true : v === 'off' ? false : null;
}

/** Valeur par défaut d'une option (tient compte de « réduire les animations »). */
export function fxDefaultOf(id: FxId, reducedMotion: boolean = prefersReducedMotion()): boolean {
  const f = fxFeature(id);
  return f ? fxDefault(f, reducedMotion) : false;
}

/** L'option est-elle allumée ? Choix du joueur, sinon valeur par défaut du registre. */
export function fx(id: FxId, reducedMotion: boolean = prefersReducedMotion()): boolean {
  return fxStored(id) ?? fxDefaultOf(id, reducedMotion);
}

export function saveFx(id: FxId, on: boolean): void {
  store.setItem(FX_KEY_PREFIX + id, on ? 'on' : 'off');
}

/** Efface tous les choix : retour aux valeurs par défaut du registre. */
export function clearFx(): void {
  for (const f of FX_FEATURES) store.removeItem(FX_KEY_PREFIX + f.id);
}

/** Valeur de l'attribut `data-fx-<id>` pour l'état courant, ou `null` (pas d'attribut). */
export function fxAttrValue(id: FxId, reducedMotion: boolean = prefersReducedMotion()): 'off' | 'forced' | null {
  if (!fx(id, reducedMotion)) return 'off';
  const f = fxFeature(id);
  return f?.motion && reducedMotion ? 'forced' : null;
}

interface AttrTarget {
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
}

/** Pose ou retire un attribut `data-fx-<id>` par option sur <html> (ou sur l'élément donné). */
export function applyFx(root?: AttrTarget): void {
  const el = root ?? (typeof document === 'undefined' ? null : document.documentElement);
  if (!el) return;
  const reduced = prefersReducedMotion();
  for (const f of FX_FEATURES) {
    const v = fxAttrValue(f.id, reduced);
    if (v) el.setAttribute(FX_ATTR_PREFIX + f.id, v);
    else el.removeAttribute(FX_ATTR_PREFIX + f.id);
  }
}

/** Enregistre un choix et l'applique tout de suite. */
export function setFx(id: FxId, on: boolean): void {
  saveFx(id, on);
  applyFx();
}

/** « Tout réactiver par défaut » : efface les choix et applique les valeurs par défaut du registre. */
export function resetFx(): void {
  clearFx();
  applyFx();
}

let watching = false;

/** Au démarrage : applique les options, puis les réapplique si le système change « réduire les animations ». */
export function startFx(): void {
  applyFx();
  if (watching || typeof matchMedia !== 'function') return;
  watching = true;
  try {
    matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', () => applyFx());
  } catch {
    /* ancien navigateur : l'état au démarrage suffit */
  }
}
