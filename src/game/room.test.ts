/**
 * Partie publiée en ligne, côté session, protocole et hub : places choisies par l'hôte, clé de reprise,
 * message `room`, retrait d'un joueur connecté, noms modérés. Tout est conditionné à `state.room` : une
 * partie sans annonce se comporte comme avant.
 */
import { describe, expect, it } from 'vitest';
import { CLASSIC_SET } from '../config/pieces';
import { DEFAULT_SPELL_CONFIG, setHash } from '../engine';
import { HubGuest, HubHost, type RawLink } from '../net/hub';
import { isSeatKey, newRoomKey } from './lobby';
import { PROTOCOL_VERSION, parseMessage, type PlayerIndex } from './protocol';
import { PlayerSession, cleanRoom, freshState, newGameId, type RoomState } from './session';

const flush = async (rounds = 40) => {
  for (let i = 0; i < rounds; i++) await new Promise((r) => setTimeout(r, 0));
};

class FakeLink implements RawLink {
  peer: FakeLink | null = null;
  connected = false;
  onMessage: ((text: string) => void) | null = null;
  onStatus: ((connected: boolean) => void) | null = null;
  sent: string[] = [];
  sendRaw(text: string): boolean {
    const p = this.peer;
    if (!this.connected || !p) return false;
    this.sent.push(text);
    setTimeout(() => p.connected && p.onMessage?.(text), 0);
    return true;
  }
  close(): void {
    if (!this.connected) return;
    this.connected = false;
    this.onStatus?.(false);
    const p = this.peer;
    if (p?.connected) {
      p.connected = false;
      p.onStatus?.(false);
    }
  }
  static pair(): [FakeLink, FakeLink] {
    const a = new FakeLink();
    const b = new FakeLink();
    a.peer = b;
    b.peer = a;
    return [a, b];
  }
  open(): void {
    this.connected = true;
    this.peer!.connected = true;
    this.onStatus?.(true);
    this.peer!.onStatus?.(true);
  }
}

const room = (over: Partial<RoomState> = {}): RoomState => ({ key: newRoomKey(), seats: 3, name: 'La flotte de Léa', pub: true, since: 1, ...over });

function hostSession(r: RoomState | null = room()) {
  const state = freshState('online', 0, 'Léa', newGameId(), CLASSIC_SET, DEFAULT_SPELL_CONFIG);
  if (r) state.room = r;
  const host = new PlayerSession(state);
  const hub = new HubHost((hello) => host.admit(hello));
  host.attach(hub);
  return { host, hub };
}

async function addGuest(host: PlayerSession, hub: HubHost, name: string, withRoom = true, expectSet = true) {
  const state = freshState('online', 1, name, '', null);
  if (withRoom && host.state.room) state.room = { key: host.state.room.key, seats: host.state.room.seats, name: host.state.room.name, pub: true, ...(expectSet ? { expect: { set: setHash(CLASSIC_SET), mode: host.state.gameMode, limit: host.state.turnLimit ?? 0, spells: host.state.spellCfg.enabled } } : {}) };
  const guest = new PlayerSession(state);
  const [lh, lg] = FakeLink.pair();
  hub.addLink(lh);
  const gh = new HubGuest(lg, guest.hello);
  let rejected = '';
  let kicked: string | null = null;
  gh.onWelcome = (you, token, rk) => {
    guest.setIndex(you);
    guest.setToken(token);
    guest.setSeatKey(rk);
  };
  gh.onReject = (r) => (rejected = r);
  gh.onKicked = (r) => (kicked = r);
  guest.attach(gh);
  lg.open();
  await flush();
  return { guest, gh, lh, lg, rejected: () => rejected, kicked: () => kicked };
}

