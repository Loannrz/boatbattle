/**
 * Vue d'ensemble du profil : assemble profil enregistré, carrière, succès, niveau et statistiques.
 * Module pur (stockage injecté). Sert à l'écran Profil, à l'accueil et à la notification de fin de partie.
 */

import { checkAchievements, unlockedRewards, type AchievementState, type Facts } from './achievements';
import { syncCareerFull, type GameSummary } from './career';
import { DEFAULT_BANNER, DEFAULT_FRAME, DEFAULT_TITLE, FRAMES, BANNERS, TITLES } from './cosmetics';
import { computeStats, favoriteMode, favoriteShape, friendRecords, rivalOf, type FavoriteMode, type FavoriteShape, type FriendRecord, type PlayerStats } from './playerStats';
import { buildPublicProfile, enforceUnlocked, loadProfile, type Profile, type PublicProfile, type Unlocked } from './profile';
import type { KeyValueStore } from './session';
import { levelInfo, totalXp, type LevelInfo } from './xp';

export interface ProfileView {
  profile: Profile;
  games: GameSummary[];
  states: AchievementState[];
  newly: AchievementState[];
  unlocked: Unlocked;
  stats: PlayerStats;
  level: LevelInfo;
  shape: FavoriteShape | null;
  mode: FavoriteMode | null;
  friends: FriendRecord[];
  rival: FriendRecord | null;
}

/** Valeurs de départ de chaque cosmétique (toujours disponibles). */
export const FREE = { frame: DEFAULT_FRAME, banner: DEFAULT_BANNER, title: DEFAULT_TITLE } as const;

function unlockedSets(states: readonly AchievementState[]): Unlocked {
  const rewards = unlockedRewards(states);
  const free = (list: readonly { id: string; free?: boolean }[]) => list.filter((c) => c.free).map((c) => c.id);
  return {
    frame: new Set([...free(FRAMES), ...rewards.frame]),
    banner: new Set([...free(BANNERS), ...rewards.banner]),
    title: new Set([...free(TITLES), ...rewards.title]),
    achievements: new Set(states.filter((s) => s.unlocked).map((s) => s.def.id)),
  };
}

/**
 * Charge tout. Les succès sont recalculés et la mémoire des déblocages mise à jour ; `newly` liste ceux
 * qui n'avaient pas encore été annoncés (voir checkAchievements). Le profil renvoyé ne porte que des
 * cosmétiques débloqués ; s'il a dû être corrigé, il est renvoyé corrigé (l'appelant peut le réenregistrer).
 */
export function loadProfileView(store: KeyValueStore, facts?: Facts): ProfileView {
  const games = facts ? [...facts.games] : syncCareerFull(store).games;
  const archive = facts ? facts.archive : syncCareerFull(store).archive;
  const { states, newly } = checkAchievements(store, facts);
  const unlocked = unlockedSets(states);
  const profile = enforceUnlocked(loadProfile(store), unlocked, FREE);
  const stats = computeStats(games, archive);
  const friends = friendRecords(games);
  return {
    profile,
    games,
    states,
    newly,
    unlocked,
    stats,
    level: levelInfo(totalXp(games, archive)),
    shape: favoriteShape(games, archive),
    mode: favoriteMode(games, archive),
    friends,
    rival: rivalOf(friends),
  };
}

/** Profil public prêt à envoyer (ou à prévisualiser) à partir d'une vue et du prénom du joueur. */
export function publicProfileOf(view: Pick<ProfileView, 'profile' | 'level' | 'stats'>, name: string): PublicProfile {
  return buildPublicProfile(view.profile, name, view.level.level, view.stats.wins, view.stats.losses);
}
