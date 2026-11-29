import { icon3d, type Icon3dName } from './icons';

/**
 * Petite icône 3D devant le titre d'un écran (barre de titre), choisie d'après le titre.
 * Titre inconnu : pas d'icône (le titre reste seul). Décorative : masquée aux lecteurs d'écran.
 */
const BY_WORD: readonly [RegExp, Icon3dName][] = [
  [/réglages|jeu proposé|pièces|formes/i, 'gear'],
  [/style/i, 'shapes'],
  [/historique|revue|partie du/i, 'scroll'],
  [/succès/i, 'trophy'],
  [/profil|avatar/i, 'crown'],
  [/tutoriel/i, 'book'],
  [/puzzle/i, 'target'],
  [/rejoindre|recherche|parties? (publiques|en ligne)/i, 'compass'],
  [/créer|salle|salon|publier/i, 'cannon'],
  [/mode test/i, 'wand'],
];

export function headIcon(title: string): SVGSVGElement | null {
  const hit = BY_WORD.find(([re]) => re.test(title));
  return hit ? icon3d(hit[1]) : null;
}
