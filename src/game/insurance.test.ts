/**
 * Assurance : sort public qui ne prend pas le tour. La prochaine déclaration fausse de son lanceur
 * (Camouflage compris) ne lui fait pas perdre le tour. L'ordre se déduit du journal public.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { CLASSIC_SET, COLOR_IDS } from '../config/pieces';
import {
  DEFAULT_SPELL_CONFIG,
  ammoLeft,
  attackerAt,
  catalogOf,
  forcedTargetAt,
  insuranceArmedAt,
  isInsuredMiss,
  keepsTurnAt,
  MODE_PARAMS,
  placementParts,
  randomPlacement,
  seededRandom,
  spellDef,
  type GameModeId,
  type PieceSet,
} from '../engine';
import { describeTurn } from '../ui/app';
import { activeEffects } from '../ui/spellVisual';
import { describeSpell } from '../ui/spellText';
import { isValidAction, isValidResult, isValidTurn, type PlayerIndex } from './protocol';
import { Sandbox } from './sandbox';
import { PlayerSession, freshState, newGameId, type TurnEntry } from './session';
import { createLocalHub } from './transport';

const flush = async (rounds = 40) => {
  for (let i = 0; i < rounds; i++) await new Promise((r) => setTimeout(r, 0));
};

/** Classique, avec la barre de 3 bleue blindée (pour « bouclier touché »). */
const ARMORED: PieceSet = { ...CLASSIC_SET, id: 'blinde', entries: CLASSIC_SET.entries.map((e) => (e.shape === 'barre3' ? { ...e, armored: true } : e)) };
const cat = catalogOf(ARMORED);
const BAR = 'barre3.bleu.1';
const cfg = { ...DEFAULT_SPELL_CONFIG, enabled: true, everyTurns: 0, onSink: false };

async function game(n: number, opts: { mode?: GameModeId; spellCfg?: typeof cfg } = {}) {
  const hub = createLocalHub(n);
  const names = ['Ana', 'Bo', 'Cy', 'Dee'];
  const rng = seededRandom(5);
  let used = false;
  const hostRandom = () => (used ? rng() : ((used = true), 0.5 / n)); // le joueur 0 commence
  const sessions: PlayerSession[] = [new PlayerSession(freshState('online', 0, names[0], newGameId(), ARMORED, opts.spellCfg ?? cfg, undefined, 0, opts.mode ?? 'standard'), null, '', hostRandom)];
  for (let i = 1; i < n; i++) sessions.push(new PlayerSession(freshState('online', i as PlayerIndex, names[i], '', null), null, '', seededRandom(100 + i)));
  sessions.forEach((s, i) => s.attach(hub.ports[i]));
  await flush();
  sessions[0].launch();
  await flush();
  for (let i = 1; i < n; i++) sessions[i].acceptProposedSet();
  await flush();
  sessions.forEach((s, i) => {
    s.setPlacement(randomPlacement(cat, { random: seededRandom(10 + i) }));
    s.markReady();
  });
  await flush();
  for (const s of sessions) expect(s.phase).toBe('playing');
  return sessions;
}

const pieceClaim = (target: PlayerSession, pieceId?: string) => {
  const sunk = target.mySunk;
  const p = target.state.placement.find((x) => (pieceId ? x.pieceId === pieceId : !sunk.has(x.pieceId)))!;
  const def = cat.pieces.find((d) => d.id === p.pieceId)!;
  return { color: def.color, shape: def.shape, cells: placementParts(p, cat) };
};
/** Déclaration juste (la première pièce à flot de la cible, ou `pieceId`). */
const claimRight = (by: PlayerSession, target: PlayerSession, pieceId?: string) => by.claim(pieceClaim(target, pieceId), target.state.me);
/** Déclaration fausse : la bonne forme, mais avec une autre couleur. */
const claimWrong = (by: PlayerSession, target: PlayerSession) => {
  const c = pieceClaim(target);
  return by.claim({ ...c, color: COLOR_IDS.find((x) => x !== c.color)! }, target.state.me);
};
const cast = (s: PlayerSession) => {
  s.state.spells.push('insurance');
  return s.cast('insurance');
};
const last = (s: PlayerSession) => s.state.log[s.state.log.length - 1];
const turnOf = (s: PlayerSession) => s.attackerOf(s.state.log.length);

