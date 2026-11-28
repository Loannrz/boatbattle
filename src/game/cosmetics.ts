/**
 * Cosmétiques du profil : cadres d'avatar, bannières et titres. Module pur (identifiants et libellés).
 * Le dessin est dans src/ui/cosmeticsSvg.ts. Chaque cosmétique non gratuit est débloqué par un
 * succès (voir `ACHIEVEMENTS` dans achievements.ts, qui porte la table des récompenses).
 */

export interface Cosmetic {
  id: string;
  name: string;
  /** Disponible sans succès (valeur de départ). */
  free?: boolean;
}

export const FRAMES: readonly Cosmetic[] = [
  { id: 'simple', name: 'Simple', free: true },
  { id: 'bronze', name: 'Bronze' },
  { id: 'argent', name: 'Argent' },
  { id: 'or', name: 'Or' },
  { id: 'flammes', name: 'Flammes' },
  { id: 'lasers', name: 'Lasers' },
  { id: 'etoiles', name: 'Étoiles' },
  { id: 'brume', name: 'Brume' },
  { id: 'vagues', name: 'Vagues' },
  { id: 'barre', name: 'Barre à roue' },
  { id: 'legende', name: 'Légende' },
  { id: 'corail', name: 'Corail' },
  { id: 'tonnerre', name: 'Tonnerre' },
  { id: 'perles', name: 'Perles' },
];

export const BANNERS: readonly Cosmetic[] = [
  { id: 'quadrille', name: 'Quadrille', free: true },
  { id: 'vagues', name: 'Vagues' },
  { id: 'flammes', name: 'Flammes' },
  { id: 'laser', name: 'Faisceaux' },
  { id: 'brume', name: 'Brouillard' },
  { id: 'etoiles', name: 'Nuit étoilée' },
  { id: 'aurore', name: 'Aurore' },
  { id: 'or', name: 'Or' },
  { id: 'legende', name: 'Constellation' },
  { id: 'coucher', name: 'Coucher de soleil' },
  { id: 'abysses', name: 'Abysses' },
  { id: 'tempete', name: 'Tempête' },
];

export const TITLES: readonly Cosmetic[] = [
  { id: 'matelot', name: 'Matelot', free: true },
  { id: 'moussaillon', name: 'Moussaillon' },
  { id: 'habitue', name: 'Habitué du port' },
  { id: 'loup', name: 'Loup de mer' },
  { id: 'enveine', name: 'En veine' },
  { id: 'precis', name: 'Tir de précision' },
  { id: 'lynx', name: 'Œil de lynx' },
  { id: 'stratege', name: 'Stratège' },
  { id: 'amiral', name: 'Amiral de la flotte' },
  { id: 'brise', name: 'Brise-bouclier' },
  { id: 'chasseur', name: 'Chasseur de fantômes' },
  { id: 'casseur', name: 'Casseur de robots' },
  { id: 'apprenti', name: 'Apprenti sorcier' },
  { id: 'eleve', name: 'Élève appliqué' },
  { id: 'espritvif', name: 'Esprit vif' },
  { id: 'sansfaute', name: 'Sans faute' },
  { id: 'fleau', name: 'Fléau des flottes' },
  { id: 'baroudeur', name: 'Baroudeur' },
  { id: 'doyen', name: 'Doyen du port' },
  { id: 'gabier', name: 'Gabier' },
  { id: 'beaujoueur', name: 'Beau joueur' },
  { id: 'septlames', name: 'Sept lames' },
  { id: 'ventpoupe', name: 'Vent en poupe' },
  { id: 'faucon', name: 'Œil de faucon' },
  { id: 'sniper', name: 'Sniper des mers' },
  { id: 'impeccable', name: 'Impeccable' },
  { id: 'sansbavure', name: 'Sans bavure' },
  { id: 'foudre', name: 'Coup de foudre' },
  { id: 'economet', name: 'Tireur économe' },
  { id: 'coques', name: 'Casseur de coques' },
  { id: 'cassenoix', name: 'Casse-noix' },
  { id: 'exorciste', name: 'Exorciste' },
  { id: 'voiles', name: 'Pourfendeur de voiles' },
  { id: 'carres', name: 'Chasseur de carrés' },
  { id: 'collec', name: 'Collectionneur' },
  { id: 'coqueintacte', name: 'Coque intacte' },
  { id: 'intouchable', name: 'Intouchable' },
  { id: 'razzia', name: 'Razzia' },
  { id: 'miroir', name: 'Maître du miroir' },
  { id: 'assureur', name: 'Assureur' },
  { id: 'agentdouble', name: 'Agent double' },
  { id: 'vipere', name: 'Langue de vipère' },
  { id: 'tempetier', name: 'Semeur de tempêtes' },
  { id: 'revenant', name: 'Revenant' },
  { id: 'renfort', name: 'Renfort' },
  { id: 'pirate', name: 'Pirate de sorts' },
  { id: 'grimoire', name: 'Grimoire vivant' },
  { id: 'archimage', name: 'Archimage des mers' },
  { id: 'alchimiste', name: 'Alchimiste' },
  { id: 'miracule', name: 'Miraculé' },
  { id: 'puriste', name: 'Puriste' },
  { id: 'marinclassique', name: 'Marin classique' },
  { id: 'brumeux', name: 'Marin de brume' },
  { id: 'photofinish', name: 'Photo-finish' },
  { id: 'sprinteur', name: 'Sprinteur' },
  { id: 'pluie', name: 'Sous la pluie' },
  { id: 'poudre', name: 'Économe de poudre' },
  { id: 'petitbassin', name: 'Petit bassin' },
  { id: 'grandlarge', name: 'Grand large' },
  { id: 'ingenieur', name: 'Ingénieur naval' },
  { id: 'miroitier', name: 'Maître des miroirs' },
  { id: 'triumvir', name: 'Triumvir' },
  { id: 'commodore', name: 'Commodore' },
  { id: 'sociable', name: 'Sociable' },
  { id: 'ennemiintime', name: 'Ennemi intime' },
  { id: 'revanchard', name: 'Revanchard' },
  { id: 'insubmersible', name: 'Insubmersible' },
  { id: 'sanspitie', name: 'Robot sans pitié' },
  { id: 'argentm', name: 'Médaillé d’argent' },
  { id: 'finlimier', name: 'Fin limier' },
  { id: 'enigmatique', name: 'Énigmatique' },
  { id: 'perfectionniste', name: 'Perfectionniste' },
  { id: 'grandamiral', name: 'Grand amiral' },
];

