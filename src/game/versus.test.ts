/**
 * Écran de combat : échange des profils publics dans le salon (2 et 3 joueurs), profil absent / invalide / trop long,
 * reconnexion, robot, version du protocole, lancement.
 */
import { describe, expect, it } from 'vitest';
import { CLASSIC_SET } from '../config/pieces';
import { DEFAULT_SPELL_CONFIG, seededRandom } from '../engine';
import { PROTOCOL_VERSION, parseMessage, type PlayerIndex } from './protocol';
import { MAX_PUBLIC_JSON, ProfileLimiter, buildPublicProfile, defaultProfile, parsePublicProfile, serializePublicProfile, type PublicProfile } from './profile';
import { PlayerSession, freshState, newGameId, type SessionEvent } from './session';
import { createLocalHub, type LocalHub } from './transport';
import { defaultPublicProfile, onlineCards, pairCards, recordAgainst, recordText, robotPublicProfile, winPercent } from './versus';

const flush = async (rounds = 30) => {
  for (let i = 0; i < rounds; i++) await new Promise((r) => setTimeout(r, 0));
};
const cfg = { ...DEFAULT_SPELL_CONFIG, enabled: true, everyTurns: 0, onSink: false };
const NAMES = ['Ana', 'Bo', 'Cy', 'Dee'];

const profileOf = (name: string, level: number, wins: number, losses: number): PublicProfile => {
  const p = defaultProfile();
  p.cry = `Cri de ${name}`;
  p.featured = ['first-win'];
  return buildPublicProfile(p, name, level, wins, losses);
};

function events(s: PlayerSession): SessionEvent[] {
  const out: SessionEvent[] = [];
  s.onEvent((e) => out.push(e));
  return out;
}

/** Hôte + invités reliés par un hub en mémoire, chacun avec son profil ; personne n'a encore lancé la partie. */
async function lobby(n: number, hub: LocalHub = createLocalHub(n)) {
  const sessions: PlayerSession[] = [];
  sessions.push(new PlayerSession(freshState('online', 0, NAMES[0], newGameId(), CLASSIC_SET, cfg), null, '', seededRandom(1)));
  for (let i = 1; i < n; i++) sessions.push(new PlayerSession(freshState('online', i as PlayerIndex, NAMES[i], '', null), null, '', seededRandom(100 + i)));
  const evs = sessions.map(events);
  sessions.forEach((s, i) => s.setMyProfile(profileOf(NAMES[i], 3 + i, 10 + i, 4)));
  // Comme sur le vrai hub : chaque invité se connecte l'un après l'autre et l'hôte en est averti (`onPeer`).
  for (let i = 1; i < n; i++) hub.ports[i].connected = false;
  sessions.forEach((s, i) => s.attach(hub.ports[i]));
  for (let i = 1; i < n; i++) {
    hub.setConnected(i as PlayerIndex, true);
    await flush(5);
  }
  await flush();
  return { sessions, hub, evs };
}

describe('profils : protocole', () => {
  it('la version du protocole est au moins 9 (message `profile`)', () => {
    expect(PROTOCOL_VERSION).toBeGreaterThanOrEqual(9);
  });

  it('un profil valide passe, un profil invalide ou trop long devient null sans refuser le message', () => {
    const good = serializePublicProfile(profileOf('Léa', 5, 3, 2));
    expect(parseMessage({ t: 'profile', p: good })).toEqual({ t: 'profile', who: undefined, p: good });
    expect(parseMessage({ t: 'profile', p: '{"v":1}' })).toMatchObject({ t: 'profile', p: null });
    expect(parseMessage({ t: 'profile', p: 'pas du json' })).toMatchObject({ p: null });
    expect(parseMessage({ t: 'profile', p: null })).toMatchObject({ p: null });
    const long = good.slice(0, -1) + ' '.repeat(MAX_PUBLIC_JSON) + '}';
    expect(long.length).toBeGreaterThan(MAX_PUBLIC_JSON);
    expect(parseMessage({ t: 'profile', p: long })).toMatchObject({ p: null });
    // forme du message elle-même fausse : refus
    expect(parseMessage({ t: 'profile', p: 12 })).toBeNull();
    expect(parseMessage({ t: 'profile' })).toBeNull();
    expect(parseMessage({ t: 'profile', p: good, who: 9 })).toBeNull();
  });

  it('le plus gros profil possible reste sous la limite', () => {
    const p = defaultProfile();
    p.cry = 'é'.repeat(40);
    p.featured = ['first-win', 'wins-10', 'wins-50'];
    const json = serializePublicProfile(buildPublicProfile(p, 'W'.repeat(20), 99, 100000, 100000));
    expect(json.length).toBeLessThanOrEqual(MAX_PUBLIC_JSON);
    expect(parsePublicProfile(json)).not.toBeNull();
  });
});

