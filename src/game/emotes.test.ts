/**
 * Réactions émojis : relais de l'hôte avec le bon expéditeur, liste autorisée, limite de débit,
 * aucun effet sur le journal / le tour / le chrono / la sauvegarde, pas d'usurpation.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLASSIC_SET } from '../config/pieces';
import { DEFAULT_SPELL_CONFIG, catalogOf, randomPlacement, seededRandom } from '../engine';
import { HubGuest, HubHost, type RawLink } from '../net/hub';
import { EMOTES, EMOTE_RECV_MS, EMOTE_SEND_MS, EmoteLimiter, isEmoteId } from './emotes';
import { parseMessage } from './protocol';
import { PlayerSession, freshState, newGameId, type KeyValueStore, type SessionEvent } from './session';

const cat = catalogOf(CLASSIC_SET);
const cfg = { ...DEFAULT_SPELL_CONFIG, enabled: true, everyTurns: 0, onSink: false };
const flush = async (rounds = 20) => {
  for (let i = 0; i < rounds; i++) await vi.advanceTimersByTimeAsync(1);
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

class FakeLink implements RawLink {
  peer: FakeLink | null = null;
  connected = false;
  onMessage: ((text: string) => void) | null = null;
  onStatus: ((connected: boolean) => void) | null = null;
  sendRaw(text: string): boolean {
    const p = this.peer;
    if (!this.connected || !p) return false;
    setTimeout(() => p.connected && p.onMessage?.(text), 0);
    return true;
  }
  close(): void {
    this.connected = false;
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

interface Emote {
  from: number;
  id: number;
}
const emotesOf = (s: PlayerSession): Emote[] => {
  const out: Emote[] = [];
  s.onEvent((e: SessionEvent) => e.type === 'emote' && out.push({ from: e.from, id: e.id }));
  return out;
};

function memoryStore(): KeyValueStore & { writes: number } {
  const data = new Map<string, string>();
  const st = {
    writes: 0,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => {
      st.writes++;
      data.set(k, v);
    },
    removeItem: (k: string) => void data.delete(k),
  };
  return st;
}

/** Hôte + `n - 1` invités en étoile, salon ouvert. `raw[i]` = lien brut de l'invité i + 1 (pour envoyer des enveloppes truquées). */
async function star(n: number) {
  const host = new PlayerSession(freshState('online', 0, 'Hôte', newGameId(), CLASSIC_SET, cfg), memoryStore(), 'h', seededRandom(3));
  const hub = new HubHost((hello) => host.admit(hello));
  host.attach(hub);
  const guests: PlayerSession[] = [];
  const raw: FakeLink[] = [];
  for (let i = 1; i < n; i++) {
    const g = new PlayerSession(freshState('online', 1, `Invité ${i}`, '', null), memoryStore(), `g${i}`, seededRandom(50 + i));
    const [lh, lg] = FakeLink.pair();
    hub.addLink(lh);
    const gh = new HubGuest(lg, g.hello);
    gh.onWelcome = (you, token) => {
      g.setIndex(you);
      g.setToken(token);
    };
    g.attach(gh);
    lg.open();
    await flush();
    guests.push(g);
    raw.push(lg);
  }
  return { host, guests, raw };
}

describe('réactions émojis : liste et validation', () => {
  it('la liste a une vingtaine d’émojis distincts et on n’accepte que leur index', () => {
    expect(EMOTES.length).toBe(20);
    expect(new Set(EMOTES).size).toBe(EMOTES.length);
    expect(isEmoteId(0)).toBe(true);
    expect(isEmoteId(EMOTES.length - 1)).toBe(true);
    for (const bad of [-1, EMOTES.length, 1.5, '3', '😂', null, undefined, NaN, {}]) expect(isEmoteId(bad)).toBe(false);
  });

  it('un message emote hors liste ou avec du texte est ignoré', () => {
    expect(parseMessage({ t: 'emote', id: 4 })).toEqual({ t: 'emote', id: 4 });
    for (const bad of [{ t: 'emote' }, { t: 'emote', id: 99 }, { t: 'emote', id: -1 }, { t: 'emote', id: '😂' }, { t: 'emote', id: 1.2 }, { t: 'emote', emoji: '😂' }]) expect(parseMessage(bad)).toBeNull();
  });
});