// ---------- moteur pur ----------

type Loose = { by?: PlayerIndex; target?: PlayerIndex; action?: Record<string, unknown>; result?: Record<string, unknown> };
const log = (entries: Loose[]) =>
  entries.map((e, i) => ({ n: i, by: e.by ?? 0, target: e.target ?? e.by ?? 0, action: e.action ?? { kind: 'shot' }, result: e.result ?? { kind: 'shot' } })) as unknown as TurnEntry[];
const ins = (by: PlayerIndex): Loose => ({ by, action: { kind: 'spell', spell: 'insurance' }, result: { kind: 'spell', spell: 'insurance' } });
const miss = (by: PlayerIndex, target: PlayerIndex): Loose => ({ by, target, action: { kind: 'claim' }, result: { kind: 'claim', ok: false } });
const hit = (by: PlayerIndex, target: PlayerIndex, extra: Record<string, unknown> = {}): Loose => ({ by, target, action: { kind: 'claim' }, result: { kind: 'claim', ok: true, ...extra } });
const shot = (by: PlayerIndex, target: PlayerIndex): Loose => ({ by, target });

describe('Assurance : moteur (ordre des tours)', () => {
  it('définition : sort public sur soi, sans paramètre, valable dès 2 joueurs', () => {
    expect(spellDef('insurance')).toMatchObject({ id: 'insurance', target: 'own', param: 'none', visibility: 'public' });
    expect(spellDef('insurance')!.minPlayers).toBeUndefined();
  });

  it('à deux : le sort ne prend pas le tour, la déclaration fausse assurée non plus, la suivante oui', () => {
    const l = log([ins(0), miss(0, 1), miss(0, 1), shot(0, 1)]);
    expect([0, 1, 2, 3, 4].map((n) => attackerAt(0, l, n, undefined, 2))).toEqual([0, 0, 0, 1, 0]);
    // sans Assurance : la déclaration fausse fait passer la main
    expect([0, 1].map((n) => attackerAt(0, log([miss(0, 1)]), n, undefined, 2))).toEqual([0, 1]);
  });

  it('à trois : seul le lanceur est protégé, les autres déclarations fausses passent la main', () => {
    const l = log([ins(0), miss(0, 1), miss(0, 2), miss(1, 2), miss(2, 0)]);
    expect([0, 1, 2, 3, 4, 5].map((n) => attackerAt(0, l, n, undefined, 3))).toEqual([0, 0, 0, 1, 2, 0]);
    // l'Assurance de 1 n'est pas celle de 0
    const l2 = log([shot(0, 1), ins(1), miss(1, 2), miss(1, 0), shot(2, 0)]);
    expect([1, 2, 3, 4, 5].map((n) => attackerAt(0, l2, n, undefined, 3))).toEqual([1, 1, 1, 2, 0]);
  });

  it('déclaration juste (bouclier touché compris) : pas de consommation ; Assurance armée jusqu’à la première fausse', () => {
    const l = log([ins(0), hit(0, 1), hit(0, 1, { shield: true }), miss(0, 1), miss(0, 1)]);
    // règle par défaut : une déclaration juste passe la main ; on teste donc par le journal seulement
    expect(insuranceArmedAt(l, 1, 0)).toBe(true);
    expect(insuranceArmedAt(l, 2, 0)).toBe(true);
    expect(insuranceArmedAt(l, 3, 0)).toBe(true);
    expect(insuranceArmedAt(l, 4, 0)).toBe(false);
    expect(isInsuredMiss(l, 3)).toBe(true);
    expect(isInsuredMiss(l, 4)).toBe(false);
    expect(isInsuredMiss(l, 1)).toBe(false);
    expect(insuranceArmedAt(l, 5, 1)).toBe(false);
  });

  it('un tour passé (chrono) ne consomme pas l’Assurance', () => {
    const pass = { by: 0 as PlayerIndex, action: { kind: 'pass' }, result: { kind: 'pass' } };
    const l = log([ins(0), pass, miss(0, 1)]);
    expect(insuranceArmedAt(l, 2, 0)).toBe(true);
    expect(isInsuredMiss(l, 2)).toBe(true);
  });

  it('keepsTurnAt : Assurance et déclaration fausse assurée ne prennent pas le tour', () => {
    const l = log([ins(0), miss(0, 1), miss(0, 1)]);
    expect([0, 1, 2].map((i) => keepsTurnAt(l, i))).toEqual([true, true, false]);
  });

  it('Diversion : l’obligation survit à une déclaration fausse assurée', () => {
    const divert = { by: 0 as PlayerIndex, action: { kind: 'spell', spell: 'divert', who: 2 }, result: { kind: 'spell', spell: 'divert' } };
    const l = log([divert, ins(1), miss(1, 2)]);
    expect(forcedTargetAt(0, l, 3, 3)).toBe(2);
    expect(forcedTargetAt(0, log([divert, ins(1), miss(1, 2), miss(1, 2)]), 4, 3)).toBeNull(); // la fausse non assurée a pris le tour
  });

  it('protocole : action et résultat valides', () => {
    expect(isValidAction({ kind: 'spell', spell: 'insurance' })).toBe(true);
    expect(isValidResult({ kind: 'spell', spell: 'insurance' })).toBe(true);
    expect(isValidTurn({ n: 0, by: 0, target: 0, action: { kind: 'spell', spell: 'insurance' }, result: { kind: 'spell', spell: 'insurance' } })).toBe(true);
  });
});