describe('protocole 10 : message room', () => {
  it('version', () => {
    expect(PROTOCOL_VERSION).toBeGreaterThanOrEqual(10);
  });

  it('lecture stricte : places 2 à 4, nom nettoyé, compte à rebours borné', () => {
    expect(parseMessage({ t: 'room', seats: 3, name: 'Chez\u0000 Léa', pub: true, cd: null })).toEqual({ t: 'room', seats: 3, name: 'Chez Léa', pub: true, cd: null });
    expect(parseMessage({ t: 'room', seats: 2, name: 'x', pub: false, cd: 3000 })).toEqual({ t: 'room', seats: 2, name: 'x', pub: false, cd: 3000 });
    for (const bad of [{ seats: 1 }, { seats: 5 }, { seats: 2.5 }, { seats: '3' }, { name: 42 }, { name: 'x'.repeat(200) }, { pub: 'oui' }, { cd: -1 }, { cd: 60_000 }, { cd: '3' }, { cd: undefined }]) {
      expect(parseMessage({ t: 'room', seats: 3, name: 'x', pub: true, cd: null, ...bad }), JSON.stringify(bad)).toBeNull();
    }
  });

  it('un invité ignore un message room qui ne vient pas de l’hôte', async () => {
    const { host, hub } = hostSession(room({ seats: 4 }));
    const a = await addGuest(host, hub, 'Bo');
    const b = await addGuest(host, hub, 'Cy');
    expect(a.guest.state.room!.seats).toBe(4);
    a.guest.receive({ t: 'room', seats: 2, name: 'Piratée', pub: false, cd: 5000 }, b.guest.state.me);
    expect(a.guest.state.room).toMatchObject({ seats: 4, name: 'La flotte de Léa' });
    expect(a.guest.countdownEnd).toBeNull();
  });
});

describe('places : le choix de l’hôte', () => {
  it('2, 3 ou 4 joueurs au total ; au-delà, « complète »', async () => {
    for (const seats of [2, 3, 4]) {
      const { host, hub } = hostSession(room({ seats }));
      const guests = [];
      for (let i = 0; i < 4; i++) guests.push(await addGuest(host, hub, `Invité ${i}`));
      expect(host.state.players).toHaveLength(seats);
      expect(guests.filter((g) => g.guest.connected)).toHaveLength(seats - 1);
      expect(guests.filter((g) => /complète/.test(g.rejected()))).toHaveLength(4 - (seats - 1));
      expect(guests.find((g) => g.rejected())?.rejected() ?? `(${seats} joueurs)`).toContain(`(${seats} joueurs)`);
    }
  });

  it('sans partie publiée, rien ne change : 4 places, pas de clé de reprise dans l’accueil', async () => {
    const { host, hub } = hostSession(null);
    expect(host.seats).toBe(4);
    const adm = host.admit({ me: null, gameId: '', name: 'Bo' });
    expect(adm).toEqual({ ok: true, index: 1, token: expect.any(String) });
    expect(adm.ok && 'rk' in adm).toBe(false);
    const g = await addGuest(host, hub, 'Cy', false);
    expect(g.guest.state.room).toBeUndefined();
    expect(g.lh.sent.some((t) => t.includes('"rk"'))).toBe(false);
  });
});