describe('réactions émojis : limite de débit', () => {
  it('un par délai et par joueur, indépendamment pour chaque joueur', () => {
    const l = new EmoteLimiter(EMOTE_SEND_MS);
    expect(l.allow(1, 0)).toBe(true);
    expect(l.allow(1, 500)).toBe(false);
    expect(l.allow(2, 500)).toBe(true);
    expect(l.allow(1, 999)).toBe(false);
    expect(l.allow(1, 1000)).toBe(true);
  });

  it('à l’envoi : le deuxième émoji dans la seconde est refusé, puis ça repart', async () => {
    const { guests } = await star(2);
    const g = guests[0];
    expect(g.sendEmote(2)).toBe('ok');
    expect(g.sendEmote(3)).toBe('rate');
    await vi.advanceTimersByTimeAsync(EMOTE_SEND_MS);
    expect(g.sendEmote(3)).toBe('ok');
    expect(g.sendEmote(99)).toBe('invalid');
  });

  it('au relais : un invité qui inonde (liens truqués) ne fait passer qu’un émoji par seconde', async () => {
    const { host, guests, raw } = await star(3);
    const seenHost = emotesOf(host);
    const seenOther = emotesOf(guests[1]);
    for (let i = 0; i < 6; i++) raw[0].sendRaw(JSON.stringify({ t: 'env', to: 'all', msg: { t: 'emote', id: i } }));
    await flush();
    expect(seenHost).toEqual([{ from: 1, id: 0 }]);
    expect(seenOther).toEqual([{ from: 1, id: 0 }]);
    await vi.advanceTimersByTimeAsync(EMOTE_RECV_MS);
    raw[0].sendRaw(JSON.stringify({ t: 'env', to: 'all', msg: { t: 'emote', id: 7 } }));
    await flush();
    expect(seenOther).toEqual([{ from: 1, id: 0 }, { from: 1, id: 7 }]);
  });
});

describe('réactions émojis : relais et expéditeur', () => {
  it('un invité envoie : l’hôte et l’autre invité voient le bon expéditeur, lui aussi se voit', async () => {
    const { host, guests } = await star(3);
    const seen = [emotesOf(host), emotesOf(guests[0]), emotesOf(guests[1])];
    expect(guests[1].sendEmote(5)).toBe('ok');
    await flush();
    expect(seen[0]).toEqual([{ from: 2, id: 5 }]);
    expect(seen[1]).toEqual([{ from: 2, id: 5 }]);
    expect(seen[2]).toEqual([{ from: 2, id: 5 }]); // confirmation pour l'expéditeur
  });

  it('l’hôte envoie : tous les invités reçoivent « de la place 0 »', async () => {
    const { host, guests } = await star(4);
    const seen = guests.map(emotesOf);
    expect(host.sendEmote(1)).toBe('ok');
    await flush();
    for (const s of seen) expect(s).toEqual([{ from: 0, id: 1 }]);
  });

  it('un invité ne peut pas usurper un autre expéditeur (champ from ignoré, place fixée par l’hôte)', async () => {
    const { host, guests, raw } = await star(3);
    const seenHost = emotesOf(host);
    const seenOther = emotesOf(guests[1]);
    raw[0].sendRaw(JSON.stringify({ t: 'env', to: 'all', from: 0, msg: { t: 'emote', id: 2 } }));
    await flush();
    await vi.advanceTimersByTimeAsync(EMOTE_RECV_MS);
    raw[0].sendRaw(JSON.stringify({ t: 'env', to: 'all', from: 2, sender: 2, msg: { t: 'emote', id: 3, from: 0 } }));
    await flush();
    expect(seenHost.map((e) => e.from)).toEqual([1, 1]);
    expect(seenOther.map((e) => e.from)).toEqual([1, 1]);
  });

  it('un émoji hors liste envoyé par un invité truqué n’est ni traité ni relayé', async () => {
    const { host, guests, raw } = await star(3);
    const seenHost = emotesOf(host);
    const seenOther = emotesOf(guests[1]);
    raw[0].sendRaw(JSON.stringify({ t: 'env', to: 'all', msg: { t: 'emote', id: 99 } }));
    raw[0].sendRaw(JSON.stringify({ t: 'env', to: 'all', msg: { t: 'emote', id: '😂' } }));
    await flush();
    expect(seenHost).toEqual([]);
    expect(seenOther).toEqual([]);
  });
});

describe('réactions émojis : éphémères', () => {
  it('en pleine partie : ni journal, ni tour, ni chrono, ni sauvegarde, ni état modifié', async () => {
    const { host, guests } = await star(3);
    const all = [host, ...guests];
    host.launch();
    await flush();
    for (const g of guests) g.acceptProposedSet();
    await flush();
    all.forEach((s, i) => {
      s.setPlacement(randomPlacement(cat, { random: seededRandom(20 + i) }));
      s.markReady();
    });
    await flush();
    for (const s of all) expect(s.phase).toBe('playing');
    const snap = () => all.map((s) => JSON.stringify(s.state));
    const before = snap();
    const writes = all.map((s) => (s as unknown as { store: ReturnType<typeof memoryStore> }).store.writes);
    guests[0].sendEmote(4);
    await flush();
    host.sendEmote(0);
    await flush();
    expect(snap()).toEqual(before);
    all.forEach((s, i) => expect((s as unknown as { store: ReturnType<typeof memoryStore> }).store.writes).toBe(writes[i]));
    for (const s of all) expect(s.state.log.length).toBe(0);
  });
});
