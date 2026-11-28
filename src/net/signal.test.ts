/** Messages de signalisation (offre, réponse, candidats) : tout ce qui vient du point de rencontre est relu. */
import { describe, expect, it } from 'vitest';
import { MAX_AD_JSON } from '../game/lobby';
import { MAX_CANDIDATE, MAX_ICE_BATCH, MAX_SDP, NO_REASONS, isSdp, noReasonText, parseIce, parseSignal } from './signal';

const ID = 'a'.repeat(16);
const FROM = 'b'.repeat(16);
const FP = '0123456789abcdef';
const SDP = 'v=0\r\no=- 46117317 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=fingerprint:sha-256 AA:BB\r\n';
const CAND = { candidate: 'candidate:842163049 1 udp 1677729535 203.0.113.7 46154 typ srflx raddr 0.0.0.0 rport 0', sdpMid: '0', sdpMLineIndex: 0 };

describe('signalisation : lecture stricte', () => {
  it('accepte les quatre messages de connexion bien formés', () => {
    expect(parseSignal({ t: 'offer', id: ID, from: FROM, fp: FP, sdp: SDP, re: false })).toEqual({ t: 'offer', id: ID, from: FROM, fp: FP, sdp: SDP, re: false });
    expect(parseSignal({ t: 'answer', id: ID, sdp: SDP })).toEqual({ t: 'answer', id: ID, sdp: SDP });
    expect(parseSignal({ t: 'ice', id: ID, by: 'g', c: [CAND] })).toEqual({ t: 'ice', id: ID, by: 'g', c: [CAND] });
    for (const why of NO_REASONS) expect(parseSignal({ t: 'no', id: ID, why })).toEqual({ t: 'no', id: ID, why });
    expect(parseSignal({ t: 'ask', id: ID })).toEqual({ t: 'ask', id: ID });
    expect(parseSignal({ t: 'ad', id: ID, ad: '{}' })).toEqual({ t: 'ad', id: ID, ad: '{}' });
  });

  it('ne garde que les champs attendus (rien d’autre ne traverse)', () => {
    const m = parseSignal({ t: 'answer', id: ID, sdp: SDP, html: '<img onerror=x>', __proto__: { evil: 1 }, extra: { a: 1 } });
    expect(m).toEqual({ t: 'answer', id: ID, sdp: SDP });
    expect(Object.keys(m!)).toEqual(['t', 'id', 'sdp']);
  });

  it('refuse les formes, types et tailles invalides', () => {
    const bad: unknown[] = [
      null, undefined, 42, 'offer', [], {},
      { t: 'offer' },
      { t: 'offer', id: 'court', from: FROM, fp: FP, sdp: SDP, re: false },
      { t: 'offer', id: ID, from: 'pas-un-id', fp: FP, sdp: SDP, re: false },
      { t: 'offer', id: ID, from: FROM, fp: 'XYZ', sdp: SDP, re: false },
      { t: 'offer', id: ID, from: FROM, fp: FP, sdp: SDP, re: 'oui' },
      { t: 'offer', id: ID, from: FROM, fp: FP, sdp: SDP },
      { t: 'offer', id: ID, from: FROM, fp: FP, sdp: '<script>alert(1)</script>', re: false },
      { t: 'offer', id: ID, from: FROM, fp: FP, sdp: 'v=0\r\n' + 'a'.repeat(MAX_SDP), re: false },
      { t: 'offer', id: ID, from: FROM, fp: FP, sdp: 'v=0\r\ns=\u0000\u0007caché\r\na=x:yyyyyyyyyyyyyyy', re: false },
      { t: 'answer', id: ID },
      { t: 'answer', id: ID, sdp: 42 },
      { t: 'no', id: ID, why: 'parce que' },
      { t: 'no', id: ID },
      { t: 'ice', id: ID, by: 'x', c: [CAND] },
      { t: 'ice', id: ID, by: 'g', c: [] },
      { t: 'ice', id: ID, by: 'g', c: 'candidats' },
      { t: 'ice', id: ID, by: 'g', c: Array.from({ length: MAX_ICE_BATCH + 1 }, () => CAND) },
      { t: 'ice', id: ID, by: 'g', c: [CAND, { candidate: 'pas un candidat' }] },
      { t: 'ad', id: ID, ad: 'x'.repeat(MAX_AD_JSON + 1) },
      { t: 'ad', id: ID, ad: { objet: true } },
      { t: 'ask' },
      { t: 'welcome', id: ID },
    ];
    for (const b of bad) expect(parseSignal(b), JSON.stringify(b)?.slice(0, 80)).toBeNull();
  });

  it('description de session : texte SDP imprimable, borné', () => {
    expect(isSdp(SDP)).toBe(true);
    expect(isSdp('')).toBe(false);
    expect(isSdp('v=0')).toBe(false);
    expect(isSdp('x=0\r\n' + SDP)).toBe(false);
    expect(isSdp(SDP + 'é')).toBe(false);
    expect(isSdp(42)).toBe(false);
  });

  it('candidat ICE : forme du navigateur, bornes', () => {
    expect(parseIce(CAND)).toEqual(CAND);
    expect(parseIce({ candidate: CAND.candidate })).toEqual({ candidate: CAND.candidate, sdpMid: null, sdpMLineIndex: null });
    expect(parseIce({ ...CAND, usernameFragment: 'abcd', autre: 1 })).toEqual(CAND);
    for (const bad of [null, 'candidate:1', {}, { candidate: 42 }, { candidate: 'candidate:' + 'x'.repeat(MAX_CANDIDATE) }, { ...CAND, sdpMid: '<b>' }, { ...CAND, sdpMid: 'x'.repeat(17) }, { ...CAND, sdpMLineIndex: -1 }, { ...CAND, sdpMLineIndex: 1.5 }, { ...CAND, sdpMLineIndex: 99 }, { candidate: CAND.candidate + '\r\na=evil' }]) {
      expect(parseIce(bad), JSON.stringify(bad)?.slice(0, 60)).toBeNull();
    }
  });

  it('chaque raison d’échec a un texte clair', () => {
    for (const why of [...NO_REASONS, 'timeout', 'offline', 'absent', 'error', 'kicked', 'rejected'] as const) expect(noReasonText(why).length).toBeGreaterThan(10);
  });
});