describe('profils : échange dans le salon', () => {
  it('à deux : chacun reçoit le profil de l’autre', async () => {
    const { sessions: [a, b] } = await lobby(2);
    expect(a.profileOf(1)).toEqual(profileOf('Bo', 4, 11, 4));
    expect(b.profileOf(0)).toEqual(profileOf('Ana', 3, 10, 4));
    expect(a.profileOf(0)).toEqual(profileOf('Ana', 3, 10, 4)); // le mien aussi
  });

  it('à trois : chacun reçoit ceux des deux autres (l’hôte relaie)', async () => {
    const { sessions: [a, b, c] } = await lobby(3);
    for (const [s, me] of [[a, 0], [b, 1], [c, 2]] as const) {
      for (let i = 0; i < 3; i++) expect(s.profileOf(i as PlayerIndex), `vu par ${me}, joueur ${i}`).toEqual(profileOf(NAMES[i], 3 + i, 10 + i, 4));
    }
  });

  it('les cartes suivent les places, avec le nom du salon', async () => {
    const { sessions: [a, b] } = await lobby(3);
    a.launch(); // la liste complète des joueurs part avec le lancement
    await flush();
    const cards = onlineCards(b, [{ name: 'Ana', wins: 3, losses: 2, games: 5 }]);
    expect(cards.map((c) => c.name)).toEqual(['Ana', 'Bo', 'Cy']);
    expect(cards.map((c) => c.me)).toEqual([false, true, false]);
    expect(cards[0].record).toEqual({ wins: 3, losses: 2 });
    expect(cards[1].record).toBeNull();
    expect(cards.every((c) => !c.fallback)).toBe(true);
  });

  it('un profil modifié est renvoyé et remplace l’ancien (revanche : nouveaux chiffres)', async () => {
    const { sessions: [a, b, c] } = await lobby(3);
    b.setMyProfile(profileOf('Bo', 5, 20, 4));
    await flush();
    expect(a.profileOf(1)?.wins).toBe(20);
    expect(c.profileOf(1)?.wins).toBe(20);
  });

  it('un profil absent ou invalide donne le profil par défaut, sans erreur ni refus', async () => {
    const { sessions: [a, b, c], hub, evs } = await lobby(3);
    // Cy envoie n'importe quoi à l'hôte
    hub.deliver(2, 0, JSON.stringify({ t: 'profile', p: '{"v":1,"n":"x"}' }));
    await flush();
    expect(a.profileOf(2)).toBeNull();
    expect(b.profileOf(2)).toBeNull(); // relayé comme « inconnu »
    const card = onlineCards(a, [])[2];
    expect(card.fallback).toBe(true);
    expect(card.profile).toEqual(defaultPublicProfile('Cy'));
    expect(card.profile.level).toBe(1);
    expect(card.profile.featured).toEqual([]);
    for (const list of evs) expect(list.filter((e) => e.type === 'error' && /profil/i.test(e.message))).toEqual([]);
    expect(a.launch()).toBe(true); // la partie n'est pas bloquée
    await flush();
    expect(c.state.launched).toBe(true);
  });

  it('un profil trop long est refusé (profil par défaut chez les autres)', async () => {
    const { sessions: [a, b], hub, evs } = await lobby(2);
    expect(b.profileOf(0)).not.toBeNull();
    hub.deliver(0, 1, JSON.stringify({ t: 'profile', p: serializePublicProfile(profileOf('Ana', 3, 1, 1)) + ' '.repeat(2000) }));
    await flush();
    expect(b.profileOf(0)).toBeNull();
    expect(a.profileOf(1)).not.toBeNull();
    expect(evs[1].filter((e) => e.type === 'error')).toEqual([]);
  });

  it('un invité ne peut pas parler au nom d’un autre (`who` ignoré de l’hôte, et d’un invité)', async () => {
    const { sessions: [a, b, c], hub } = await lobby(3);
    const forged = serializePublicProfile(profileOf('Faux', 99, 99, 0));
    hub.deliver(1, 0, JSON.stringify({ t: 'profile', who: 2, p: forged })); // l'hôte refuse
    hub.deliver(1, 2, JSON.stringify({ t: 'profile', who: 0, p: forged })); // un invité n'est pas l'hôte
    await flush();
    expect(a.profileOf(2)?.name).toBe('Cy');
    expect(c.profileOf(0)?.name).toBe('Ana');
    expect(b.profileOf(2)?.name).toBe('Cy');
  });

  it('reconnexion : un invité qui revient (téléphone rechargé) reçoit à nouveau les profils des autres', async () => {
    const { sessions: [a, b], hub } = await lobby(3);
    hub.setConnected(2, false);
    await flush();
    const c2 = new PlayerSession(freshState('online', 2, NAMES[2], '', null), null, '', seededRandom(7));
    c2.setMyProfile(profileOf('Cy', 5, 12, 4));
    c2.attach(hub.ports[2]);
    hub.setConnected(2, true);
    await flush();
    expect(c2.profileOf(0)?.name).toBe('Ana');
    expect(c2.profileOf(1)?.name).toBe('Bo');
    expect(a.profileOf(2)?.name).toBe('Cy');
    expect(b.profileOf(2)?.name).toBe('Cy');
  });

  it('le lancement émet `launched` chez tous, une seule fois', async () => {
    const { sessions, evs } = await lobby(3);
    expect(sessions[0].launch()).toBe(true);
    await flush();
    for (const list of evs) expect(list.filter((e) => e.type === 'launched')).toHaveLength(1);
  });

  it('les profils ne vont pas dans le journal ni dans la sauvegarde', async () => {
    const { sessions: [a] } = await lobby(2);
    expect(JSON.stringify(a.state)).not.toContain('Cri de');
  });
});

