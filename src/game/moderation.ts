/**
 * Modération simple des noms montrés à des inconnus (nom de partie, prénom) : longueur bornée et
 * filtre de gros mots, français et anglais. Module pur.
 *
 * Le filtre compare des MOTS, pas des morceaux de mots : « dispute » ne contient pas d'injure, « pute »
 * en est une. Avant la comparaison, le texte est ramené à une forme simple : minuscules, sans accent,
 * substitutions courantes défaites (0 → o, 1 → i, @ → a, $ → s…), lettres répétées tolérées
 * (« puuute »), lettres épelées recollées (« c.o.n »). Quelques racines sans ambiguïté sont aussi
 * cherchées à l'intérieur des mots et à travers les séparateurs (« gros_connard », « con nard »).
 *
 * Limites assumées : ce n'est pas une modération sérieuse. Une liste ne couvre ni toutes les langues, ni
 * les alphabets voisins (lettres cyrilliques qui ressemblent aux latines), ni l'inventivité. Elle écarte
 * le tout-venant ; le reste relève du bouton « Retirer » de l'hôte et des parties privées.
 */

import { cleanText } from './profile';

/** Nom de partie : 24 caractères au plus. */
export const MAX_GAME_NAME = 24;

/** Substitutions courantes (chiffres et signes à la place de lettres). */
const LEET: Record<string, string> = { '0': 'o', '1': 'i', '!': 'i', '|': 'i', '3': 'e', '€': 'e', '4': 'a', '@': 'a', '5': 's', $: 's', '7': 't', '+': 't', '8': 'b', '9': 'g' };

/** Mots entiers refusés (forme simple : minuscules, sans accent). Le pluriel en « s » est couvert d'office. */
const WORDS: readonly string[] = [
  // français
  'con', 'conne', 'connard', 'conard', 'konnard', 'connarde', 'connasse', 'conasse', 'ducon', 'pute', 'tepu', 'putain', 'salope', 'salop', 'salopard', 'salaud', 'encule', 'enkule', 'enculee', 'enculer',
  'nique', 'niquer', 'nik', 'niker', 'ntm', 'fdp', 'merde', 'merdeux', 'chier', 'chiotte', 'cul', 'bite', 'couille', 'couillon', 'batard', 'batarde', 'enfoire',
  'pd', 'pede', 'tapette', 'tarlouze', 'tafiole', 'gouine', 'petasse', 'pouffiasse', 'poufiasse', 'pouffe', 'trouduc', 'branleur', 'branleuse', 'suce', 'suceur', 'suceuse',
  'foutre', 'nichon', 'penis', 'zob', 'abruti', 'abrutie', 'viol', 'violeur', 'bougnoul', 'bougnoule', 'bicot', 'negre', 'negresse', 'negro', 'youpin', 'youtre', 'bamboula',
  'chinetoque', 'niakoue', 'nazi', 'hitler', 'pedophile', 'pedo',
  // anglais
  'fuck', 'fucker', 'fucking', 'fuk', 'fck', 'phuck', 'motherfucker', 'shit', 'shitty', 'bullshit', 'bitch', 'biatch', 'cunt', 'dick', 'dickhead', 'cock', 'pussy', 'ass', 'asshole', 'arse', 'arsehole',
  'bastard', 'slut', 'whore', 'nigger', 'nigga', 'fag', 'faggot', 'rapist', 'wanker', 'twat', 'porn', 'porno', 'kys',
];

/** Racines sans ambiguïté, cherchées aussi à l'intérieur d'un mot et à travers les séparateurs. */
const STEMS: readonly string[] = ['connard', 'connass', 'encule', 'emmerd', 'putain', 'salopar', 'trouduc', 'bougnoul', 'tarlouz', 'petasse', 'fuck', 'bitch', 'nigger', 'nigga', 'asshole', 'bullshit', 'pedophil'];

/** Expressions de plusieurs mots (sur le texte simple, mots séparés par une espace). */
const PHRASES: readonly RegExp[] = [/\bsale (arabe|juif|juive|noir|noire|blanc|blanche|gay|homo|gouine|chinois|chinoise)s?\b/, /\bta gueule\b/, /\bva te faire\b/, /\bfils de (chien|chienne)\b/, /\bkill yourself\b/];