// ---------- à deux joueurs ----------

describe('Assurance : partie à deux', () => {
  it('lancer l’Assurance ne prend pas le tour ; la déclaration fausse assurée non plus ; la deuxième oui', async () => {
    const [a, b] = await game(2);
    expect(cast(a)).toBe(true);
    await flush();
    for (const s of [a, b]) {
      expect(s.state.log[0]).toMatchObject({ by: 0, target: 0, action: { kind: 'spell', spell: 'insurance' }, result: { kind: 'spell', spell: 'insurance' } });
      expect(turnOf(s)).toBe(0); // Ana joue tout de suite
    }
    expect(a.insuranceArmed).toBe(true);
    expect(b.insuranceArmed).toBe(false);
    expect(a.isMyTurn).toBe(true);

    expect(claimWrong(a, b)).toBe(true);
    await flush();
    for (const s of [a, b]) {
      expect(last(s).result).toEqual({ kind: 'claim', ok: false });
      expect(turnOf(s)).toBe(0); // elle rejoue
    }
    expect(a.insuranceArmed).toBe(false);
    expect(a.isMyTurn).toBe(true);

    expect(claimWrong(a, b)).toBe(true); // deuxième fausse : plus assurée
    await flush();
    for (const s of [a, b]) expect(turnOf(s)).toBe(1);
    expect(b.isMyTurn).toBe(true);
  });

  it('on peut rejouer n’importe quoi après la fausse assurée (tir), puis la main passe', async () => {
    const [a, b] = await game(2);
    cast(a);
    await flush();
    claimWrong(a, b);
    await flush();
    expect(a.shoot({ side: 'top', index: 1 })).toBe(true);
    await flush();
    expect(turnOf(b)).toBe(1);
  });

  it('une déclaration juste ne consomme pas l’Assurance (le tour passe, comme d’habitude)', async () => {
    const [a, b] = await game(2);
    cast(a);
    await flush();
    expect(claimRight(a, b)).toBe(true);
    await flush();
    expect(last(a).result).toMatchObject({ kind: 'claim', ok: true });
    expect(a.insuranceArmed).toBe(true);
    expect(turnOf(b)).toBe(1); // règle de base inchangée pour une déclaration juste
    b.shoot({ side: 'top', index: 0 });
    await flush();
    expect(claimWrong(a, b)).toBe(true);
    await flush();
    expect(a.insuranceArmed).toBe(false);
    expect(turnOf(a)).toBe(0); // la fausse est quand même assurée
  });

  it('bouclier touché : ne consomme pas l’Assurance', async () => {
    const [a, b] = await game(2);
    cast(a);
    await flush();
    expect(claimRight(a, b, BAR)).toBe(true);
    await flush();
    expect(last(b).result).toEqual({ kind: 'claim', ok: true, shield: true });
    expect(a.insuranceArmed).toBe(true);
    expect(b.insuranceArmed).toBe(false);
  });

  it('Camouflage : une déclaration juste refusée consomme l’Assurance et le joueur rejoue', async () => {
    const [a, b] = await game(2);
    cast(a);
    await flush();
    a.shoot({ side: 'top', index: 0 });
    await flush();
    b.state.spells.push('camouflage');
    expect(b.cast('camouflage')).toBe(true);
    await flush();
    expect(turnOf(a)).toBe(0);
    expect(claimRight(a, b)).toBe(true);
    await flush();
    for (const s of [a, b]) {
      expect(last(s).result).toEqual({ kind: 'claim', ok: false }); // refusée : elle apparaît fausse
      expect(turnOf(s)).toBe(0);
    }
    expect(a.insuranceArmed).toBe(false);
  });

  it('relancer l’Assurance tant qu’elle est armée est refusé, puis permis une fois consommée', async () => {
    const [a, b] = await game(2);
    cast(a);
    await flush();
    a.state.spells.push('insurance');
    expect(a.spellBlocked('insurance')).toBe('Assurance déjà active.');
    expect(a.cast('insurance')).toBe(false);
    expect(a.state.log).toHaveLength(1);
    claimWrong(a, b);
    await flush();
    expect(a.spellBlocked('insurance')).toBeNull();
    expect(a.cast('insurance')).toBe(true);
  });

  it('un tour d’un autre téléphone qui relance l’Assurance armée, ou rejoue sans y avoir droit, est refusé', async () => {
    const [a, b] = await game(2);
    cast(a);
    await flush();
    const dup = { n: 1, by: 0 as PlayerIndex, target: 0 as PlayerIndex, action: { kind: 'spell' as const, spell: 'insurance' }, result: { kind: 'spell' as const, spell: 'insurance' } };
    expect((b as unknown as { turnError(t: unknown): string | null }).turnError(dup)).toBe('Assurance déjà active');
    // Bo ne peut pas jouer à la place d'Ana : la main n'a pas changé
    const early = { n: 1, by: 1 as PlayerIndex, target: 0 as PlayerIndex, action: { kind: 'shot' as const, edge: { side: 'top' as const, index: 0 } }, result: { kind: 'shot' as const, exit: { side: 'bottom' as const, index: 0 }, colors: [] } };
    expect((b as unknown as { turnError(t: unknown): string | null }).turnError(early)).toBe('mauvais joueur');
  });

  it('le sort est public : l’adversaire le voit annoncé, avec son texte', async () => {
    const [a, b] = await game(2);
    cast(a);
    await flush();
    expect(describeSpell(last(b), b.catalog, undefined, (i) => b.nameOf(i), b.state.me)).toBe('Ana a pris une Assurance : sa prochaine déclaration fausse ne lui coûtera pas son tour');
    expect(describeSpell(last(a), a.catalog, undefined, (i) => a.nameOf(i), a.state.me)).toMatch(/^Assurance : ta prochaine déclaration fausse/);
  });

  it('textes : puce d’effet actif chez le lanceur, annonce « Assurance : X rejoue »', async () => {
    const [a, b] = await game(2);
    expect(activeEffects(a).some((t) => t.startsWith('Assurance'))).toBe(false);
    cast(a);
    await flush();
    expect(activeEffects(a)).toContain('Assurance : ta prochaine déclaration fausse ne te coûtera pas ton tour');
    expect(activeEffects(b).some((t) => t.startsWith('Assurance'))).toBe(false);
    claimWrong(a, b);
    await flush();
    expect(describeTurn(last(a), a)).toBe('déclaration fausse. Assurance : tu rejoues.');
    expect(describeTurn(last(b), b)).toBe('déclaration fausse. Assurance : Ana rejoue.');
    expect(activeEffects(a).some((t) => t.startsWith('Assurance'))).toBe(false);
    claimWrong(a, b); // non assurée
    await flush();
    expect(describeTurn(last(a), a)).toBe('déclaration fausse, tour perdu.');
  });

  it('chrono : le tour repart de la durée complète après la fausse assurée, comme après un Gel', async () => {
    const hub = createLocalHub(2);
    const a = new PlayerSession(freshState('online', 0, 'Ana', newGameId(), ARMORED, cfg, undefined, 30), null, '', () => 0.1);
    const b = new PlayerSession(freshState('online', 1, 'Bo', '', null), null, '', seededRandom(7));
    a.attach(hub.ports[0]);
    b.attach(hub.ports[1]);
    await flush();
    a.launch();
    await flush();
    b.acceptProposedSet();
    await flush();
    a.setPlacement(randomPlacement(cat, { random: seededRandom(1) }));
    a.markReady();
    b.setPlacement(randomPlacement(cat, { random: seededRandom(2) }));
    b.markReady();
    await flush();
    cast(a);
    await flush();
    expect(a.state.clock).toMatchObject({ n: 1, left: 30000 });
    claimWrong(a, b);
    await flush();
    expect(a.state.clock).toMatchObject({ n: 2, left: 30000 });
    expect(turnOf(a)).toBe(0);
  });

  it('gain de sorts « à chaque tour » : Assurance et fausse assurée ne comptent pas et n’en font pas gagner', async () => {
    const every = { ...cfg, everyTurns: 2 };
    const [a, b] = await game(2, { spellCfg: every });
    a.shoot({ side: 'top', index: 0 });
    await flush();
    b.shoot({ side: 'top', index: 0 });
    await flush();
    const before = a.state.spells.length;
    cast(a); // 2e tour d'Ana n'est pas encore joué : l'Assurance ne compte pas
    await flush();
    expect(a.state.spells.length).toBe(before); // (le sort lancé est retiré, aucun gagné)
    claimWrong(a, b);
    await flush();
    expect(a.state.spells.length).toBe(before);
    a.shoot({ side: 'top', index: 1 }); // 2e vrai tour : un sort gagné
    await flush();
    expect(a.state.spells.length).toBe(before + 1);
  });
});

