/**
 * Pièces blindées : il faut les déclarer juste DEUX fois pour les couler. La première brise le
 * bouclier (résultat public « bouclier touché », pas coulée, compte comme une déclaration juste
 * pour l'enchaînement des tours).
 */
import { describe, expect, it } from 'vitest';
import { CLASSIC_SET } from '../config/pieces';
import { RULES } from '../config/rules';
import { DEFAULT_SPELL_CONFIG, MODE_PARAMS, catalogOf, checkClaim, outcomeOf, placementParts, randomPlacement, seededRandom, setHash, sunkBy, type GameModeId, type PieceSet, type Placement } from '../engine';
import { isValidResult, isValidTurn, parseMessage, PROTOCOL_VERSION, appFingerprint, type PlayerIndex } from './protocol';
import { PlayerSession, freshState, newGameId, type KeyValueStore, type SessionEvent } from './session';
import { createLocalHub, createLocalPair } from './transport';

const flush = async () => {
  for (let i = 0; i < 40; i++) await new Promise((r) => setTimeout(r, 0));
};

/** Classique, avec la barre de 3 bleue blindée. */
const ARMORED: PieceSet = { ...CLASSIC_SET, id: 'blinde', entries: CLASSIC_SET.entries.map((e) => (e.shape === 'barre3' ? { ...e, armored: true } : e)) };
const cat = catalogOf(ARMORED);
const BAR = 'barre3.bleu.1';
const cfg = { ...DEFAULT_SPELL_CONFIG, enabled: true, everyTurns: 0, onSink: false };

const claimOf = (s: PlayerSession, pieceId = BAR) => {
  const p = s.state.placement.find((x) => x.pieceId === pieceId)!;
  const def = cat.pieces.find((d) => d.id === pieceId)!;
  return { color: def.color, shape: def.shape, cells: placementParts(p, cat) };
};
const last = (s: PlayerSession) => s.state.log[s.state.log.length - 1];

function memoryStore(): KeyValueStore {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
}

/** Deux joueurs ; l'hôte (0) commence. */
async function duo(store?: KeyValueStore, hostCfg = cfg, gameMode?: GameModeId) {
  let first = true;
  const rng = seededRandom(11);
  const host = new PlayerSession(freshState('online', 0, 'A', newGameId(), ARMORED, hostCfg, undefined, 0, gameMode), null, '', () => (first ? ((first = false), 0.1) : rng()));
  const guest = new PlayerSession(freshState('online', 1, 'B', '', null), store ?? null, 'k', seededRandom(7));
  const [ta, tb] = createLocalPair();
  host.attach(ta);
  guest.attach(tb);
  await flush();
  host.launch();
  await flush();
  guest.acceptProposedSet();
  await flush();
  host.setPlacement(randomPlacement(cat, { random: seededRandom(1) }));
  host.markReady();
  guest.setPlacement(randomPlacement(cat, { random: seededRandom(2) }));
  guest.markReady();
  await flush();
  expect(host.phase).toBe('playing');
  return { host, guest };
}

/** Trois joueurs ; le joueur 0 commence. */
async function trio() {
  const hub = createLocalHub(3);
  let first = true;
  const rng = seededRandom(5);
  const a = new PlayerSession(freshState('online', 0, 'Ana', newGameId(), ARMORED, cfg), null, '', () => (first ? ((first = false), 0.5 / 3) : rng()));
  const b = new PlayerSession(freshState('online', 1, 'Bo', '', null), null, '', seededRandom(101));
  const c = new PlayerSession(freshState('online', 2, 'Cy', '', null), null, '', seededRandom(102));
  const all = [a, b, c];
  all.forEach((s, i) => s.attach(hub.ports[i]));
  await flush();
  a.launch();
  await flush();
  b.acceptProposedSet();
  c.acceptProposedSet();
  await flush();
  all.forEach((s, i) => {
    s.setPlacement(randomPlacement(cat, { random: seededRandom(10 + i) }));
    s.markReady();
  });
  await flush();
  for (const s of all) expect(s.phase).toBe('playing');
  return all;
}

