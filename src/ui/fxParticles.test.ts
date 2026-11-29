import { beforeEach, describe, expect, it } from 'vitest';
import {
  CONFETTI_COLORS,
  CONFETTI_MAX,
  TurnWatcher,
  confettiPieces,
  confettiSpan,
  firstDraw,
  forgetDrawn,
  seedOf,
  seeded,
  shardVectors,
  turnEvents,
  type TurnLike,
} from './fxParticles';

describe('générateur et graine', () => {
  it('même graine, mêmes valeurs ; valeurs dans [0, 1[', () => {
    const a = seeded(42);
    const b = seeded(42);
    for (let i = 0; i < 20; i++) {
      const v = a();
      expect(v).toBe(b());
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
  it('seedOf : stable et différent selon le texte', () => {
    expect(seedOf('partie-1')).toBe(seedOf('partie-1'));
    expect(seedOf('partie-1')).not.toBe(seedOf('partie-2'));
  });
});

describe('confettis', () => {
  it('même graine, mêmes confettis', () => {
    expect(confettiPieces(30, 7)).toEqual(confettiPieces(30, 7));
    expect(confettiPieces(30, 7)).not.toEqual(confettiPieces(30, 8));
  });
  it('le nombre demandé est respecté et borné (léger sur téléphone)', () => {
    expect(confettiPieces(36, 1)).toHaveLength(36);
    expect(confettiPieces(0, 1)).toHaveLength(0);
    expect(confettiPieces(-5, 1)).toHaveLength(0);
    expect(confettiPieces(Number.NaN, 1)).toHaveLength(0);
    expect(confettiPieces(10_000, 1)).toHaveLength(CONFETTI_MAX);
  });
  it('toutes les valeurs restent dans des bornes sûres, couleurs du thème', () => {
    for (const p of confettiPieces(CONFETTI_MAX, 99)) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(100);
      expect(Math.abs(p.drift)).toBeLessThanOrEqual(15);
      expect(p.delay).toBeGreaterThanOrEqual(0);
      expect(p.delay).toBeLessThanOrEqual(700);
      expect(p.duration).toBeGreaterThanOrEqual(1800);
      expect(p.duration).toBeLessThanOrEqual(3200);
      expect(Math.abs(p.spin)).toBeLessThanOrEqual(540);
      expect(p.size).toBeGreaterThanOrEqual(6);
      expect(p.size).toBeLessThanOrEqual(12);
      expect(CONFETTI_COLORS).toContain(p.color);
    }
  });
  it('les couleurs tournent entre toutes les couleurs', () => {
    expect(new Set(confettiPieces(10, 3).map((p) => p.color)).size).toBe(CONFETTI_COLORS.length);
  });
  it('confettiSpan : fin du dernier confetti', () => {
    expect(confettiSpan([])).toBe(0);
    const ps = confettiPieces(20, 5);
    expect(confettiSpan(ps)).toBe(Math.max(...ps.map((p) => p.delay + p.duration)));
  });
});

describe('éclats', () => {
  it('même graine, mêmes éclats ; nombre borné', () => {
    expect(shardVectors(8, 10, 3)).toEqual(shardVectors(8, 10, 3));
    expect(shardVectors(8, 10, 3)).toHaveLength(8);
    expect(shardVectors(0, 10)).toHaveLength(0);
    expect(shardVectors(500, 10)).toHaveLength(16);
    expect(shardVectors(Number.NaN, 10)).toHaveLength(0);
  });
  it('les éclats restent dans le rayon demandé (au plus 1,1 fois)', () => {
    for (const s of shardVectors(12, 10, 5)) {
      expect(Math.hypot(s.dx, s.dy)).toBeLessThanOrEqual(11.2);
      expect(s.size).toBeGreaterThan(0);
    }
  });
  it('portée nulle ou invalide : les éclats ne bougent pas', () => {
    for (const reach of [0, -4, Number.NaN]) for (const s of shardVectors(6, reach)) expect([s.dx, s.dy]).toEqual([0, 0]);
  });
  it('les éclats partent dans des directions différentes', () => {
    const v = shardVectors(8, 10, 2);
    expect(new Set(v.map((s) => `${Math.sign(s.dx)}${Math.sign(s.dy)}`)).size).toBeGreaterThan(2);
  });
});

const shot = (by: number, target: number, colors: string[] = [], extra: Partial<TurnLike['result']> = {}): TurnLike => ({ by, target, result: { kind: 'shot', colors, ...extra } });
const claim = (by: number, target: number, ok: boolean, shield?: boolean): TurnLike => ({ by, target, result: { kind: 'claim', ok, shield } });

describe('événements d’un tour', () => {
  it('mon tir qui ne touche rien : un tir', () => {
    expect(turnEvents([shot(0, 1)], 0)).toEqual(['shot']);
  });
  it('mon tir qui touche : tir puis touche, jamais de secousse', () => {
    expect(turnEvents([shot(0, 1, ['bleu'])], 0)).toEqual(['shot', 'hit']);
  });
  it('un Tir de face qui touche compte comme une touche', () => {
    expect(turnEvents([shot(0, 1, [], { front: { color: 'rouge', dist: 3 } })], 0)).toEqual(['shot', 'hit']);
    expect(turnEvents([shot(0, 1, [], { front: null })], 0)).toEqual(['shot']);
  });
  it('un tir adverse qui touche une de mes pièces : touche et secousse, pas de son de tir', () => {
    expect(turnEvents([shot(1, 0, ['bleu'])], 0)).toEqual(['hit', 'impact']);
  });
  it('un tir adverse qui rate ou vise un autre joueur : rien (ou touche sans secousse)', () => {
    expect(turnEvents([shot(1, 0)], 0)).toEqual([]);
    expect(turnEvents([shot(1, 2, ['bleu'])], 0)).toEqual(['hit']);
  });
  it('déclaration juste : pièce coulée ; sur ma grille, secousse', () => {
    expect(turnEvents([claim(0, 1, true)], 0)).toEqual(['sunk']);
    expect(turnEvents([claim(1, 0, true)], 0)).toEqual(['sunk', 'impact']);
  });
  it('bouclier touché : une touche (la pièce n’est pas coulée)', () => {
    expect(turnEvents([claim(0, 1, true, true)], 0)).toEqual(['hit']);
    expect(turnEvents([claim(1, 0, true, true)], 0)).toEqual(['hit', 'impact']);
  });
  it('déclaration ratée, tour passé, sorts, tir renvoyé : aucun événement', () => {
    const others: TurnLike[] = [claim(0, 1, false), claim(1, 0, false), { by: 1, target: 1, result: { kind: 'pass' } }, { by: 0, target: 0, result: { kind: 'spell' } }, shot(1, 0, [], { reflected: true }), shot(0, 1, ['bleu'], { reflected: true })];
    for (const t of others) expect(turnEvents([t], 0), JSON.stringify(t)).toEqual([]);
  });
  it('plusieurs tours d’un coup : une seule secousse', () => {
    expect(turnEvents([shot(1, 0, ['bleu']), claim(2, 0, true)], 0).filter((e) => e === 'impact')).toEqual(['impact']);
  });
});

describe('TurnWatcher', () => {
  it('le premier appel ne rejoue rien, les suivants rendent les nouveautés', () => {
    const w = new TurnWatcher();
    const log = [1, 2, 3];
    expect(w.take(log)).toEqual([]);
    expect(w.take(log)).toEqual([]);
    log.push(4, 5);
    expect(w.take(log)).toEqual([4, 5]);
    expect(w.take(log)).toEqual([]);
  });
  it('un journal qui rétrécit (annulation) ne rejoue rien, puis suit à nouveau', () => {
    const w = new TurnWatcher();
    w.take([1, 2, 3]);
    expect(w.take([1, 2])).toEqual([]);
    expect(w.take([1, 2, 9])).toEqual([9]);
  });
});

describe('tracé du laser', () => {
  beforeEach(() => forgetDrawn());
  it('animé à la première apparition d’un trajet seulement', () => {
    expect(firstDraw('a')).toBe(true);
    expect(firstDraw('a')).toBe(false);
    expect(firstDraw('b')).toBe(true);
  });
  it('la mémoire reste bornée', () => {
    for (let i = 0; i < 1000; i++) firstDraw(`t${i}`);
    expect(firstDraw('t999')).toBe(false);
    expect(firstDraw('t0')).toBe(true); // oublié après un vidage
  });
});
