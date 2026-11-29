/**
 * Effets et animations : le registre unique des options visuelles et d'animation.
 *
 * POUR CHANGER UNE VALEUR PAR DÉFAUT : modifier `defaultOn` de l'option voulue ci-dessous
 * (`true` = allumée, `false` = éteinte). C'est tout : les Réglages (« Effets et animations »),
 * le stockage et le CSS lisent cette liste.
 *
 * - Chaque joueur peut ensuite allumer ou éteindre chaque option dans Réglages > Effets et animations.
 *   Son choix est gardé sur son appareil seulement (clé `bb.fx.<id>`, valeur `on` ou `off`) ; tant qu'il
 *   n'a rien choisi, la valeur par défaut d'ici s'applique.
 * - Ces options ne concernent QUE l'affichage local. Elles n'entrent jamais dans l'état de la partie,
 *   dans les messages réseau ni dans l'empreinte de version : deux joueurs avec des réglages différents
 *   jouent la même partie.
 * - `motion: true` : animation « lourde ». Quand le système demande de réduire les animations
 *   (prefers-reduced-motion), elle est éteinte par défaut ; le joueur peut la rallumer lui-même.
 * - Ajouter une option : ajouter une entrée ici ET l'utiliser vraiment (sélecteur CSS
 *   `:root[data-fx-<id>="off"]`, ou appel `fx('<id>')` dans le code). Un test échoue sinon.
 */

export type FxCategory = 'Animations' | 'Visuels' | 'Retours';

export interface FxFeature {
  /** Identifiant stable : lettres minuscules, chiffres et tirets (sert de clé de stockage et d'attribut CSS). */
  id: string;
  /** Libellé court affiché dans les Réglages. */
  label: string;
  /** Une phrase d'aide. */
  help: string;
  /** Valeur par défaut. */
  defaultOn: boolean;
  category: FxCategory;
  /** Animation lourde : éteinte par défaut quand le système demande de réduire les animations. */
  motion?: boolean;
}

export const FX_FEATURES = [
  // ---------- Animations ----------
  { id: 'screen-transitions', label: 'Transitions entre écrans', help: 'Les écrans et les blocs de l’accueil glissent doucement à leur arrivée.', defaultOn: true, category: 'Animations' },
  { id: 'laser-draw', label: 'Tracé du laser', help: 'Le fil du laser se dessine d’un trait quand un tir s’affiche.', defaultOn: true, category: 'Animations', motion: true },
  { id: 'sink-shards', label: 'Éclats de pièce coulée', help: 'Des éclats jaillissent quand une pièce est coulée.', defaultOn: true, category: 'Animations', motion: true },
  { id: 'screen-shake', label: 'Secousse de l’écran', help: 'L’écran tremble un instant quand une de tes pièces est touchée ou coulée.', defaultOn: true, category: 'Animations', motion: true },
  { id: 'confetti', label: 'Confettis de victoire', help: 'Une pluie de confettis quand tu gagnes la partie.', defaultOn: true, category: 'Animations', motion: true },
  { id: 'versus', label: 'Écran de combat', help: 'L’écran de présentation des joueurs avant le début de la partie.', defaultOn: true, category: 'Animations' },
  { id: 'countdown', label: 'Compte à rebours animé', help: 'Le 3, 2, 1 du lancement d’une partie en ligne grossit à chaque chiffre.', defaultOn: true, category: 'Animations' },
  { id: 'reveal', label: 'Pièce découverte', help: 'Une pièce coulée apparaît avec des ondes et des gouttes.', defaultOn: true, category: 'Animations' },
  { id: 'claim-fail', label: 'Déclaration ratée', help: 'La forme déclarée à tort s’enfonce sous l’eau.', defaultOn: true, category: 'Animations' },
  { id: 'xp-count', label: 'Points d’expérience animés', help: 'Les points gagnés et la barre de niveau se remplissent à l’écran.', defaultOn: true, category: 'Animations' },
  { id: 'home-scene', label: 'Fond animé de l’accueil', help: 'Petites vagues et rayon laser discrets derrière le titre.', defaultOn: true, category: 'Animations' },

  // ---------- Visuels ----------
  { id: 'laser-glow', label: 'Halo du laser', help: 'Le fil du laser brille légèrement. Éteint, il reste un simple trait.', defaultOn: true, category: 'Visuels' },
  { id: 'piece-relief', label: 'Relief des pièces', help: 'Les pièces ont une ombre portée, comme du papier posé sur la grille.', defaultOn: true, category: 'Visuels' },
  { id: 'grid-coords', label: 'Coordonnées de la grille', help: 'Les lettres et les chiffres sur les bords de la grille.', defaultOn: true, category: 'Visuels' },
  { id: 'glass-blur', label: 'Flou des panneaux', help: 'Le fond est flouté derrière les fenêtres. À éteindre sur un téléphone lent.', defaultOn: true, category: 'Visuels' },
  { id: 'turn-pulse', label: 'Bandeau « À toi de jouer » qui pulse', help: 'Le bandeau de ton tour palpite doucement pour attirer l’œil.', defaultOn: true, category: 'Visuels', motion: true },

  // ---------- Retours ----------
  { id: 'vibration', label: 'Vibrations', help: 'Petites vibrations du téléphone (compte à rebours, chrono, impacts). Ignoré sur iPhone.', defaultOn: true, category: 'Retours' },
  { id: 'sounds', label: 'Sons', help: 'Sons courts pour le tir, la touche, la pièce coulée et la victoire.', defaultOn: false, category: 'Retours' },
] as const satisfies readonly FxFeature[];

export type FxId = (typeof FX_FEATURES)[number]['id'];

/** Catégories, dans l'ordre d'affichage. */
export const FX_CATEGORIES: readonly FxCategory[] = ['Animations', 'Visuels', 'Retours'];

/** Préfixe de la clé de stockage : `bb.fx.<id>`. */
export const FX_KEY_PREFIX = 'bb.fx.';

/** Préfixe de l'attribut posé sur <html> : `data-fx-<id>`. */
export const FX_ATTR_PREFIX = 'data-fx-';

export function fxFeature(id: string): FxFeature | undefined {
  return (FX_FEATURES as readonly FxFeature[]).find((f) => f.id === id);
}

/** Valeur par défaut d'une option, selon que le système demande ou non de réduire les animations. */
export function fxDefault(feature: FxFeature, reducedMotion: boolean): boolean {
  return feature.motion && reducedMotion ? false : feature.defaultOn;
}