describe('blindage : moteur', () => {
  const placements: Placement[] = [
    { pieceId: BAR, r: 0, c: 0, rot: 0 },
    { pieceId: 'carre.rouge.1', r: 5, c: 5, rot: 0 },
  ];
  const bar = { color: 'bleu', shape: 'barre3', cells: [{ r: 0, c: 0 }, { r: 0, c: 1 }, { r: 0, c: 2 }] };

  it('première déclaration juste : bouclier brisé, pas coulée ; deuxième : coulée', () => {
    const first = checkClaim(placements, new Set(), bar, cat, RULES, new Set());
    expect(first).toEqual({ ok: true, pieceId: BAR, shield: true });
    const second = checkClaim(placements, new Set(), bar, cat, RULES, new Set([BAR]));
    expect(second).toEqual({ ok: true, pieceId: BAR });
  });

  it('une déclaration fausse reste ratée et ne touche pas au bouclier', () => {
    const wrong = { ...bar, cells: [{ r: 1, c: 0 }, { r: 1, c: 1 }, { r: 1, c: 2 }] };
    expect(checkClaim(placements, new Set(), wrong, cat, RULES, new Set())).toEqual({ ok: false });
    expect(checkClaim(placements, new Set(), wrong, cat, RULES, new Set([BAR]))).toEqual({ ok: false });
  });

  it('une pièce non blindée est coulée du premier coup ; sans suivi des boucliers, le blindage est ignoré', () => {
    const sq = { color: 'rouge', shape: 'carre', cells: [{ r: 5, c: 5 }] };
    expect(checkClaim(placements, new Set(), sq, cat, RULES, new Set())).toEqual({ ok: true, pieceId: 'carre.rouge.1' });
    expect(checkClaim(placements, new Set(), bar, cat)).toEqual({ ok: true, pieceId: BAR });
  });

  it('le drapeau fait partie du jeu : empreinte différente, anciens jeux = non blindés', () => {
    expect(setHash(ARMORED)).not.toBe(setHash(CLASSIC_SET));
    expect(cat.pieces.find((p) => p.id === BAR)!.armored).toBe(true);
    expect(cat.pieces.filter((p) => p.armored)).toHaveLength(1);
    expect(catalogOf(CLASSIC_SET).pieces.some((p) => p.armored)).toBe(false);
    // `armored: false` ou absent : même jeu, même empreinte
    const explicit: PieceSet = { ...CLASSIC_SET, entries: CLASSIC_SET.entries.map((e) => ({ ...e, armored: false })) };
    expect(setHash(explicit)).toBe(setHash(CLASSIC_SET));
  });

  it('protocole : drapeau du jeu et résultat « bouclier » validés', () => {
    const msg = (set: unknown) => parseMessage({ t: 'newgame', gameId: 'g', set });
    expect(msg(ARMORED)).not.toBeNull();
    expect(msg({ ...ARMORED, entries: ARMORED.entries.map((e) => ({ ...e, armored: 'oui' })) })).toBeNull();
    expect(isValidResult({ kind: 'claim', ok: true, shield: true })).toBe(true);
    expect(isValidResult({ kind: 'claim', ok: false, shield: true })).toBe(false);
    expect(isValidResult({ kind: 'claim', ok: true, shield: true, eliminated: true })).toBe(false);
    expect(isValidResult({ kind: 'claim', ok: true, shield: 1 })).toBe(false);
    const action = { kind: 'claim', claim: bar };
    expect(isValidTurn({ n: 0, by: 0, target: 1, action, result: { kind: 'claim', ok: true, shield: true } })).toBe(true);
  });

  it('un bouclier brisé ne compte pas dans la Course aux 3 ni dans les pièces coulées', () => {
    const shieldTurn = { by: 0 as PlayerIndex, target: 1 as PlayerIndex, action: { kind: 'claim' }, result: { kind: 'claim', ok: true, shield: true } };
    const sunkTurn = { by: 0 as PlayerIndex, target: 1 as PlayerIndex, action: { kind: 'claim' }, result: { kind: 'claim', ok: true } };
    expect(sunkBy([shieldTurn, shieldTurn, shieldTurn], 0)).toBe(0);
    expect(outcomeOf('race3', [shieldTurn, shieldTurn, shieldTurn], 2).over).toBe(false);
    expect(outcomeOf('race3', [sunkTurn, sunkTurn, sunkTurn], 2)).toMatchObject({ over: true, winner: 0, reason: 'race' });
  });
});

