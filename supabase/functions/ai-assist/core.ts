// Copilote Yoon Fleet : logique de la fonction ai-assist (l'entrée index.js fournit les accès).
// Corps : { orgId, mode: 'saisie' | 'photo' | 'import', text?, images?, importKind?, today }.
// Contrôles : utilisateur connecté, membre du compte (pas employé), quota mensuel, taille des envois.
// Rien n'est écrit dans les données du gérant : la fonction ne renvoie que des propositions.
import {
  aiQuota, contextText, ETAT_TOOL, IMPORT_TOOL, PROPOSE_TOOL, REDIGER_TOOL, sanitizeInspection, sanitizeResult, systemPrompt,
  type AiContext, type AiRequest, type AiResponse,
} from '../../../src/domain/ai';
import type { Plan } from '../../../src/domain/types';

/** Ce que la fonction utilise du client Supabase (clé de service). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Query = any;
export interface Admin {
  auth: { getUser(jwt: string): Promise<{ data: { user: { id: string } | null } | null }> };
  from(table: string): Query;
  rpc(name: string, args?: Record<string, unknown>): Promise<{ data: unknown; error: unknown }>;
}
type Row = Record<string, unknown>;

export interface ModelCall {
  system: string;
  content: unknown[];
  tool: typeof PROPOSE_TOOL | typeof IMPORT_TOOL | typeof REDIGER_TOOL | typeof ETAT_TOOL;
  maxTokens: number;
}
export interface ModelReply { input?: unknown; inputTokens: number; outputTokens: number; error?: string }

const MAX_IMAGES = 4;
const MAX_ETAT_IMAGES = 12; // 6 du départ, 6 du retour
const MAX_IMAGE_B64 = 4_500_000; // ~3,3 Mo par image après réduction côté application
const MAX_TEXT = 8000;

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: AiResponse | Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

export async function handle(req: Request, admin: Admin, callModel: (c: ModelCall) => Promise<ModelReply>): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ logId: null, error: 'POST attendu' }, 405);
  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s*/i, '');
  const { data: u } = await admin.auth.getUser(jwt);
  if (!u?.user) return json({ logId: null, error: 'Non connecté' }, 401);

  const body = (await req.json().catch(() => ({}))) as Partial<AiRequest>;
  if (!body.orgId || !['saisie', 'photo', 'import', 'rediger', 'etat'].includes(body.mode ?? '')) return json({ logId: null, error: 'Demande incomplète' }, 400);
  const today = /^\d{4}-\d{2}-\d{2}$/.test(body.today ?? '') ? body.today! : new Date().toISOString().slice(0, 10);
  const text = (body.text ?? '').slice(0, MAX_TEXT).trim();
  const images = (body.images ?? []).slice(0, body.mode === 'etat' ? MAX_ETAT_IMAGES : MAX_IMAGES).filter((i) => i && typeof i.data === 'string' && i.data.length <= MAX_IMAGE_B64
    && ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(i.mediaType));
  if (body.mode === 'saisie' && !text) return json({ logId: null, error: 'Écrivez ou dictez ce qu’il faut enregistrer.' }, 400);
  if (body.mode === 'photo' && images.length === 0) return json({ logId: null, error: 'Ajoutez une photo.' }, 400);
  if (body.mode === 'import' && images.length === 0 && !text) return json({ logId: null, error: 'Ajoutez une photo du cahier ou collez la liste.' }, 400);
  if (body.mode === 'rediger' && !text) return json({ logId: null, error: 'Aucun message à réécrire.' }, 400);
  const departCount = Math.max(0, Math.min(images.length, Math.round(Number(body.departCount ?? 0))));
  if (body.mode === 'etat' && (departCount === 0 || departCount === images.length)) return json({ logId: null, error: 'Il faut des photos du départ et du retour.' }, 400);

  const { data: member } = await admin.from('memberships').select('role').eq('org_id', body.orgId).eq('user_id', u.user.id).maybeSingle();
  if (!member || member.role === 'employe') return json({ logId: null, error: 'Non autorisé' }, 403);
  const { data: org } = await admin.from('organizations').select('plan, trial_ends_at, paid_until').eq('id', body.orgId).single();
  const trial = !!org?.trial_ends_at && Date.parse(org.trial_ends_at) > Date.now();
  const quota = aiQuota((org?.plan ?? 'essentiel') as Plan, trial);

  // Quota du mois : réservé avant l'appel, pour qu'un double clic ne le dépasse pas.
  const month = today.slice(0, 7);
  const { data: taken, error: qErr } = await admin.rpc('ai_take_quota', { p_org: body.orgId, p_month: month, p_limit: quota });
  if (qErr) return json({ logId: null, error: 'Service indisponible, réessayez.' }, 500);
  const used = typeof taken === 'number' ? taken : -1;
  if (used < 0) {
    return json({ logId: null, error: `Vous avez utilisé les ${quota} demandes au copilote incluses ce mois-ci. La saisie manuelle reste disponible.`, remaining: 0 }, 429);
  }

  const ctx = await loadContext(admin, body.orgId, body.mode === 'saisie' || body.mode === 'photo');
  const system = systemPrompt(body.mode!, today, body.importKind);
  const content: unknown[] = [];
  for (const img of images) {
    content.push(img.mediaType === 'application/pdf'
      ? { type: 'document', source: { type: 'base64', media_type: img.mediaType, data: img.data } }
      : { type: 'image', source: { type: 'base64', media_type: img.mediaType, data: img.data } });
  }
  const instruction = (body.instruction ?? '').slice(0, 300).trim();
  const userText = body.mode === 'import'
    ? (text ? `Liste du gérant :\n${text}` : 'Recopie le contenu du document.')
    : body.mode === 'rediger'
      ? `CONSIGNE : ${instruction || 'Rends-le plus clair et plus chaleureux.'}\n\nBROUILLON :\n${text}`
      : body.mode === 'etat'
        ? `Les ${departCount} premières photos sont celles du DÉPART, les ${images.length - departCount} suivantes celles du RETOUR.${text ? `\nRemarque du gérant : ${text}` : ''}`
        : `${contextText(ctx)}\n\nMESSAGE DU GÉRANT :\n${text || '(photo seule)'}`;
  content.push({ type: 'text', text: userText });

  const tool = body.mode === 'import' ? IMPORT_TOOL : body.mode === 'rediger' ? REDIGER_TOOL : body.mode === 'etat' ? ETAT_TOOL : PROPOSE_TOOL;
  const reply = await callModel({ system, content, tool, maxTokens: body.mode === 'import' ? 8000 : 2000 });
  await admin.rpc('ai_add_tokens', { p_org: body.orgId, p_month: month, p_in: reply.inputTokens, p_out: reply.outputTokens });
  if (reply.error || !reply.input) {
    await admin.rpc('ai_refund_quota', { p_org: body.orgId, p_month: month });
    return json({ logId: null, error: 'Le copilote n’a pas pu répondre. Réessayez ou saisissez à la main.' }, 502);
  }

  let response: AiResponse;
  if (body.mode === 'rediger') {
    const draft = String((reply.input as { text?: unknown }).text ?? '').trim().slice(0, 1200);
    response = { logId: null, draft: draft || text };
  } else if (body.mode === 'etat') {
    response = { logId: null, inspection: sanitizeInspection(reply.input, images.length - departCount) };
  } else if (body.mode === 'import') {
    const raw = reply.input as { summary?: unknown; rows?: unknown };
    const rows = (Array.isArray(raw.rows) ? raw.rows : []).slice(0, 300).filter((r) => r && typeof r === 'object') as Record<string, string | number | null>[];
    response = { logId: null, imported: { summary: String(raw.summary ?? '').slice(0, 400), rows } };
  } else {
    response = { logId: null, result: sanitizeResult(reply.input, ctx, today) };
  }
  const { data: log } = await admin.from('ai_log').insert({
    org_id: body.orgId, user_id: u.user.id, mode: body.mode, import_kind: body.importKind ?? null,
    input_text: text.slice(0, 1000) || null, images: images.length,
    output: response.result ?? response.inspection ?? (response.draft ? { draft: response.draft } : { summary: response.imported?.summary, rows: response.imported?.rows.length }),
    input_tokens: reply.inputTokens, output_tokens: reply.outputTokens,
  }).select('id').single();
  return json({ ...response, logId: log?.id ?? null, remaining: Math.max(0, quota - used) });
}