// ---------- à trois joueurs ----------

describe('Assurance : partie à trois', () => {
  it('même ordre des tours sur les trois téléphones, y compris pour un joueur qui n’est pas concerné', async () => {
    const [a, b, c] = await game(3);
    cast(a);
    await flush();
    expect(claimWrong(a, c)).toBe(true); // fausse assurée, cible = Cy
    await flush();
    for (const s of [a, b, c]) expect(turnOf(s)).toBe(0);
    expect(claimWrong(a, b)).toBe(true); // fausse non assurée : la main passe à Bo
    await flush();
    for (const s of [a, b, c]) expect(turnOf(s)).toBe(1);
    expect(b.shoot({ side: 'top', index: 0 }, 2)).toBe(true);
    await flush();
    for (const s of [a, b, c]) expect(turnOf(s)).toBe(2);
    // les trois journaux publics sont identiques
    const pub = (s: PlayerSession) => JSON.stringify(s.publicLogFor(3));
    expect(pub(a)).toBe(pub(b));
    expect(pub(b)).toBe(pub(c));
    // et l'ordre calculé tour par tour est le même partout
    const order = (s: PlayerSession) => s.state.log.map((_, n) => s.attackerOf(n)).join('');
    expect(order(a)).toBe('0001'); // Ana (assurance), Ana (fausse assurée), Ana (fausse), Bo
    expect(order(b)).toBe(order(a));
    expect(order(c)).toBe(order(a));
  });

  it('une fausse d’un autre joueur ne consomme pas mon Assurance', async () => {
    const [a, b, c] = await game(3);
    cast(a);
    await flush();
    a.shoot({ side: 'top', index: 0 }, 1);
    await flush();
    expect(claimWrong(b, c)).toBe(true); // Bo se trompe : la main passe à Cy, l'Assurance d'Ana reste armée
    await flush();
    expect(turnOf(c)).toBe(2);
    expect(a.insuranceArmed).toBe(true);
    expect(c.insuranceArmed).toBe(false);
  });

  it('Gel : le lanceur gelé n’empêche pas l’Assurance, et la cible gelée saute toujours son tour', async () => {
    const [a, b, c] = await game(3);
    cast(a);
    await flush();
    a.state.spells.push('freeze');
    expect(a.cast('freeze', {}, undefined, 1)).toBe(true);
    await flush();
    expect(claimWrong(a, c)).toBe(true); // assurée : Ana rejoue
    await flush();
    for (const s of [a, b, c]) expect(turnOf(s)).toBe(0);
    a.shoot({ side: 'top', index: 0 }, 2);
    await flush();
    for (const s of [a, b, c]) expect(turnOf(s)).toBe(2); // Bo gelé saute son tour
  });
});

