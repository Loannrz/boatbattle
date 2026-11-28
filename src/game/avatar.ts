/**
 * Avatar : modèle pur (aucun DOM). Chaque champ est un identifiant d'une liste fermée, jamais un
 * texte libre ni une couleur brute : le dessin (src/ui/avatarSvg.ts) ne sort que de tables, donc
 * un avatar reçu du réseau ne peut rien injecter dans le SVG.
 *
 * - `sanitizeAvatar` : lecture indulgente (stockage) ; un champ inconnu retombe sur la valeur par défaut.
 * - `parseAvatar` : lecture stricte (import, profil reçu) ; null si quoi que ce soit cloche.
 */

export interface Opt {
  id: string;
  label: string;
}

const o = (...pairs: [string, string][]): Opt[] => pairs.map(([id, label]) => ({ id, label }));

export const AVATAR_FIELDS = [
  'species', 'face', 'skin', 'hair', 'hairColor', 'beard', 'fur', 'pattern', 'ears',
  'eyes', 'eyeColor', 'mouth', 'cheeks', 'hat', 'eyewear', 'neck', 'accColor',
  'outfit', 'bgShape', 'bgColor', 'bgPattern',
] as const;
export type AvatarField = (typeof AVATAR_FIELDS)[number];
export type Avatar = Record<AvatarField, string>;

