/**
 * Écran de combat (« versus ») au lancement d'une partie : modèle pur, sans DOM.
 *
 * - `peekPublicProfile` : mon profil public pour l'envoyer aux autres, SANS effet de bord sur les succès
 *   (contrairement à loadProfileView, il n'annonce rien : la notification de déblocage reste intacte).
 * - Profil par défaut (profil absent ou invalide) et profil du robot.
 * - `versusCards` : la liste des cartes à montrer, dans l'ordre des places, avec le bilan face à face.
 */

import { MAX_PLAYERS } from '../engine/turns';
import { evaluate, gatherFacts, loadAchMemory, unlockedRewards } from './achievements';
import { sanitizeAvatar } from './avatar';
import { BANNERS, DEFAULT_ACCENT, FRAMES, TITLES } from './cosmetics';
import { computeStats, type FriendRecord } from './playerStats';
import { buildPublicProfile, cleanName, defaultProfile, enforceUnlocked, loadProfile, type PublicProfile } from './profile';
import type { KeyValueStore, PlayerSession } from './session';
import { FREE } from './profileView';
import { levelInfo, totalXp } from './xp';

/** Mon profil public, d'après le téléphone (profil, carrière, succès). Ne lève jamais. */
export function peekPublicProfile(store: KeyValueStore, name: string): PublicProfile {
  try {
    const facts = gatherFacts(store);
    const states = evaluate(facts, loadAchMemory(store).unlocked);
    const rewards = unlockedRewards(states);
    const free = (list: readonly { id: string; free?: boolean }[]) => list.filter((c) => c.free).map((c) => c.id);
    const profile = enforceUnlocked(
      loadProfile(store),
      {
        frame: new Set([...free(FRAMES), ...rewards.frame]),
        banner: new Set([...free(BANNERS), ...rewards.banner]),
        title: new Set([...free(TITLES), ...rewards.title]),
        achievements: new Set(states.filter((s) => s.unlocked).map((s) => s.def.id)),
      },
      FREE,
    );
    const stats = computeStats(facts.games, facts.archive);
    return buildPublicProfile(profile, name, levelInfo(totalXp(facts.games, facts.archive, facts.puzzle)).level, stats.wins, stats.losses);
  } catch {
    return defaultPublicProfile(name);
  }
}

/** Profil d'un joueur dont on ne reçoit rien (ou rien de valide) : avatar de départ, niveau 1, sans succès. */
export function defaultPublicProfile(name: string): PublicProfile {
  return buildPublicProfile(defaultProfile(), cleanName(name) || 'Joueur', 1, 0, 0);
}

/** La carte du robot : fixe, la même à chaque partie. */
export function robotPublicProfile(name = 'Robot'): PublicProfile {
  return {
    avatar: sanitizeAvatar({ species: 'robot', fur: 'gris', eyes: 'grands', mouth: 'neutre', hat: 'casque', cheeks: 'aucune', bgShape: 'hexagone', bgColor: 'nuit', bgPattern: 'rayons', outfit: 'bleu' }),
    frame: 'simple',
    banner: 'quadrille',
    name: cleanName(name) || 'Robot',
    title: 'casseur',
    level: 20,
    featured: ['bot-10', 'claims-25', 'spells-10'],
    wins: 120,
    losses: 80,
    cry: 'Calcul de ta défaite en cours.',
    accent: DEFAULT_ACCENT,
  };
}

export interface VersusCard {
  place: number;
  /** Le nom affiché : celui du salon (l'hôte fait autorité), pas celui que le profil déclare. */
  name: string;
  profile: PublicProfile;
  me: boolean;
  /** Le profil reçu était absent ou invalide. */
  fallback: boolean;
  /** Mon bilan contre ce joueur (carrière locale, parties en ligne), null s'il n'y a aucune partie. */
  record: { wins: number; losses: number } | null;
}

const keyOf = (name: string) => name.trim().toLocaleLowerCase('fr-FR');

/** Mon bilan contre `name` d'après les bilans par ami (null : jamais affronté). */
export function recordAgainst(friends: readonly FriendRecord[], name: string): { wins: number; losses: number } | null {
  const k = keyOf(name);
  if (!k) return null;
  const f = friends.find((x) => keyOf(x.name) === k);
  return f && f.games > 0 ? { wins: f.wins, losses: f.losses } : null;
}

/** Texte du bilan face à face : « 3 – 2 contre Léa ». */
export function recordText(r: { wins: number; losses: number }, name: string): string {
  return `${r.wins} – ${r.losses} contre ${name}`;
}

/** Ratio V/D en pourcentage de victoires (« 60 % »), « - » sans partie. */
export function winPercent(wins: number, losses: number): string {
  const total = wins + losses;
  return total === 0 ? '-' : `${Math.round((wins / total) * 100)} %`;
}

/**
 * Cartes d'une partie en ligne, dans l'ordre des places. Chaque profil reçu est pris tel quel (déjà validé
 * à la réception) ; un profil absent donne la carte par défaut au nom du salon.
 */
export function onlineCards(session: PlayerSession, friends: readonly FriendRecord[]): VersusCard[] {
  const n = Math.min(MAX_PLAYERS, session.playerCount);
  const cards: VersusCard[] = [];
  for (let i = 0; i < n; i++) {
    const place = i as PlayerSession['state']['me'];
    const name = session.nameOf(place);
    const got = session.profileOf(place);
    const me = place === session.state.me;
    cards.push({
      place: i,
      name,
      profile: got ? { ...got, name } : defaultPublicProfile(name),
      me,
      fallback: !got,
      record: me ? null : recordAgainst(friends, name),
    });
  }
  return cards;
}

/** Cartes d'une partie contre le robot ou à deux sur un téléphone. */
export function pairCards(mode: 'bot' | 'local', mine: PublicProfile, names: [string, string]): VersusCard[] {
  // Un seul téléphone : personne n'est « toi » en particulier ; contre le robot, c'est le joueur de l'appareil.
  const first: VersusCard = { place: 0, name: names[0], profile: { ...mine, name: names[0] }, me: mode === 'bot', fallback: false, record: null };
  const second: VersusCard =
    mode === 'bot'
      ? { place: 1, name: names[1], profile: robotPublicProfile(names[1]), me: false, fallback: false, record: null }
      : { place: 1, name: names[1], profile: defaultPublicProfile(names[1]), me: false, fallback: true, record: null };
  return [first, second];
}