describe('blindage : partie à deux', () => {
  it('première déclaration juste : bouclier brisé chez tous, pièce pas coulée, le tour passe ; la deuxième coule', async () => {
    const { host, guest } = await duo();
    const claim = claimOf(guest);
    expect(host.claim(claim)).toBe(true);
    await flush();
    for (const s of [host, guest]) expect(last(s).result).toEqual({ kind: 'claim', ok: true, shield: true });
    expect(guest.mySunk.has(BAR)).toBe(false);
    expect(guest.myShieldBroken.has(BAR)).toBe(true);
    expect(guest.state.log[0].secret?.shieldId).toBe(BAR);
    expect(host.sunkClaimsOf(1)).toHaveLength(0);
    expect(host.shieldClaimsOf(1)).toHaveLength(1);
    expect(guest.shieldClaimsOf(1)).toHaveLength(1); // vu de la même façon par le défenseur
    expect(host.attackerOf(1)).toBe(1); // compte comme une déclaration juste : le tour passe
    expect(host.winner).toBeNull();

    guest.shoot({ side: 'top', index: 0 });
    await flush();
    expect(host.claim(claim)).toBe(true);
    await flush();
    expect(last(host).result).toEqual({ kind: 'claim', ok: true });
    expect(guest.mySunk.has(BAR)).toBe(true);
    expect(host.sunkClaimsOf(1)).toHaveLength(1);
    expect(host.shieldClaimsOf(1)).toHaveLength(0);
  });

  it('une déclaration fausse est ratée et laisse le bouclier intact (même déjà brisé)', async () => {
    const { host, guest } = await duo();
    const good = claimOf(guest);
    const wrong = { ...good, cells: good.cells.map((c) => ({ ...c, r: (c.r + 5) % 10 })) };
    expect(host.claim(wrong)).toBe(true);
    await flush();
    expect(last(host).result).toEqual({ kind: 'claim', ok: false });
    expect(guest.myShieldBroken.size).toBe(0);
    guest.shoot({ side: 'top', index: 0 });
    await flush();
    host.claim(good);
    await flush();
    expect(guest.myShieldBroken.has(BAR)).toBe(true);
    guest.shoot({ side: 'top', index: 1 });
    await flush();
    host.claim(wrong);
    await flush();
    expect(last(host).result).toEqual({ kind: 'claim', ok: false });
    expect(guest.myShieldBroken.has(BAR)).toBe(true);
    expect(guest.mySunk.has(BAR)).toBe(false);
  });

  it('un Déménagement garde le bouclier brisé : la deuxième déclaration vise la nouvelle position', async () => {
    const { host, guest } = await duo();
    const before = claimOf(guest);
    host.claim(before);
    await flush();
    expect(guest.myShieldBroken.has(BAR)).toBe(true);
    // la pièce change de place (comme Déménagement : même identifiant, autre emplacement libre)
    const old = new Set(guest.state.placement.flatMap((p) => placementParts(p, cat).map((c) => `${c.r},${c.c}`)));
    let spot: Placement | null = null;
    for (let r = 0; r < 10 && !spot; r++) {
      for (let c = 0; c + 2 < 10 && !spot; c++) {
        if ([0, 1, 2].every((k) => !old.has(`${r},${c + k}`))) spot = { pieceId: BAR, r, c, rot: 0 };
      }
    }
    expect(spot).not.toBeNull();
    guest.state.placement = guest.state.placement.map((p) => (p.pieceId === BAR ? spot! : p));
    expect(guest.myShieldBroken.has(BAR)).toBe(true); // le bouclier brisé suit la pièce
    guest.shoot({ side: 'top', index: 0 });
    await flush();
    host.claim(before); // ancienne position : raté
    await flush();
    expect(last(host).result).toEqual({ kind: 'claim', ok: false });
    expect(guest.mySunk.has(BAR)).toBe(false);
    guest.shoot({ side: 'top', index: 1 });
    await flush();
    host.claim(claimOf(guest)); // nouvelle position : coulée, sans nouveau bouclier
    await flush();
    expect(last(host).result).toEqual({ kind: 'claim', ok: true });
    expect(guest.mySunk.has(BAR)).toBe(true);
  });

  it('un vrai sort Déménagement n’efface pas le bouclier brisé', async () => {
    const { host, guest } = await duo();
    host.claim(claimOf(guest));
    await flush();
    guest.state.spells.push('relocate');
    expect(guest.cast('relocate')).toBe(true);
    await flush();
    expect(guest.myShieldBroken.has(BAR)).toBe(true);
    expect(guest.mySunk.has(BAR)).toBe(false);
  });

  it('Résurrection : la pièce coulée revient sans bouclier (il faudra la déclarer deux fois)', async () => {
    const { host, guest } = await duo();
    host.claim(claimOf(guest));
    await flush();
    guest.shoot({ side: 'top', index: 0 });
    await flush();
    host.claim(claimOf(guest));
    await flush();
    expect(guest.mySunk.has(BAR)).toBe(true);
    // seule pièce coulée : la Résurrection est donc celle-là
    host.shoot({ side: 'top', index: 5 });
    await flush();
    guest.state.spells.push('revive');
    expect(guest.cast('revive')).toBe(true);
    await flush();
    expect(guest.mySunk.has(BAR)).toBe(false);
    expect(guest.myShieldBroken.has(BAR)).toBe(false);
    expect(host.sunkClaimsOf(1)).toHaveLength(0);
    expect(host.shieldClaimsOf(1)).toHaveLength(0);
    host.claim(claimOf(guest)); // nouvelle position
    await flush();
    expect(last(host).result).toEqual({ kind: 'claim', ok: true, shield: true });
    expect(guest.mySunk.has(BAR)).toBe(false);
  });

  it('Camouflage : la déclaration est refusée comme d’habitude, le bouclier n’est pas touché', async () => {
    const { host, guest } = await duo();
    host.shoot({ side: 'top', index: 0 });
    await flush();
    guest.state.spells.push('camouflage');
    guest.cast('camouflage');
    await flush();
    host.claim(claimOf(guest));
    await flush();
    expect(last(host).result).toEqual({ kind: 'claim', ok: false });
    expect(guest.myShieldBroken.size).toBe(0);
    guest.shoot({ side: 'top', index: 0 });
    await flush();
    host.claim(claimOf(guest));
    await flush();
    expect(last(host).result).toEqual({ kind: 'claim', ok: true, shield: true }); // le premier vrai coup brise le bouclier
  });

  it('un bouclier brisé ne rapporte pas de sort « pièce coulée » ; une pièce coulée si', async () => {
    const withSink = { ...cfg, onSink: true };
    const { host, guest } = await duo();
    host.state.spellCfg = withSink;
    guest.state.spellCfg = withSink;
    host.claim(claimOf(guest));
    await flush();
    expect(host.state.spells).toHaveLength(0);
    guest.shoot({ side: 'top', index: 0 });
    await flush();
    host.claim(claimOf(guest));
    await flush();
    expect(host.state.spells).toHaveLength(1);
  });

  it('sauvegarde, reconnexion et journal reçu : le bouclier brisé survit', async () => {
    const store = memoryStore();
    const { host, guest } = await duo(store);
    host.claim(claimOf(guest));
    await flush();
    guest.persist();
    const again = PlayerSession.load(store, 'k')!;
    expect(again.myShieldBroken.has(BAR)).toBe(true);
    expect(again.state.pieceSet).toEqual(ARMORED);
    // le défenseur perd son dernier tour : il le recalcule lui-même après reconnexion
    guest.state.log.pop();
    expect(guest.myShieldBroken.has(BAR)).toBe(false);
    const [ta2, tb2] = createLocalPair();
    host.attach(ta2);
    guest.attach(tb2);
    await flush();
    expect(guest.state.log).toHaveLength(1);
    expect(guest.myShieldBroken.has(BAR)).toBe(true);
    // sans le secret enregistré, le journal public suffit à retrouver la pièce blindée
    delete guest.state.log[0].secret;
    expect(guest.myShieldBroken.has(BAR)).toBe(true);
  });

  it('revalidation du journal : un « bouclier » sur une pièce non blindée est refusé', async () => {
    const { guest } = await duo();
    const events: SessionEvent[] = [];
    guest.onEvent((e) => events.push(e));
    guest.receive(
      JSON.stringify({
        t: 'sync', v: PROTOCOL_VERSION, fp: appFingerprint(), gameId: guest.state.gameId, me: 0, name: 'A', ready: true, firstPlayer: 0, pending: null,
        set: ARMORED, setHash: setHash(ARMORED), players: ['A', 'B'], launched: true,
        log: [{ n: 0, by: 0, target: 1, action: { kind: 'claim', claim: { color: 'rouge', shape: 'carre', cells: [{ r: 9, c: 9 }] } }, result: { kind: 'claim', ok: true, shield: true } }],
      }),
      0,
    );
    await flush();
    expect(guest.state.log[0]?.result).not.toEqual({ kind: 'claim', ok: true, shield: true }); // recalculé par le défenseur (ou ignoré)
    expect(guest.myShieldBroken.size).toBe(0);
  });

  it('jeu sans blindage : rien ne change', async () => {
    let first = true;
    const rng = seededRandom(3);
    const host = new PlayerSession(freshState('online', 0, 'A', newGameId(), CLASSIC_SET, cfg), null, '', () => (first ? ((first = false), 0.1) : rng()));
    const guest = new PlayerSession(freshState('online', 1, 'B', '', null), null, '', seededRandom(7));
    const [ta, tb] = createLocalPair();
    host.attach(ta);
    guest.attach(tb);
    await flush();
    host.launch();
    await flush();
    guest.acceptProposedSet();
    await flush();
    const classic = catalogOf(CLASSIC_SET);
    host.setPlacement(randomPlacement(classic, { random: seededRandom(1) }));
    host.markReady();
    guest.setPlacement(randomPlacement(classic, { random: seededRandom(2) }));
    guest.markReady();
    await flush();
    const p = guest.state.placement[0];
    const def = classic.pieces.find((d) => d.id === p.pieceId)!;
    host.claim({ color: def.color, shape: def.shape, cells: placementParts(p, classic) });
    await flush();
    expect(last(host).result).toEqual({ kind: 'claim', ok: true });
    expect(guest.mySunk.has(p.pieceId)).toBe(true);
    expect(guest.myShieldBroken.size).toBe(0);
  });
});

