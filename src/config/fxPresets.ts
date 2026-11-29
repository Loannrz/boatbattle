/**
 * Niveaux d'effets : trois préréglages qui règlent d'un coup les options du registre `features.ts`.
 * Logique pure (sans DOM ni stockage) : l'écran Réglages l'applique avec `setFx`.
 *
 * - Complet : tout allumé, sons compris.
 * - Normal : les valeurs par défaut du registre (comme avant tout réglage).
 * - Économie : pour un téléphone lent ou la batterie. Éteints : animations lourdes (`motion`), flou des
 *   panneaux, relief des pièces et fond animé de l'accueil. Le reste garde sa valeur par défaut.
 *
 * POUR CHANGER L'ÉCONOMIE : modifier `ECONOMY_OFF` (identifiants à éteindre en plus des animations lourdes).
 */

import { FX_FEATURES, fxDefault, type FxFeature } from './features';

export type FxPreset = 'full' | 'normal' | 'economy';

export const FX_PRESETS: readonly { id: FxPreset; label: string; help: string }[] = [
  { id: 'full', label: 'Complet', help: 'Tout est allumé, sons compris.' },
  { id: 'normal', label: 'Normal', help: 'Les réglages d’origine du jeu.' },
  { id: 'economy', label: 'Économie', help: 'Téléphone lent ou batterie : moins d’animations, de flou et de relief.' },
];

/** Options éteintes par l'économie, en plus des animations lourdes (`motion: true`). */
const ECONOMY_OFF: readonly string[] = ['glass-blur', 'piece-relief', 'home-scene'];

export type FxValues = Record<string, boolean>;

/** Valeur de chaque option pour un préréglage. `reducedMotion` : le système demande de réduire les animations (joue sur « Normal »). */
export function fxPresetValues(preset: FxPreset, reducedMotion = false): FxValues {
  const out: FxValues = {};
  for (const f of FX_FEATURES as readonly FxFeature[]) {
    if (preset === 'full') out[f.id] = true;
    else if (preset === 'normal') out[f.id] = fxDefault(f, reducedMotion);
    else out[f.id] = f.motion || ECONOMY_OFF.includes(f.id) ? false : fxDefault(f, reducedMotion);
  }
  return out;
}

/** Préréglage qui correspond exactement aux valeurs données, ou `'custom'` (Personnalisé). */
export function detectFxPreset(values: Readonly<FxValues>, reducedMotion = false): FxPreset | 'custom' {
  for (const p of ['normal', 'full', 'economy'] as const) {
    const want = fxPresetValues(p, reducedMotion);
    if ((FX_FEATURES as readonly FxFeature[]).every((f) => values[f.id] === want[f.id])) return p;
  }
  return 'custom';
}