/** Expressions innocentes qui contiennent un mot de la liste : retirées avant l'examen. */
const HARMLESS: readonly RegExp[] = [/\bpique nique\b/g];

/**
 * Motif d'un mot où chaque lettre peut être répétée (« puuute »), sans jamais descendre sous le nombre de
 * lettres du mot : « conne » demande deux n, donc « cône » passe, et « as » n'est pas « ass ».
 */
function stretchy(word: string): string {
  return word.replace(/(.)\1*/g, (run, ch: string) => (run.length > 1 ? `${ch}{${run.length},}` : `${ch}+`));
}

const WORD_RE = new RegExp(`^(?:${WORDS.map(stretchy).join('|')})s?$`);
const STEM_RE = new RegExp(STEMS.map(stretchy).join('|'));

/** Forme simple d'un texte : minuscules, sans accent, substitutions défaites ; tout le reste devient une espace. */
export function simplify(text: string): string {
  let out = '';
  for (const ch of text.normalize('NFKD').toLowerCase()) {
    if (/\p{M}/u.test(ch)) continue; // accent détaché par NFKD
    const c = LEET[ch] ?? ch;
    out += /[a-z]/.test(c) ? c : ' ';
  }
  return out.replace(/\s+/g, ' ').trim();
}

const badWord = (w: string): boolean => WORD_RE.test(w) || STEM_RE.test(w);

/** Le texte contient-il un gros mot (français ou anglais) ? Insensible aux accents, majuscules et substitutions courantes. */
export function hasProfanity(text: unknown): boolean {
  if (typeof text !== 'string' || !text) return false;
  let simple = simplify(text.slice(0, 200));
  for (const re of HARMLESS) simple = simple.replace(re, ' ').replace(/\s+/g, ' ').trim();
  if (!simple) return false;
  const tokens = simple.split(' ');
  if (tokens.some(badWord)) return true;
  // Lettres épelées (« c o n », « p.u.t.e ») : les suites de lettres isolées sont recollées en un mot.
  let run = '';
  for (const t of [...tokens, '']) {
    if (t.length === 1) {
      run += t;
      continue;
    }
    if (run.length > 1 && badWord(run)) return true;
    run = '';
  }
  // Racines coupées par un séparateur (« con nard », « fu_ck »).
  if (STEM_RE.test(tokens.join(''))) return true;
  return PHRASES.some((re) => re.test(simple));
}

/**
 * Nom reçu d'un inconnu, prêt à être affiché : caractères de contrôle retirés, longueur bornée, et
 * `fallback` à la place d'un nom vide ou grossier.
 */
export function publicName(raw: unknown, max: number, fallback: string): string {
  const name = cleanText(raw, max);
  return !name || hasProfanity(name) ? fallback : name;
}

/** Pourquoi ce nom de partie ne peut pas être publié (null = accepté). */
export function gameNameError(raw: string): string | null {
  const name = cleanText(raw, MAX_GAME_NAME + 1);
  if (!name) return 'Donne un nom à ta partie.';
  if (name.length > MAX_GAME_NAME) return `Le nom de la partie fait ${MAX_GAME_NAME} caractères au plus.`;
  if (hasProfanity(name)) return 'Ce nom de partie n’est pas accepté : choisis-en un autre.';
  return null;
}

/** Pourquoi ce prénom ne peut pas être montré à des inconnus (null = accepté). */
export function playerNameError(raw: string): string | null {
  const name = cleanText(raw, 40);
  if (!name) return 'Entre d’abord ton prénom.';
  if (hasProfanity(name)) return 'Ce prénom n’est pas accepté pour jouer en ligne : change-le à l’accueil.';
  return null;
}

/** Nom de partie proposé par défaut. */
export function defaultGameName(playerName: string): string {
  const base = cleanText(playerName, 20);
  const name = base && !hasProfanity(base) ? `La flotte de ${base}` : 'Ma flotte';
  return name.length <= MAX_GAME_NAME ? name : (cleanText(`Flotte de ${base}`, MAX_GAME_NAME) || 'Ma flotte');
}