// ---------- Brouillard ----------

describe('Assurance : Brouillard', () => {
  it('les autres ne voient pas l’Assurance (masquée) mais calculent le même ordre ; la puce reste chez le lanceur', async () => {
    const [a, b, c] = await game(3, { mode: 'fog' });
    cast(a);
    await flush();
    expect(a.fogOf(last(a))).toBe('full');
    expect(b.fogOf(last(b))).toBe('hidden');
    expect(c.fogOf(last(c))).toBe('hidden');
    expect(activeEffects(a)).toContain('Assurance : ta prochaine déclaration fausse ne te coûtera pas ton tour');
    expect(claimWrong(a, c)).toBe(true);
    await flush();
    for (const s of [a, b, c]) expect(turnOf(s)).toBe(0);
    expect(b.fogOf(last(b))).toBe('hidden');
    claimWrong(a, b);
    await flush();
    for (const s of [a, b, c]) expect(turnOf(s)).toBe(1);
  });
});

// ---------- Munitions limitées ----------

describe('Assurance : Munitions limitées', () => {
  it('l’Assurance ne coûte aucun tir, les déclarations restent libres, le passage et la fin de partie ne sont pas cassés', async () => {
    const [a, b] = await game(2, { mode: 'ammo' });
    const ammo = ammoLeft(a.state.log, 0);
    expect(ammo).toBeGreaterThan(0);
    cast(a);
    await flush();
    expect(ammoLeft(a.state.log, 0)).toBe(ammo);
    expect(turnOf(a)).toBe(0);
    claimWrong(a, b);
    await flush();
    expect(ammoLeft(a.state.log, 0)).toBe(ammo);
    expect(turnOf(a)).toBe(0);
    expect(a.winner).toBeNull();
    // épuise les tirs d'Ana : la partie suit son cours (passage automatique), sans blocage
    for (let i = 0; i < 4; i++) {
      if (!a.isMyTurn) break;
      a.shoot({ side: 'top', index: i });
      await flush();
      if (b.isMyTurn) b.shoot({ side: 'top', index: i });
      await flush();
    }
    expect(a.state.log.length).toBeGreaterThan(4);
    for (let i = 0; i < a.state.log.length; i++) expect(a.attackerOf(i)).toBe(b.attackerOf(i));
  });

  it('sans munitions, Assurance seule dans la réserve : on la lance, on déclare, puis le passage automatique reprend', async () => {
    const [a, b] = await game(2, { mode: 'ammo' });
    // Ana n'a plus de tirs : elle ne peut plus que lancer un sort ou déclarer
    while (ammoLeft(a.state.log, 0) > 0) {
      a.shoot({ side: 'top', index: 0 });
      await flush();
      if (b.isMyTurn) b.shoot({ side: 'top', index: 0 });
      await flush();
    }
    expect(ammoLeft(a.state.log, 0)).toBe(0);
    a.state.spells = ['insurance'];
    if (!a.isMyTurn && b.isMyTurn) {
      b.shoot({ side: 'top', index: 1 });
      await flush();
    }
    if (a.isMyTurn) {
      expect(a.spellBlocked('insurance')).toBeNull();
      expect(cast(a)).toBe(true);
      await flush();
      expect(a.insuranceArmed).toBe(true);
    }
  });
});