export type CosmeticKind = 'frame' | 'banner' | 'title';

export const DEFAULT_FRAME = 'simple';
export const DEFAULT_BANNER = 'quadrille';
export const DEFAULT_TITLE = 'matelot';

const lists: Record<CosmeticKind, readonly Cosmetic[]> = { frame: FRAMES, banner: BANNERS, title: TITLES };

export const cosmeticList = (kind: CosmeticKind): readonly Cosmetic[] => lists[kind];
export const isCosmeticId = (kind: CosmeticKind, id: unknown): id is string => typeof id === 'string' && lists[kind].some((c) => c.id === id);
export const cosmeticName = (kind: CosmeticKind, id: string): string => lists[kind].find((c) => c.id === id)?.name ?? id;

/** Couleurs d'accent proposées pour le profil (texte sombre ou clair choisi selon la luminance). */
export const ACCENTS: readonly { id: string; name: string; hex: string }[] = [
  { id: 'marine', name: 'Bleu marine', hex: '#24476b' },
  { id: 'ocean', name: 'Bleu océan', hex: '#2a6fb0' },
  { id: 'turquoise', name: 'Turquoise', hex: '#177a76' },
  { id: 'vert', name: 'Vert', hex: '#26703f' },
  { id: 'citron', name: 'Vert citron', hex: '#8fa31e' },
  { id: 'soleil', name: 'Jaune soleil', hex: '#e6b012' },
  { id: 'orange', name: 'Orange', hex: '#d9722b' },
  { id: 'rouge', name: 'Rouge', hex: '#b3261e' },
  { id: 'rose', name: 'Rose', hex: '#c23c74' },
  { id: 'violet', name: 'Violet', hex: '#7b4fc4' },
  { id: 'prune', name: 'Prune', hex: '#5b2e57' },
  { id: 'ardoise', name: 'Ardoise', hex: '#4a5568' },
];
export const DEFAULT_ACCENT = '#24476b';
export const isAccent = (hex: unknown): hex is string => typeof hex === 'string' && ACCENTS.some((a) => a.hex === hex);

/** Luminance relative WCAG d'une couleur #rrggbb. */
export function luminance(hexColor: string): number {
  const n = parseInt(hexColor.slice(1), 16);
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
}

export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Texte lisible sur un fond d'accent : blanc ou prune foncé, selon le meilleur contraste. */
export function inkOn(bg: string): string {
  return contrastRatio(bg, '#ffffff') >= contrastRatio(bg, '#23201b') ? '#ffffff' : '#23201b';
}
