import { describe, expect, it, vi } from 'vitest';
import { handle, type ModelCall } from '../../supabase/functions/ai-assist/core';

// Faux client Supabase : juste ce que la fonction utilise.
function fakeAdmin(opts: { role?: string | null; used?: number; plan?: string }) {
  const calls: { rpc: string[]; logs: unknown[] } = { rpc: [], logs: [] };
  const rows: Record<string, unknown[]> = {
    vehicles: [{ id: 'v1', plate: 'DK-1000-AA', brand: 'Suzuki', model: 'Celerio', mileage: 52000 }],
    drivers: [{ id: 'd1', name: 'Modou Faye', phone: '771234567' }],
    clients: [],
    vtc_contracts: [{ id: 'k1', number: 'VTC-1', driver_id: 'd1', vehicle_id: 'v1', daily_amount: 15000 }],
  };
  const chain = (table: string) => {
    const q: Record<string, unknown> = {};
    const self = () => q;
    for (const m of ['select', 'eq', 'in', 'order', 'limit']) q[m] = self;
    q.maybeSingle = async () => ({ data: table === 'memberships' ? (opts.role === null ? null : { role: opts.role ?? 'direction' }) : null });
    q.single = async () => (table === 'organizations' ? { data: { plan: opts.plan ?? 'pro', trial_ends_at: null } } : { data: { id: 'log1' } });
    q.insert = (row: unknown) => { calls.logs.push(row); return q; };
    q.then = (res: (v: unknown) => void) => res({ data: rows[table] ?? [] });
    return q;
  };
  const admin = {
    auth: { getUser: async (jwt: string) => ({ data: { user: jwt === 'jeton' ? { id: 'u1' } : null } }) },
    from: chain,
    rpc: async (name: string) => { calls.rpc.push(name); return { data: name === 'ai_take_quota' ? opts.used ?? 1 : null, error: null }; },
  };
  return { admin: admin as never, calls };
}

const req = (body: unknown, jwt = 'jeton') => new Request('https://x/ai-assist', { method: 'POST', headers: { Authorization: `Bearer ${jwt}` }, body: JSON.stringify(body) });
const model = (input: unknown) => vi.fn(async (_c: ModelCall) => ({ input, inputTokens: 1200, outputTokens: 80 }));

describe('fonction ai-assist', () => {
  it('propose un versement vérifié, note le quota, les jetons et le journal', async () => {
    const { admin, calls } = fakeAdmin({});
    const m = model({ summary: 'Versement', actions: [{ type: 'versement_vtc', confidence: 'haute', contractId: 'k1', amount: 15000, method: 'wave' }] });
    const res = await handle(req({ orgId: 'o1', mode: 'saisie', text: 'Modou a versé 15000 par Wave', today: '2026-12-22' }), admin, m);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.result.actions[0]).toMatchObject({ type: 'versement_vtc', contractId: 'k1', date: '2026-12-22' });
    expect(body.logId).toBe('log1');
    expect(calls.rpc).toEqual(['ai_take_quota', 'ai_add_tokens']);
    const sent = m.mock.calls[0][0];
    expect(sent.tool.name).toBe('proposer');
    expect(JSON.stringify(sent.content)).toContain('k1 | VTC-1 | Modou Faye');
  });
  it('refuse sans connexion, pour un employé, ou sans contenu', async () => {
    expect((await handle(req({ orgId: 'o1', mode: 'saisie', text: 'x' }, ''), fakeAdmin({}).admin, model({}))).status).toBe(401);
    expect((await handle(req({ orgId: 'o1', mode: 'saisie', text: 'x' }), fakeAdmin({ role: 'employe' }).admin, model({}))).status).toBe(403);
    expect((await handle(req({ orgId: 'o1', mode: 'saisie', text: 'x' }), fakeAdmin({ role: null }).admin, model({}))).status).toBe(403);
    expect((await handle(req({ orgId: 'o1', mode: 'photo' }), fakeAdmin({}).admin, model({}))).status).toBe(400);
  });
  it('quota atteint : message clair, pas d’appel au modèle', async () => {
    const m = model({});
    const res = await handle(req({ orgId: 'o1', mode: 'saisie', text: 'x' }), fakeAdmin({ used: -1, plan: 'essentiel' }).admin, m);
    expect(res.status).toBe(429);
    expect((await res.json()).error).toMatch(/60 demandes/);
    expect(m).not.toHaveBeenCalled();
  });
  it('erreur du modèle : quota rendu', async () => {
    const { admin, calls } = fakeAdmin({});
    const res = await handle(req({ orgId: 'o1', mode: 'saisie', text: 'x' }), admin, async () => ({ error: 'surcharge', inputTokens: 0, outputTokens: 0 }));
    expect(res.status).toBe(502);
    expect(calls.rpc).toContain('ai_refund_quota');
  });
  it('import : lignes renvoyées telles quelles, outil « importer »', async () => {
    const m = model({ summary: '2 véhicules', rows: [{ plate: 'DK-1', brand: 'Toyota' }, 'bruit', { plate: 'DK-2' }] });
    const res = await handle(req({ orgId: 'o1', mode: 'import', importKind: 'vehicles', images: [{ mediaType: 'image/jpeg', data: 'AAAA' }] }), fakeAdmin({}).admin, m);
    const body = await res.json();
    expect(body.imported.rows).toHaveLength(2);
    expect(m.mock.calls[0][0].tool.name).toBe('importer');
    expect(JSON.stringify(m.mock.calls[0][0].content)).toContain('"type":"image"');
  });
});

describe('fonction ai-assist : réécriture et état des lieux', () => {
  it('réécrit un message sans le contexte du compte', async () => {
    const m = model({ text: 'Bonjour Awa, merci de verser l’acompte.' });
    const res = await handle(req({ orgId: 'o1', mode: 'rediger', text: 'bjr awa acompte stp', instruction: 'Plus poli', today: '2026-12-23' }), fakeAdmin({}).admin, m);
    const body = await res.json();
    expect(body.draft).toBe('Bonjour Awa, merci de verser l’acompte.');
    const sent = JSON.stringify(m.mock.calls[0][0].content);
    expect(sent).toContain('CONSIGNE : Plus poli');
    expect(sent).not.toContain('VÉHICULES');
    expect(m.mock.calls[0][0].tool.name).toBe('rediger');
  });
  it('compare départ et retour, photos numérotées depuis le retour', async () => {
    const img = { mediaType: 'image/jpeg', data: 'AAAA' };
    const m = model({ summary: 'Une rayure', damages: [{ zone: 'Avant', description: 'Rayure', severity: 'enorme', photo: 9 }, { zone: 'Arrière', description: '', severity: 'leger' }] });
    const res = await handle(req({ orgId: 'o1', mode: 'etat', images: [img, img, img, img], departCount: 2, today: '2026-12-23' }), fakeAdmin({}).admin, m);
    const body = await res.json();
    expect(body.inspection.damages).toEqual([{ zone: 'Avant', description: 'Rayure', severity: 'moyen', photo: null }]);
    expect(JSON.stringify(m.mock.calls[0][0].content)).toContain('Les 2 premières photos sont celles du DÉPART');
    const bad = await handle(req({ orgId: 'o1', mode: 'etat', images: [img, img], departCount: 2 }), fakeAdmin({}).admin, model({}));
    expect(bad.status).toBe(400);
  });
});