async function loadContext(admin: Admin, orgId: string, full: boolean): Promise<AiContext> {
  if (!full) return { vehicles: [], drivers: [], clients: [], contracts: [] };
  const [v, d, c, k] = await Promise.all([
    admin.from('vehicles').select('id, plate, brand, model, mileage').eq('org_id', orgId).eq('out_of_service', false).limit(400),
    admin.from('drivers').select('id, name, phone').eq('org_id', orgId).eq('active', true).limit(300),
    admin.from('clients').select('id, name, phone').eq('org_id', orgId).order('created_at', { ascending: false }).limit(300),
    admin.from('vtc_contracts').select('id, number, driver_id, vehicle_id, daily_amount').eq('org_id', orgId).in('status', ['actif', 'suspendu']).limit(300),
  ]);
  const list = (r: { data?: Row[] | null }) => r.data ?? [];
  const s = (x: unknown) => String(x ?? '');
  return {
    vehicles: list(v).map((x) => ({ id: s(x.id), plate: s(x.plate), brand: s(x.brand), model: s(x.model), mileage: Number(x.mileage ?? 0) })),
    drivers: list(d).map((x) => ({ id: s(x.id), name: s(x.name), phone: s(x.phone) })),
    clients: list(c).map((x) => ({ id: s(x.id), name: s(x.name), phone: s(x.phone) })),
    contracts: list(k).map((x) => ({ id: s(x.id), number: s(x.number), driverId: s(x.driver_id), vehicleId: s(x.vehicle_id), dailyAmount: Number(x.daily_amount ?? 0) })),
  };
}