describe('blindage : partie à trois', () => {
  it('n’importe quel adversaire brise le bouclier, un autre coule la pièce ; tout le monde voit la même chose', async () => {
    const [a, b, c] = await trio();
    expect(a.claim(claimOf(b), 1)).toBe(true); // Ana brise le bouclier de Bo
    await flush();
    for (const s of [a, b, c]) {
      expect(last(s).result).toEqual({ kind: 'claim', ok: true, shield: true });
      expect(s.shieldClaimsOf(1)).toHaveLength(1);
      expect(s.sunkClaimsOf(1)).toHaveLength(0);
    }
    expect(b.myShieldBroken.has(BAR)).toBe(true);
    expect(b.mySunk.has(BAR)).toBe(false);
    expect(b.attackerOf(1)).toBe(1); // le tour passe au joueur suivant
    expect(b.shoot({ side: 'top', index: 0 }, 2)).toBe(true);
    await flush();
    expect(c.isMyTurn).toBe(true);
    expect(c.claim(claimOf(b), 1)).toBe(true); // Cy la coule
    await flush();
    for (const s of [a, b, c]) {
      expect(last(s).result).toEqual({ kind: 'claim', ok: true });
      expect(s.shieldClaimsOf(1)).toHaveLength(0);
      expect(s.sunkClaimsOf(1)).toHaveLength(1);
    }
    expect(b.mySunk.has(BAR)).toBe(true);
    expect(JSON.stringify(a.publicLogFor(3))).toBe(JSON.stringify(c.publicLogFor(3)));
  });

  it('Tempête de la cible : le bouclier reste brisé mais sa position publique n’est plus sûre', async () => {
    const [a, b, c] = await trio();
    a.claim(claimOf(b), 1);
    await flush();
    expect(a.shieldClaimsOf(1)[0].stale).toBe(false);
    b.state.spells.push('shuffle');
    expect(b.cast('shuffle')).toBe(true);
    await flush();
    for (const s of [a, c]) {
      expect(s.shieldClaimsOf(1)).toHaveLength(1);
      expect(s.shieldClaimsOf(1)[0].stale).toBe(true);
    }
    expect(b.myShieldBroken.has(BAR)).toBe(true);
  });
});