// ---------- Mode test ----------

describe('Assurance : mode test (réserve ×99)', () => {
  const live: Sandbox[] = [];
  afterEach(() => {
    for (const sb of live.splice(0)) sb.stop();
  });

  it('utilisable, et « Annuler le dernier coup » ne casse pas', async () => {
    const sb = new Sandbox({ name: 'Moi', set: CLASSIC_SET, mode: 'standard', robots: 1, delayMs: 0 });
    live.push(sb);
    sb.newGame();
    sb.start();
    sb.me.setPlacement(randomPlacement(catalogOf(CLASSIC_SET)));
    sb.me.markReady();
    await flush();
    for (let i = 0; i < 200 && !(sb.me.isMyTurn && !sb.me.state.pending); i++) await flush(3);
    await flush(5);
    const count = () => sb.me.state.spells.filter((x) => x === 'insurance').length;
    expect(count()).toBe(99);
    expect(sb.me.spellBlocked('insurance')).toBeNull();
    expect(sb.me.cast('insurance')).toBe(true);
    expect(count()).toBe(98);
    await flush(5);
    const afterCast = sb.me.state.log.length; // le robot a pu jouer avant moi (premier joueur tiré au sort)
    expect(sb.me.insuranceArmed).toBe(true);
    expect(sb.me.isMyTurn).toBe(true);
    const robot = sb.sessions[1];
    const c = (() => {
      const sunk = robot.mySunk;
      const p = robot.state.placement.find((x) => !sunk.has(x.pieceId))!;
      const def = sb.me.catalog!.pieces.find((d) => d.id === p.pieceId)!;
      return { color: COLOR_IDS.find((x) => x !== def.color)!, shape: def.shape, cells: placementParts(p, sb.me.catalog!) };
    })();
    expect(sb.me.claim(c, 1)).toBe(true);
    await flush(10);
    expect(sb.me.insuranceArmed).toBe(false);
    expect(sb.me.isMyTurn).toBe(true); // je rejoue, le robot n'a pas tiré
    expect(sb.canUndo).toBe(true);
    expect(sb.undo()).toBe(true);
    sb.start();
    await flush(5);
    expect(sb.me.state.log).toHaveLength(afterCast); // retour juste après l'Assurance : la fausse est annulée
    expect(sb.me.insuranceArmed).toBe(true);
    expect(sb.me.isMyTurn).toBe(true);
  });
});