describe('clé secrète de reprise d’une place', () => {
  it('donnée dans l’accueil, gardée des deux côtés, différente pour chaque place et du canal public', async () => {
    const { host, hub } = hostSession(room({ seats: 4 }));
    const a = await addGuest(host, hub, 'Bo');
    const b = await addGuest(host, hub, 'Cy');
    const ka = a.guest.state.room!.seat!;
    const kb = b.guest.state.room!.seat!;
    expect(isSeatKey(ka) && isSeatKey(kb)).toBe(true);
    expect(ka).not.toBe(kb);
    expect(ka).toBe(host.state.players[1].rk);
    expect(kb).toBe(host.state.players[2].rk);
    expect(ka).not.toBe(host.state.room!.key);
    // elle revient à la reconnexion, et survit à une revanche
    expect(host.admit(a.guest.hello)).toMatchObject({ ok: true, index: 1, rk: ka });
    host.launch();
    await flush();
    host.startNewGame();
    await flush();
    expect(host.state.players[1].rk).toBe(ka);
    expect(a.guest.state.room!.seat).toBe(ka);
    expect(host.state.room!.key).toBe(a.guest.state.room!.key);
  });

  it('un invité n’accepte qu’une clé bien formée', async () => {
    const { host, hub } = hostSession();
    const a = await addGuest(host, hub, 'Bo');
    const before = a.guest.state.room!.seat;
    a.guest.setSeatKey('<script>');
    a.guest.setSeatKey(undefined);
    a.guest.setSeatKey('s123');
    expect(a.guest.state.room!.seat).toBe(before);
  });

  it('sauvegarde : la partie publiée est relue, une valeur abîmée est oubliée sans perdre la partie', () => {
    const store = new Map<string, string>();
    const kv = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
    const state = freshState('online', 0, 'Léa', newGameId(), CLASSIC_SET);
    state.room = room({ seats: 2 });
    new PlayerSession(state, kv, 'k').persist();
    expect(PlayerSession.load(kv, 'k')!.state.room).toEqual(state.room);
    const raw = JSON.parse(store.get('k')!);
    raw.room = { key: '<img>', seats: 99, name: 42, pub: 'oui' };
    store.set('k', JSON.stringify(raw));
    const loaded = PlayerSession.load(kv, 'k')!;
    expect(loaded).not.toBeNull();
    expect(loaded.state.room).toBeUndefined();
    expect(cleanRoom({ key: state.room.key, seats: 3, name: 'x', pub: true, seat: 'faux', expect: { set: 1 } })).toEqual({ key: state.room.key, seats: 3, name: 'x', pub: true });
    for (const bad of [null, 42, [], {}, { key: 'x', seats: 2, name: 'x', pub: true }, { key: state.room.key, seats: 1, name: 'x', pub: true }]) expect(cleanRoom(bad)).toBeNull();
  });
});

describe('compte à rebours', () => {
  it('annoncé par l’hôte, vu par les invités, annulable, effacé au lancement', async () => {
    const { host, hub } = hostSession();
    const a = await addGuest(host, hub, 'Bo');
    host.setCountdown(3000);
    await flush();
    expect(host.countdownEnd).not.toBeNull();
    expect(a.guest.countdownEnd).toBeGreaterThan(Date.now() + 2000);
    expect(a.guest.countdownEnd).toBeLessThanOrEqual(Date.now() + 3100);
    host.setCountdown(null);
    await flush();
    expect(a.guest.countdownEnd).toBeNull();
    host.setCountdown(3000);
    await flush();
    host.launch();
    await flush();
    expect(host.countdownEnd).toBeNull();
    expect(a.guest.countdownEnd).toBeNull();
    expect(a.guest.state.launched).toBe(true);
  });

  it('un joueur qui arrive pendant le compte à rebours le reçoit ; un invité ne peut pas en lancer un', async () => {
    const { host, hub } = hostSession(room({ seats: 4 }));
    const a = await addGuest(host, hub, 'Bo');
    a.guest.setCountdown(3000);
    await flush();
    expect(host.countdownEnd).toBeNull();
    host.setCountdown(3000);
    const b = await addGuest(host, hub, 'Cy');
    expect(b.guest.countdownEnd).not.toBeNull();
  });
});

describe('retirer un joueur connecté', () => {
  it('il est prévenu (bye), son lien est fermé, sa place et sa clé sont oubliées ; les suivants avancent', async () => {
    const { host, hub } = hostSession(room({ seats: 4 }));
    const a = await addGuest(host, hub, 'Bo');
    const b = await addGuest(host, hub, 'Cy');
    const oldKey = host.state.players[1].rk;
    expect(host.kick(1)).toBe(true);
    await flush();
    await new Promise((r) => setTimeout(r, 350));
    expect(a.kicked()).toMatch(/retiré/);
    expect(a.guest.connected).toBe(false);
    expect(a.lh.connected).toBe(false);
    expect(host.state.players.map((p) => p.name)).toEqual(['Léa', 'Cy']);
    expect(host.state.players.some((p) => p.rk === oldKey)).toBe(false);
    expect(b.guest.state.me).toBe(1);
    expect(b.guest.state.players.map((p) => p.name)).toEqual(['Léa', 'Cy']);
    expect(host.isOnline(1)).toBe(true);
    // son ancien jeton ne vaut plus rien
    expect(host.admit(a.guest.hello).ok).toBe(false);
  });

  it('refusé pour l’hôte, une place inconnue, ou une partie lancée ; l’ancien retrait d’un joueur hors ligne marche toujours', async () => {
    const { host, hub } = hostSession(room({ seats: 4 }));
    const a = await addGuest(host, hub, 'Bo');
    await addGuest(host, hub, 'Cy');
    expect(host.kick(0)).toBe(false);
    expect(host.kick(3 as PlayerIndex)).toBe(false);
    host.removeSlot(1); // en ligne : sans effet, comme avant
    expect(host.state.players).toHaveLength(3);
    a.gh.close();
    await flush();
    host.removeSlot(1);
    expect(host.state.players.map((p) => p.name)).toEqual(['Léa', 'Cy']);
    host.launch();
    expect(host.kick(1)).toBe(false);
    expect(a.guest.kick(0)).toBe(false);
  });

  it('un « bye » avant l’accueil, ou venu d’un invité, n’a aucun effet', async () => {
    const { host, hub } = hostSession();
    const a = await addGuest(host, hub, 'Bo');
    a.lg.sendRaw(JSON.stringify({ t: 'bye', reason: 'dehors' })); // un invité ne retire personne
    await flush();
    expect(host.state.players).toHaveLength(2);
    expect(host.isOnline(1)).toBe(true);
  });
});