describe('profils : robot et un seul téléphone', () => {
  it('le robot a une carte fixe et valide', () => {
    const r = robotPublicProfile();
    expect(r.avatar.species).toBe('robot');
    expect(parsePublicProfile(serializePublicProfile(r))).toEqual(r);
    expect(robotPublicProfile()).toEqual(r);
    expect(r.level).toBeGreaterThan(1);
  });

  it('contre le robot : ma carte « Toi », puis le robot', () => {
    const cards = pairCards('bot', profileOf('Moi', 7, 8, 2), ['Moi', 'Robot']);
    expect(cards.map((c) => [c.name, c.me])).toEqual([['Moi', true], ['Robot', false]]);
    expect(cards[1].profile.avatar.species).toBe('robot');
  });

  it('un seul téléphone : le deuxième joueur a un profil par défaut à son nom, personne n’est « Toi »', () => {
    const cards = pairCards('local', profileOf('Moi', 7, 8, 2), ['Moi', 'Zoé']);
    expect(cards[1].profile).toEqual(defaultPublicProfile('Zoé'));
    expect(cards[1].fallback).toBe(true);
    expect(cards.some((c) => c.me)).toBe(false);
  });
});

describe('bilan face à face', () => {
  const friends = [
    { name: 'Léa', wins: 3, losses: 2, games: 5 },
    { name: 'Tom', wins: 0, losses: 0, games: 0 },
  ];
  it('trouve l’adversaire sans tenir compte des majuscules, null s’il est inconnu', () => {
    expect(recordAgainst(friends, 'léa')).toEqual({ wins: 3, losses: 2 });
    expect(recordAgainst(friends, 'Tom')).toBeNull();
    expect(recordAgainst(friends, 'Max')).toBeNull();
    expect(recordAgainst(friends, '  ')).toBeNull();
  });
  it('textes', () => {
    expect(recordText({ wins: 3, losses: 2 }, 'Léa')).toBe('3 – 2 contre Léa');
    expect(winPercent(3, 1)).toBe('75 %');
    expect(winPercent(0, 0)).toBe('-');
    expect(winPercent(2, 0)).toBe('100 %');
  });
});