describe('blindage × Munitions limitées : carnet et passage automatique', () => {
  const untried = (s: PlayerSession) => (s as unknown as { hasUntriedGuess(): boolean }).hasUntriedGuess();
  const withAmmo = async (n: number, fn: () => Promise<void>) => {
    const params = MODE_PARAMS as { ammo: number };
    const saved = params.ammo;
    params.ammo = n;
    try {
      await fn();
    } finally {
      params.ammo = saved;
    }
  };
  /** A note, sur la grille de B, une forme supposée (la vraie position de la barre, ou une fausse). */
  const guess = (a: PlayerSession, b: PlayerSession, wrong = false): Placement => {
    const truth = b.state.placement.find((x) => x.pieceId === BAR)!;
    const g: Placement = wrong ? { ...truth, r: truth.r === 0 ? 1 : truth.r - 1 } : { ...truth };
    a.state.notes = { ...a.state.notes, ['1']: { marks: {}, guesses: [g] } };
    return g;
  };

  it('un bouclier touché laisse la forme redéclarable : pas de passage automatique à 0 tir', async () => {
    await withAmmo(1, async () => {
      const { host, guest } = await duo(undefined, { ...cfg, enabled: false }, 'ammo');
      const g = guess(host, guest);
      expect(host.shoot({ side: 'top', index: 0 }, 1)).toBe(true);
      await flush();
      expect(guest.shoot({ side: 'top', index: 0 }, 0)).toBe(true);
      await flush();
      expect(host.ammoOf()).toBe(0);
      expect(untried(host)).toBe(true); // jamais déclarée : le carnet a quelque chose à faire
      expect(host.isMyTurn).toBe(true);
      expect(host.claim({ color: 'bleu', shape: 'barre3', cells: placementParts(g, cat) }, 1)).toBe(true);
      await flush();
      const claims = () => host.state.log.filter((e) => e.action.kind === 'claim');
      expect(claims()[0].result).toEqual({ kind: 'claim', ok: true, shield: true });
      await flush(); // B n'a plus de tir et rien à faire : il passe tout seul (dernier tour du journal)
      expect(untried(host)).toBe(true); // bouclier touché (ok) : pas une forme « essayée »
      expect(host.phase).toBe('playing');
      expect(host.isMyTurn).toBe(true);
      expect(host.claim({ color: 'bleu', shape: 'barre3', cells: placementParts(g, cat) }, 1)).toBe(true);
      await flush();
      expect(claims()).toHaveLength(2);
      expect(guest.mySunk.has(BAR)).toBe(true);
    });
  });

  it('une déclaration ratée compte comme essayée sans Camouflage, pas avec : un échec n’est alors pas concluant', async () => {
    await withAmmo(1, async () => {
      const wrongClaim = (g: Placement) => ({ color: 'bleu', shape: 'barre3', cells: placementParts(g, cat) });
      for (const camo of [false, true]) {
        const pool = camo ? cfg.pool : cfg.pool.filter((id) => id !== 'camouflage');
        const { host, guest } = await duo(undefined, { ...cfg, pool }, 'ammo');
        const g = guess(host, guest, true);
        expect(untried(host)).toBe(true);
        host.state.spells = [];
        expect(host.claim(wrongClaim(g), 1)).toBe(true);
        await flush();
        expect(last(host).result).toEqual({ kind: 'claim', ok: false });
        expect(untried(host)).toBe(camo);
      }
    });
  });

  it('Brouillard : le bouclier que j’ai brisé reste à sa place après la Tempête de l’adversaire (Standard : position incertaine)', async () => {
    for (const mode of ['fog', 'standard'] as const) {
      const { host, guest } = await duo(undefined, cfg, mode);
      expect(host.claim(claimOf(guest), 1)).toBe(true); // je brise son bouclier
      await flush();
      expect(host.visibleShieldClaimsOf(1)[0].stale).toBe(false);
      guest.state.spells.push('shuffle');
      expect(guest.cast('shuffle')).toBe(true);
      await flush();
      expect(host.visibleShieldClaimsOf(1)).toHaveLength(1);
      expect(host.visibleShieldClaimsOf(1)[0].stale).toBe(mode === 'standard');
    }
  });

  it('accesseurs d’affichage : bouclier brisé et pièce coulée cachés en Brouillard, le moteur garde le vrai état', async () => {
    for (const mode of ['fog', 'standard'] as const) {
      const { host, guest } = await duo(undefined, cfg, mode);
      expect(host.claim(claimOf(guest), 1)).toBe(true); // bouclier brisé
      await flush();
      expect(guest.myShieldBroken.has(BAR)).toBe(true);
      if (mode === 'fog') expect(guest.shownMyShieldBroken.size).toBe(0);
      else expect([...guest.shownMyShieldBroken]).toEqual([...guest.myShieldBroken]);
      expect(guest.shoot({ side: 'top', index: 0 }, 0)).toBe(true);
      await flush();
      expect(host.claim(claimOf(guest), 1)).toBe(true); // coulée
      await flush();
      expect(guest.mySunk.has(BAR)).toBe(true);
      if (mode === 'fog') {
        expect(guest.shownMySunk.size).toBe(0);
        guest.state.spells.push('revive');
        expect(guest.spellBlocked('revive')).not.toBe('Aucune de tes pièces n’est coulée.'); // le moteur voit la vraie pièce coulée
      } else {
        expect([...guest.shownMySunk]).toEqual([...guest.mySunk]);
      }
    }
  });
});