describe('noms dans une partie publiée', () => {
  it('un prénom grossier ou truqué reçu d’un inconnu est remplacé, chez l’hôte comme chez les autres', async () => {
    const { host, hub } = hostSession(room({ seats: 4 }));
    const a = await addGuest(host, hub, 'Connard');
    const b = await addGuest(host, hub, 'Bo');
    expect(host.state.players.map((p) => p.name)).toEqual(['Léa', 'Joueur', 'Bo']);
    expect(b.guest.state.players.map((p) => p.name)).toEqual(['Léa', 'Joueur', 'Bo']);
    expect(a.guest.state.myName).toBe('Connard'); // son propre téléphone garde ce qu'il a tapé
    expect(host.nameOf(1)).toBe('Joueur');
  });

  it('hors partie publiée (entre amis, comme avant), les noms ne sont pas touchés', async () => {
    const { host, hub } = hostSession(null);
    await addGuest(host, hub, 'Connard', false);
    expect(host.state.players[1].name).toBe('Connard');
  });
});

describe('rejoindre vaut acceptation du jeu annoncé', () => {
  it('jeu, mode, chrono et sorts conformes à la fiche : accepté sans écran', async () => {
    const { host, hub } = hostSession();
    const a = await addGuest(host, hub, 'Bo');
    expect(a.guest.state.pieceSet?.name).toBe('Classique');
    expect(a.guest.state.proposedSet).toBeNull();
    host.launch();
    await flush();
    expect(a.guest.phase).toBe('setup');
    expect(host.state.players[1].setHash).toBe(host.mySetHash);
  });

  it('sans fiche (pas de `expect`) : l’écran « accepter / refuser » d’avant', async () => {
    const { host, hub } = hostSession();
    const a = await addGuest(host, hub, 'Bo', true, false);
    host.launch();
    await flush();
    expect(a.guest.phase).toBe('review');
    a.guest.refuseProposedSet();
    await flush();
    expect(host.state.players[1].refused).toBe(true);
  });

  it('un seul réglage différent de la fiche suffit à ne rien accepter d’office', async () => {
    for (const patch of [{ mode: 'fog' as const }, { limit: 60 }, { spells: true }, { set: 'ffffffffffffffff' }]) {
      const { host, hub } = hostSession();
      const state = freshState('online', 1, 'Bo', '', null);
      state.room = { key: host.state.room!.key, seats: 3, name: 'x', pub: true, expect: { set: setHash(CLASSIC_SET), mode: 'standard', limit: 0, spells: false, ...patch } };
      const guest = new PlayerSession(state);
      const [lh, lg] = FakeLink.pair();
      hub.addLink(lh);
      const gh = new HubGuest(lg, guest.hello);
      gh.onWelcome = (you, token) => {
        guest.setIndex(you);
        guest.setToken(token);
      };
      guest.attach(gh);
      lg.open();
      await flush();
      host.launch();
      await flush();
      expect(guest.phase, JSON.stringify(patch)).toBe('review');
    }
  });
});