export const AVATAR_OPTIONS: Record<AvatarField, Opt[]> = {
  species: o(
    ['homme', 'Homme'], ['femme', 'Femme'], ['neutre', 'Humain neutre'], ['chien', 'Chien'], ['chat', 'Chat'], ['renard', 'Renard'],
    ['ours', 'Ours'], ['lapin', 'Lapin'], ['panda', 'Panda'], ['pingouin', 'Pingouin'], ['poulpe', 'Poulpe'], ['robot', 'Robot'],
    ['grenouille', 'Grenouille'], ['alien', 'Extraterrestre'],
  ),
  face: o(['rond', 'Rond'], ['ovale', 'Ovale'], ['carre', 'Carré'], ['coeur', 'En cœur']),
  skin: o(['porcelaine', 'Porcelaine'], ['claire', 'Claire'], ['doree', 'Dorée'], ['mate', 'Mate'], ['caramel', 'Caramel'], ['brune', 'Brune'], ['ebene', 'Ébène']),
  hair: o(
    ['court', 'Court'], ['long', 'Long'], ['carre', 'Carré'], ['boucle', 'Bouclé'], ['queue', 'Queue de cheval'], ['chignon', 'Chignon'],
    ['tresses', 'Tresses'], ['crete', 'Crête'], ['pique', 'Hérissé'], ['rase', 'Rasé'],
  ),
  hairColor: o(['noir', 'Noir'], ['brun', 'Brun'], ['chatain', 'Châtain'], ['blond', 'Blond'], ['roux', 'Roux'], ['gris', 'Gris'], ['rose', 'Rose'], ['bleu', 'Bleu'], ['vert', 'Vert']),
  beard: o(['aucune', 'Aucune'], ['barbe', 'Barbe'], ['moustache', 'Moustache'], ['bouc', 'Bouc']),
  fur: o(['roux', 'Roux'], ['miel', 'Miel'], ['creme', 'Crème'], ['blanc', 'Blanc'], ['gris', 'Gris'], ['anthracite', 'Anthracite'], ['brun', 'Brun'], ['rose', 'Rose'], ['bleu', 'Bleu'], ['vert', 'Vert']),
  pattern: o(['uni', 'Uni'], ['taches', 'Taches'], ['rayures', 'Rayures'], ['masque', 'Masque']),
  ears: o(['a', 'Forme 1'], ['b', 'Forme 2']),
  eyes: o(
    ['points', 'Points'], ['grands', 'Grands'], ['blancs', 'Ronds'], ['contents', 'Contents'], ['endormis', 'Endormis'],
    ['clin', 'Clin d’œil'], ['etoiles', 'Étoiles'], ['coeurs', 'Cœurs'], ['fatigues', 'Mi-clos'],
  ),
  eyeColor: o(['noir', 'Noir'], ['brun', 'Brun'], ['bleu', 'Bleu'], ['vert', 'Vert'], ['violet', 'Violet'], ['gris', 'Gris']),
  mouth: o(
    ['sourire', 'Sourire'], ['grand', 'Grand sourire'], ['ouvert', 'Surpris'], ['langue', 'Langue'], ['neutre', 'Neutre'],
    ['dents', 'Dents'], ['moue', 'Moue'], ['chat', 'Museau'],
  ),
  cheeks: o(['aucune', 'Aucune'], ['roses', 'Roses'], ['rousseurs', 'Rousseurs'], ['rayures', 'Rayures']),
  hat: o(
    ['aucun', 'Aucun'], ['capitaine', 'Casquette de capitaine'], ['bandana', 'Bandeau de pirate'], ['chapeau', 'Chapeau de paille'], ['couronne', 'Couronne'],
    ['bonnet', 'Bonnet'], ['casque', 'Casque audio'], ['tricorne', 'Tricorne'], ['fleur', 'Fleur'],
  ),
  eyewear: o(['aucune', 'Aucune'], ['rondes', 'Lunettes rondes'], ['soleil', 'Lunettes de soleil'], ['monocle', 'Monocle'], ['cache', 'Cache-œil']),
  neck: o(['aucun', 'Aucun'], ['foulard', 'Foulard'], ['noeud', 'Nœud papillon'], ['bouee', 'Bouée']),
  accColor: o(['rouge', 'Rouge'], ['orange', 'Orange'], ['jaune', 'Jaune'], ['vert', 'Vert'], ['bleu', 'Bleu'], ['violet', 'Violet'], ['rose', 'Rose'], ['blanc', 'Blanc']),
  outfit: o(['rouge', 'Rouge'], ['orange', 'Orange'], ['jaune', 'Jaune'], ['vert', 'Vert'], ['bleu', 'Bleu'], ['violet', 'Violet'], ['rose', 'Rose'], ['blanc', 'Blanc']),
  bgShape: o(['rond', 'Rond'], ['carre', 'Carré arrondi'], ['etoile', 'Badge'], ['hexagone', 'Hexagone'], ['ecusson', 'Écusson']),
  bgColor: o(['ciel', 'Ciel'], ['menthe', 'Menthe'], ['soleil', 'Soleil'], ['corail', 'Corail'], ['lavande', 'Lavande'], ['rose', 'Rose'], ['sable', 'Sable'], ['ocean', 'Océan'], ['citron', 'Citron'], ['nuit', 'Nuit']),
  bgPattern: o(['uni', 'Uni'], ['pois', 'Pois'], ['rayons', 'Rayons']),
};

/** Libellés des deux formes d'oreilles (ou d'antennes) de chaque espèce. */
export const EARS_LABELS: Record<string, [string, string]> = {
  chien: ['Tombantes', 'Dressées'],
  chat: ['Pointues', 'Rondes'],
  renard: ['Grandes', 'Petites'],
  ours: ['Rondes', 'Petites'],
  lapin: ['Dressées', 'Tombantes'],
  panda: ['Rondes', 'Petites'],
  robot: ['Une antenne', 'Deux antennes'],
  alien: ['Deux antennes', 'Une antenne'],
};

export const HUMAN_SPECIES = ['homme', 'femme', 'neutre'] as const;
export const isHuman = (species: string): boolean => (HUMAN_SPECIES as readonly string[]).includes(species);

