/**
 * Noms amusants des pièces du puzzle, par combinaison de listes (module pur, déterministe).
 * Exemples : « Crabe rouillé », « Méduse 3 », « Phare Gérard ». 24 caractères au plus.
 */

import { LIMITS } from '../engine/pieces';
import { randInt } from '../engine/randomShape';

type Gender = 'm' | 'f';

const NOUNS: [string, Gender][] = [
  ['Crabe', 'm'], ['Phare', 'm'], ['Hibou', 'm'], ['Narval', 'm'], ['Homard', 'm'], ['Corsaire', 'm'],
  ['Hippocampe', 'm'], ['Kraken', 'm'], ['Pingouin', 'm'], ['Capitaine', 'm'], ['Espadon', 'm'],
  ['Gouvernail', 'm'], ['Tonneau', 'm'], ['Perroquet', 'm'], ['Canard', 'm'], ['Cactus', 'm'],
  ['Fantôme', 'm'], ['Cornichon', 'm'], ['Yéti', 'm'], ['Bigorneau', 'm'],
  ['Méduse', 'f'], ['Baleine', 'f'], ['Mouette', 'f'], ['Sirène', 'f'], ['Pieuvre', 'f'], ['Tortue', 'f'],
  ['Bouée', 'f'], ['Ancre', 'f'], ['Crevette', 'f'], ['Moule', 'f'], ['Étoile', 'f'], ['Galette', 'f'],
  ['Chaussette', 'f'], ['Citrouille', 'f'], ['Girafe', 'f'], ['Lanterne', 'f'],
];

/** [masculin, féminin] */
const ADJECTIVES: [string, string][] = [
  ['rouillé', 'rouillée'], ['tordu', 'tordue'], ['sournois', 'sournoise'], ['grognon', 'grognonne'],
  ['malin', 'maligne'], ['ventru', 'ventrue'], ['rêveur', 'rêveuse'], ['curieux', 'curieuse'],
  ['sautillant', 'sautillante'], ['bancal', 'bancale'], ['pressé', 'pressée'], ['farceur', 'farceuse'],
  ['mystérieux', 'mystérieuse'], ['poilu', 'poilue'], ['brumeux', 'brumeuse'], ['timide', 'timide'],
  ['boudeur', 'boudeuse'], ['gourmand', 'gourmande'], ['endormi', 'endormie'], ['majestueux', 'majestueuse'],
  ['dodu', 'dodue'], ['coquin', 'coquine'],
];

const FIRST_NAMES = ['Gérard', 'Josiane', 'Bob', 'Kevin', 'Roger', 'Paulette', 'Raymond', 'Bernadette', 'Jean-Michel', 'Mireille', 'Titouan', 'Gisèle'];

function oneName(rnd: () => number): string {
  const [noun, gender] = NOUNS[randInt(rnd, NOUNS.length)];
  const pattern = randInt(rnd, 3);
  if (pattern === 0) {
    const adj = ADJECTIVES[randInt(rnd, ADJECTIVES.length)];
    return `${noun} ${gender === 'm' ? adj[0] : adj[1]}`;
  }
  if (pattern === 1) return `${noun} ${2 + randInt(rnd, 8)}`;
  return `${noun} ${FIRST_NAMES[randInt(rnd, FIRST_NAMES.length)]}`;
}

/** `count` noms différents, tirés de `rnd`. */
export function randomNames(rnd: () => number, count: number): string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < count; i++) {
    let name = oneName(rnd);
    for (let t = 0; seen.has(name) && t < 50; t++) name = oneName(rnd);
    // dernier recours, toujours déterministe
    const base = name.slice(0, LIMITS.maxName - 3);
    for (let k = 2; seen.has(name); k++) name = `${base} ${k}`;
    seen.add(name);
    names.push(name.slice(0, LIMITS.maxName));
  }
  return names;
}