describe('profils : débit et dédoublonnage côté hôte', () => {
  /** Profils de la place `who` reçus par ce port depuis l'hôte (le port est espionné, la session reste intacte). */
  const spyRelays = (port: { onMessage: ((m: unknown, f: PlayerIndex) => void) | null }, who: number) => {
    const seen: string[] = [];
    const orig = port.onMessage;
    port.onMessage = (m, from) => {
      try {
        const x = JSON.parse(m as string) as { t: string; who?: number; p: string | null };
        if (x.t === 'profile' && x.who === who) seen.push(x.p ?? 'null');
      } catch {
        /* ignoré */
      }
      orig?.(m, from);
    };
    return seen;
  };

  it('un invité qui envoie 50 fois le même profil ne provoque qu’un relais', async () => {
    const { sessions: [a], hub } = await lobby(3);
    const seen = spyRelays(hub.ports[2], 1);
    const x = serializePublicProfile(profileOf('Bo', 9, 99, 1));
    for (let i = 0; i < 50; i++) hub.deliver(1, 0, JSON.stringify({ t: 'profile', p: x }));
    await flush();
    expect(seen).toEqual([x]);
    expect(a.profileOf(1)?.wins).toBe(99);
  });

  it('un invité qui alterne deux profils est limité', async () => {
    const { sessions: [a], hub } = await lobby(3);
    const seen = spyRelays(hub.ports[2], 1);
    const x = serializePublicProfile(profileOf('Bo', 9, 98, 1));
    const y = serializePublicProfile(profileOf('Bo', 9, 97, 1));
    for (let i = 0; i < 50; i++) hub.deliver(1, 0, JSON.stringify({ t: 'profile', p: i % 2 ? x : y }));
    await flush();
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.length).toBeLessThanOrEqual(5);
    expect(a.profileOf(1)).not.toBeNull();
  });

  it('l’hôte ne renvoie plus tous les profils à l’expéditeur à chaque message', async () => {
    const { hub } = await lobby(3);
    const seen = spyRelays(hub.ports[1], 2);
    hub.deliver(1, 0, JSON.stringify({ t: 'profile', p: serializePublicProfile(profileOf('Bo', 9, 5, 5)) }));
    await flush();
    expect(seen).toEqual([]);
  });

  it('le limiteur recharge avec le temps', () => {
    const l = new ProfileLimiter(2, 1000);
    expect([l.allow(1, 0), l.allow(1, 0), l.allow(1, 0)]).toEqual([true, true, false]);
    expect(l.allow(2, 0)).toBe(true); // une autre place a sa propre réserve
    expect(l.allow(1, 1000)).toBe(true);
    expect(l.allow(1, 1000)).toBe(false);
    l.reset(1);
    expect(l.allow(1, 1000)).toBe(true);
  });
});

describe('profils : place réutilisée', () => {
  it('B revient après le départ de A : la place 1 (reprise par C, profil invalide) est la carte par défaut, pas celle de A', async () => {
    const { sessions: [a, , b], hub } = await lobby(3);
    expect(b.profileOf(1)?.name).toBe('Bo'); // B (place 2) voit le profil de A (place 1)
    hub.setConnected(2, false); // B hors ligne
    hub.setConnected(1, false); // A part
    await flush();
    const adm = a.admit({ me: null, gameId: '', name: 'Cy' });
    expect(adm).toMatchObject({ ok: true, index: 1 });
    const c = new PlayerSession(freshState('online', 1, 'Cy', '', null), null, '', seededRandom(8));
    c.attach(hub.ports[1]);
    hub.setConnected(1, true);
    await flush();
    hub.deliver(1, 0, JSON.stringify({ t: 'profile', p: '{"v":1,"n":"x"}' })); // profil invalide
    await flush();
    expect(a.profileOf(1)).toBeNull();
    hub.setConnected(2, true); // B revient
    await flush();
    expect(b.profileOf(1)).toBeNull(); // plus celui de l'ancien occupant
  });

  it('un nouvel occupant efface l’ancien profil chez les invités présents dès son admission', async () => {
    const { sessions: [a, , c], hub } = await lobby(3);
    expect(c.profileOf(1)).not.toBeNull();
    hub.setConnected(1, false);
    await flush();
    a.admit({ me: null, gameId: '', name: 'Dan' });
    await flush();
    expect(c.profileOf(1)).toBeNull();
  });
});