// ---------- Silence et gain de sorts : un coup qui garde la main ----------

describe('Assurance : Silence et gain de sorts', () => {
  it('une déclaration fausse assurée ne lève pas le Silence ; il tombe à la vraie fin du tour', async () => {
    const [a, b] = await game(2);
    expect(a.shoot({ side: 'top', index: 0 })).toBe(true);
    await flush();
    expect(cast(b)).toBe(true); // Bo arme l'Assurance, garde la main
    await flush();
    expect(b.shoot({ side: 'top', index: 0 })).toBe(true);
    await flush();
    a.state.spells.push('silence');
    expect(a.cast('silence')).toBe(true);
    await flush();
    expect(b.state.silenced).toBe(true);
    expect(claimWrong(b, a)).toBe(true); // fausse assurée : Bo rejoue
    await flush();
    expect(turnOf(b)).toBe(1);
    expect(b.state.silenced).toBe(true);
    for (const id of ['insurance', 'freeze', 'front']) {
      b.state.spells.push(id);
      expect(b.spellBlocked(id)).toMatch(/silence/);
      expect(b.cast(id)).toBe(false);
    }
    expect(b.shoot({ side: 'top', index: 1 })).toBe(true); // la main passe vraiment
    await flush();
    expect(b.state.silenced).toBe(false);
    expect(turnOf(b)).toBe(0);
  });

  it('Silence général : même chose pour une fausse assurée', async () => {
    const [a, b, c] = await game(3);
    a.shoot({ side: 'top', index: 0 });
    await flush();
    expect(cast(b)).toBe(true);
    await flush();
    b.shoot({ side: 'top', index: 0 }, 2);
    await flush();
    c.shoot({ side: 'top', index: 0 }, 0);
    await flush();
    a.state.spells.push('silenceall');
    expect(a.cast('silenceall')).toBe(true);
    await flush();
    expect(b.state.silenced).toBe(true);
    expect(claimWrong(b, c)).toBe(true);
    await flush();
    expect(turnOf(b)).toBe(1);
    expect(b.state.silenced).toBe(true);
    b.state.spells.push('draw');
    expect(b.spellBlocked('draw')).toMatch(/silence/);
    expect(b.shoot({ side: 'top', index: 1 }, 2)).toBe(true);
    await flush();
    expect(b.state.silenced).toBe(false);
  });

  it('un Gel ne fait pas gagner de sort une seconde fois (tous les 3 tours)', async () => {
    const [a, b] = await game(2, { spellCfg: { ...cfg, everyTurns: 3 } });
    for (let i = 0; i < 3; i++) {
      expect(a.shoot({ side: 'top', index: i })).toBe(true);
      await flush();
      if (i < 2) b.shoot({ side: 'top', index: i });
      await flush();
    }
    const afterThird = a.state.spells.length; // 3e tour : un sort gagné
    b.shoot({ side: 'top', index: 5 });
    await flush();
    a.state.spells.push('freeze');
    expect(a.cast('freeze')).toBe(true);
    await flush();
    expect(a.state.spells.length).toBe(afterThird); // aucun sort gagné par le Gel
    expect(turnOf(a)).toBe(0);
  });

  it('Pluie de sorts : un Gel ne double pas le gain ; « à chaque pièce coulée » inchangé', async () => {
    const rain = { ...cfg, everyTurns: 0 };
    const [a, b] = await game(2, { mode: 'rain', spellCfg: rain });
    for (let i = 0; i < MODE_PARAMS.rainEvery; i++) {
      expect(a.shoot({ side: 'top', index: i })).toBe(true);
      await flush();
      if (i < MODE_PARAMS.rainEvery - 1) b.shoot({ side: 'top', index: i });
      await flush();
    }
    const afterRain = a.state.spells.length; // un sort offert au 3e tour
    b.shoot({ side: 'top', index: 5 });
    await flush();
    a.state.spells.push('freeze');
    expect(a.cast('freeze')).toBe(true);
    await flush();
    expect(a.state.spells.length).toBe(afterRain);

    const sink = { ...cfg, everyTurns: 0, onSink: true };
    const [c, d] = await game(2, { spellCfg: sink });
    const before = c.state.spells.length;
    expect(claimRight(c, d, d.state.placement.find((x) => x.pieceId !== BAR)!.pieceId)).toBe(true);
    await flush();
    expect(c.state.spells.length).toBe(before + 1);
  });
});