/** Champs qui ont un effet pour chaque espèce (l'éditeur n'affiche que ceux-là). */
const COMMON: AvatarField[] = ['eyes', 'eyeColor', 'mouth', 'cheeks', 'hat', 'eyewear', 'neck', 'accColor', 'outfit', 'bgShape', 'bgColor', 'bgPattern'];
export function relevantFields(species: string): AvatarField[] {
  if (isHuman(species)) return ['face', 'skin', 'hair', 'hairColor', 'beard', ...COMMON];
  switch (species) {
    case 'chien':
    case 'chat':
    case 'renard':
    case 'ours':
    case 'lapin':
      return ['fur', 'pattern', 'ears', ...COMMON];
    case 'panda':
      return ['fur', 'ears', ...COMMON];
    case 'robot':
    case 'alien':
      return ['fur', 'ears', ...COMMON];
    case 'pingouin':
      return ['fur', ...COMMON.filter((f) => f !== 'outfit')];
    case 'poulpe':
      return ['fur', 'pattern', ...COMMON.filter((f) => f !== 'outfit' && f !== 'neck')];
    default:
      return ['fur', 'pattern', ...COMMON];
  }
}

export const optionIds = (field: AvatarField): string[] => AVATAR_OPTIONS[field].map((x) => x.id);
export const optionLabel = (field: AvatarField, id: string): string => AVATAR_OPTIONS[field].find((x) => x.id === id)?.label ?? id;

/** Pelage conseillé de chaque espèce (valeur de départ quand on change d'espèce). */
const DEFAULT_FUR: Record<string, string> = {
  chien: 'miel', chat: 'roux', renard: 'roux', ours: 'brun', lapin: 'blanc', panda: 'anthracite',
  pingouin: 'anthracite', poulpe: 'rose', robot: 'gris', grenouille: 'vert', alien: 'vert',
};

export const DEFAULT_AVATAR: Avatar = {
  species: 'chat', face: 'rond', skin: 'doree', hair: 'court', hairColor: 'brun', beard: 'aucune', fur: 'roux', pattern: 'uni', ears: 'a',
  eyes: 'grands', eyeColor: 'brun', mouth: 'sourire', cheeks: 'roses', hat: 'capitaine', eyewear: 'aucune', neck: 'aucun', accColor: 'blanc',
  outfit: 'bleu', bgShape: 'rond', bgColor: 'ciel', bgPattern: 'rayons',
};

/** Lecture indulgente : tout champ absent ou inconnu reprend sa valeur par défaut. Ne lève jamais. */
export function sanitizeAvatar(raw: unknown): Avatar {
  const out: Avatar = { ...DEFAULT_AVATAR };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const r = raw as Record<string, unknown>;
  for (const f of AVATAR_FIELDS) {
    const v = r[f];
    if (typeof v === 'string' && optionIds(f).includes(v)) out[f] = v;
  }
  return out;
}

/** Lecture stricte : null si un champ manque, est inconnu, ou si une clé en trop apparaît. */
export function parseAvatar(raw: unknown): Avatar | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const keys = Object.keys(r);
  if (keys.length !== AVATAR_FIELDS.length) return null;
  const out = {} as Avatar;
  for (const f of AVATAR_FIELDS) {
    const v = r[f];
    if (typeof v !== 'string' || !optionIds(f).includes(v)) return null;
    out[f] = v;
  }
  return out;
}

/** Forme compacte : un indice par champ, dans l'ordre de AVATAR_FIELDS (pour le réseau). */
export function avatarToCode(a: Avatar): number[] {
  return AVATAR_FIELDS.map((f) => Math.max(0, optionIds(f).indexOf(a[f])));
}

/** Inverse de avatarToCode, strict : null si la longueur ou un indice est invalide. */
export function avatarFromCode(code: unknown): Avatar | null {
  if (!Array.isArray(code) || code.length !== AVATAR_FIELDS.length) return null;
  const out = {} as Avatar;
  for (let i = 0; i < AVATAR_FIELDS.length; i++) {
    const f = AVATAR_FIELDS[i];
    const idx = code[i];
    const ids = optionIds(f);
    if (!Number.isInteger(idx) || (idx as number) < 0 || (idx as number) >= ids.length) return null;
    out[f] = ids[idx as number];
  }
  return out;
}

/** Même dessin ? (champs sans effet pour l'espèce ignorés) */
export function sameAvatar(a: Avatar, b: Avatar): boolean {
  const fields = new Set<AvatarField>(['species', ...relevantFields(a.species)]);
  if (a.species !== b.species) return false;
  for (const f of fields) if (a[f] !== b[f]) return false;
  return true;
}

/** Change d'espèce en donnant un pelage cohérent avec elle (les humains gardent le leur en réserve). */
export function withSpecies(a: Avatar, species: string): Avatar {
  if (!optionIds('species').includes(species) || species === a.species) return a;
  const next = { ...a, species };
  const fur = DEFAULT_FUR[species];
  if (fur) next.fur = fur;
  // Entre humains : une coiffure cohérente avec le genre choisi, sans toucher aux autres.
  if (species === 'femme' && ['court', 'pique', 'rase', 'crete'].includes(a.hair)) next.hair = 'long';
  if (species === 'homme' && ['long', 'chignon', 'tresses', 'queue', 'carre'].includes(a.hair)) next.hair = 'court';
  return next;
}

/** Avatar au hasard (graine optionnelle pour les tests). Cohérent : accessoires parfois absents. */
export function randomAvatar(rnd: () => number = Math.random, keepSpecies?: string): Avatar {
  const pick = (f: AvatarField): string => {
    const ids = optionIds(f);
    return ids[Math.min(ids.length - 1, Math.floor(rnd() * ids.length))];
  };
  const a = { ...DEFAULT_AVATAR } as Avatar;
  for (const f of AVATAR_FIELDS) a[f] = pick(f);
  if (keepSpecies && optionIds('species').includes(keepSpecies)) a.species = keepSpecies;
  // Accessoires : plus souvent absents que présents, pour des visages lisibles.
  if (rnd() < 0.4) a.hat = 'aucun';
  if (rnd() < 0.55) a.eyewear = 'aucune';
  if (rnd() < 0.65) a.neck = 'aucun';
  if (rnd() < 0.7) a.beard = 'aucune';
  if (!isHuman(a.species)) a.fur = DEFAULT_FUR[a.species] && rnd() < 0.5 ? DEFAULT_FUR[a.species] : a.fur;
  // Un fond uni sur trois, pour reposer l'œil.
  if (rnd() < 0.33) a.bgPattern = 'uni';
  return a;
}

/** Description lisible (aria-label) : « Chat roux, yeux contents, sourire, casquette de capitaine ». */
export function describeAvatar(a: Avatar): string {
  const parts: string[] = [];
  const sp = optionLabel('species', a.species).toLowerCase();
  if (isHuman(a.species)) {
    const hair = a.hair === 'rase' ? 'crâne rasé' : `cheveux ${optionLabel('hair', a.hair).toLowerCase()} ${optionLabel('hairColor', a.hairColor).toLowerCase()}`;
    parts.push(`${a.species === 'neutre' ? 'Humain' : sp}, ${hair}`);
    if (a.beard !== 'aucune') parts.push(optionLabel('beard', a.beard).toLowerCase());
  } else {
    parts.push(`${sp} ${optionLabel('fur', a.fur).toLowerCase()}`);
  }
  parts.push(`yeux ${optionLabel('eyes', a.eyes).toLowerCase()}`);
  parts.push(`bouche ${optionLabel('mouth', a.mouth).toLowerCase()}`);
  if (a.hat !== 'aucun') parts.push(optionLabel('hat', a.hat).toLowerCase());
  if (a.eyewear !== 'aucune') parts.push(optionLabel('eyewear', a.eyewear).toLowerCase());
  if (a.neck !== 'aucun') parts.push(optionLabel('neck', a.neck).toLowerCase());
  return `Avatar : ${parts.join(', ')}`;
}
