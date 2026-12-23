// src/domain/ai.ts
function contextText(ctx) {
  const v = ctx.vehicles.map((x) => `${x.id} | ${x.plate} | ${x.brand} ${x.model} | ${x.mileage} km`).join("\n");
  const d = ctx.drivers.map((x) => `${x.id} | ${x.name} | ${x.phone}`).join("\n");
  const c = ctx.contracts.map((x) => {
    const dr = ctx.drivers.find((y) => y.id === x.driverId)?.name ?? "?";
    const ve = ctx.vehicles.find((y) => y.id === x.vehicleId)?.plate ?? "?";
    return `${x.id} | ${x.number} | ${dr} | ${ve} | ${x.dailyAmount}/jour`;
  }).join("\n");
  const cl = ctx.clients.slice(0, 300).map((x) => `${x.id} | ${x.name} | ${x.phone}`).join("\n");
  return [
    `VÉHICULES (id | immatriculation | modèle | compteur)
${v || "aucun"}`,
    `CHAUFFEURS (id | nom | téléphone)
${d || "aucun"}`,
    `CONTRATS VTC ACTIFS (id | numéro | chauffeur | véhicule | versement)
${c || "aucun"}`,
    `CLIENTS (id | nom | téléphone)
${cl || "aucun"}`
  ].join("\n\n");
}
var COMMON = `Tu es le copilote de Yoon Fleet, logiciel de gestion de flotte et de location de véhicules en Afrique de l'Ouest (Sénégal surtout). Montants en francs CFA, sans décimales. « 10 000 », « 10 mille », « 10k » = 10000. « Wave », « OM » = Orange Money, « cash » = espèces. Tu ne fais que proposer : le gérant confirme chaque proposition. N'invente jamais d'identifiant : utilise uniquement les id listés, sinon laisse le champ vide et pose une question. Les dates sont au format AAAA-MM-JJ ; « hier », « lundi » se calculent depuis la date du jour. Réponds en français simple.`;
function systemPrompt(mode, today, importKind) {
  if (mode === "rediger") {
    return `${COMMON}

Date du jour : ${today}.
Le gérant te donne un message à envoyer (WhatsApp ou SMS) à un client, un chauffeur ou un propriétaire, et une consigne. Réécris-le avec l'outil « rediger » : même sens, mêmes montants, dates et noms, aucune promesse ni information ajoutée. Ton chaleureux et professionnel, phrases courtes, tutoiement seulement s'il est déjà dans le brouillon, 600 caractères au plus, pas d'émoji sauf s'il y en a dans le brouillon.`;
  }
  if (mode === "etat") {
    return `${COMMON}

Le gérant compare l'état d'un véhicule au départ et au retour d'une location. Les premières photos sont celles du départ, les suivantes celles du retour (le message précise combien). Avec l'outil « etat », liste seulement les dégâts visibles au retour qui n'apparaissent pas au départ : zone (ex. pare-choc avant droit), description courte, gravité (leger, moyen, important) et numéro de la photo du retour qui le montre (1 = première photo du retour). Si les angles ou la lumière ne permettent pas de comparer une zone, dis-le dans « uncertain ». N'invente rien : en cas de doute, ne le classe pas comme dégât. Le gérant vérifie toujours lui-même.`;
  }
  if (mode === "saisie") {
    return `${COMMON}

Date du jour : ${today}.
Le gérant dicte ou écrit une ou plusieurs opérations. Pour chacune, propose une action avec l'outil « proposer » :
- versement_vtc : un chauffeur VTC a versé de l'argent (contractId du contrat actif du chauffeur, amount, method, date).
- depense : carburant, réparation, pièces, pneus, assurance, taxes, amende, péage, lavage, autre (vehicleId, expenseKind parmi carburant, reparation, pieces, pneus, assurance, taxes, amende, peage, lavage, autre ; amount ; liters pour un plein ; mileage si donné ; chargedTo « chauffeur » seulement si le gérant le dit).
- kilometrage : nouveau compteur d'un véhicule (vehicleId, mileage).
- echeance : nouvelle date d'assurance, visite technique, vignette, licence de transport ou carte de taxi (vehicleId, document, expiry).
- reservation : un client prend un véhicule (vehicleId, clientId si connu sinon clientName et clientPhone, start et end en AAAA-MM-JJTHH:MM, withDriver). Sans heure, prends 09:00.
- question : quand il manque une information indispensable (montant, véhicule, chauffeur ambigu…), une seule question courte.
Confiance : haute si tout est explicite, moyenne si tu as déduit un élément, basse si tu hésites.`;
  }
  if (mode === "photo") {
    return `${COMMON}

Date du jour : ${today}.
Le gérant envoie la photo d'un document. Reconnais-le et propose les actions avec l'outil « proposer » :
- ticket ou reçu de carburant : depense avec expenseKind carburant, amount (total payé), liters, date, label = nom de la station ; vehicleId si l'immatriculation ou le texte du gérant l'indique.
- facture de garage, de pièces, de pneus, de lavage, de péage, amende : depense du bon type.
- compteur kilométrique (tableau de bord) : kilometrage avec mileage (nombre entier, sans les décimales du totaliseur partiel).
- attestation d'assurance, certificat de visite technique, vignette, licence de transport, carte de taxi : echeance avec document et expiry (date de fin de validité), vehicleId d'après l'immatriculation.
- carte grise : echeance seulement si une date de validité y figure, sinon question pour dire ce qui a été lu (immatriculation, marque, modèle, première mise en circulation).
- permis de conduire : permis avec licenseNumber et expiry (date de fin de validité), driverId ou clientId d'après le nom.
Si la photo est illisible ou n'est pas un document de flotte, une seule action question qui le dit.`;
  }
  const fields = importKind === "clients" ? "name (nom ou raison sociale), phone, kind (Particulier ou Entreprise), email, idNumber, licenseExpiry (JJ/MM/AAAA), address, city" : importKind === "drivers" ? "name, phone, licenseNumber, licenseCategory, licenseExpiry (JJ/MM/AAAA)" : "plate (immatriculation), brand (marque), model (modèle), category (catégorie : Citadine, Berline, SUV, 4x4, Minibus, Utilitaire…), year, fuel (Essence, Diesel, Hybride, Électrique), mileage, insuranceExpiry, inspectionExpiry, vignetteExpiry (dates en JJ/MM/AAAA)";
  return `${COMMON}

Date du jour : ${today}.
Le gérant envoie la photo de son cahier, un tableau ou une liste copiée de WhatsApp. Recopie chaque ${importKind === "clients" ? "client" : importKind === "drivers" ? "chauffeur" : "véhicule"} trouvé avec l'outil « importer », une ligne par élément, avec les champs : ${fields}. Laisse vide ce qui n'est pas écrit, n'invente rien. Corrige l'orthographe évidente des marques (Toyta → Toyota) et mets les immatriculations au format DK-1234-AB quand c'est clairement une plaque sénégalaise. Ignore les lignes barrées ou les totaux.`;
}
var nullable = (t, extra = {}) => ({ type: [t, "null"], ...extra });
var PROPOSE_TOOL = {
  name: "proposer",
  description: "Propose au gérant les opérations à enregistrer. Il confirmera chacune.",
  input_schema: {
    type: "object",
    required: ["summary", "actions"],
    properties: {
      summary: { type: "string", description: "Une phrase qui résume ce que tu as compris." },
      actions: {
        type: "array",
        maxItems: 10,
        items: {
          type: "object",
          required: ["type", "confidence"],
          properties: {
            type: { type: "string", enum: ["versement_vtc", "depense", "kilometrage", "echeance", "permis", "reservation", "question"] },
            confidence: { type: "string", enum: ["haute", "moyenne", "basse"] },
            note: nullable("string"),
            contractId: nullable("string"),
            amount: nullable("number"),
            method: nullable("string", { enum: ["especes", "wave", "orange_money", "free_money", "carte", "virement", "cheque", null] }),
            date: nullable("string"),
            reference: nullable("string"),
            vehicleId: nullable("string"),
            expenseKind: nullable("string"),
            label: nullable("string"),
            liters: nullable("number"),
            mileage: nullable("number"),
            chargedTo: nullable("string", { enum: ["proprietaire", "chauffeur", null] }),
            document: nullable("string", { enum: ["assurance", "visite", "vignette", "licence", "carte_taxi", null] }),
            expiry: nullable("string"),
            driverId: nullable("string"),
            clientId: nullable("string"),
            licenseNumber: nullable("string"),
            clientName: nullable("string"),
            clientPhone: nullable("string"),
            start: nullable("string"),
            end: nullable("string"),
            withDriver: nullable("boolean"),
            question: nullable("string")
          }
        }
      }
    }
  }
};
var IMPORT_TOOL = {
  name: "importer",
  description: "Recopie les éléments trouvés, une ligne par élément.",
  input_schema: {
    type: "object",
    required: ["summary", "rows"],
    properties: {
      summary: { type: "string", description: "Ce que tu as trouvé, et ce qui était illisible." },
      rows: { type: "array", maxItems: 300, items: { type: "object", additionalProperties: { type: ["string", "number", "null"] } } }
    }
  }
};
var REDIGER_TOOL = {
  name: "rediger",
  description: "Renvoie le message réécrit, prêt à envoyer.",
  input_schema: { type: "object", required: ["text"], properties: { text: { type: "string", maxLength: 1200 } } }
};
var ETAT_TOOL = {
  name: "etat",
  description: "Nouveaux dégâts constatés au retour par rapport au départ.",
  input_schema: {
    type: "object",
    required: ["summary", "damages"],
    properties: {
      summary: { type: "string" },
      damages: {
        type: "array",
        maxItems: 20,
        items: {
          type: "object",
          required: ["zone", "description", "severity"],
          properties: {
            zone: { type: "string" },
            description: { type: "string" },
            severity: { type: "string", enum: ["leger", "moyen", "important"] },
            photo: { type: ["number", "null"] }
          }
        }
      },
      uncertain: { type: ["string", "null"] }
    }
  }
};
function sanitizeInspection(raw, returnCount) {
  const r = raw ?? {};
  const damages = (Array.isArray(r.damages) ? r.damages : []).slice(0, 20).map((d) => ({
    zone: str(d.zone, 80) ?? "Zone non précisée",
    description: str(d.description, 200) ?? "",
    severity: ["leger", "moyen", "important"].includes(String(d.severity)) ? d.severity : "moyen",
    photo: typeof d.photo === "number" && d.photo >= 1 && d.photo <= returnCount ? Math.round(d.photo) : null
  })).filter((d) => d.description);
  return { summary: str(r.summary, 400) ?? (damages.length ? "Nouveaux dégâts possibles." : "Aucun nouveau dégât visible."), damages, uncertain: str(r.uncertain, 400) };
}
var EXPENSE_KINDS = ["carburant", "reparation", "pieces", "pneus", "assurance", "taxes", "amende", "peage", "lavage", "autre"];
var METHODS = ["especes", "wave", "orange_money", "free_money", "carte", "virement", "cheque"];
var DOCS = ["assurance", "visite", "vignette", "licence", "carte_taxi"];
var isDay = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00Z"));
var isStamp = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s) && !Number.isNaN(Date.parse(s.slice(0, 16)));
var num = (n, max = 1e10) => typeof n === "number" && Number.isFinite(n) && n > 0 && n <= max ? n : null;
var str = (s, max = 200) => typeof s === "string" && s.trim() ? s.trim().slice(0, max) : null;
function sanitizeResult(raw, ctx, today) {
  const r = raw ?? {};
  const ids = {
    v: new Set(ctx.vehicles.map((x) => x.id)),
    d: new Set(ctx.drivers.map((x) => x.id)),
    c: new Set(ctx.clients.map((x) => x.id)),
    k: new Set(ctx.contracts.map((x) => x.id))
  };
  const keep = (set, id) => typeof id === "string" && set.has(id) ? id : null;
  const out = [];
  for (const a of (Array.isArray(r.actions) ? r.actions : []).slice(0, 10)) {
    const confidence = a.confidence === "haute" || a.confidence === "moyenne" ? a.confidence : "basse";
    const base = { confidence, note: str(a.note, 300) };
    const ask = (q) => out.push({ type: "question", confidence: "basse", question: q });
    switch (a.type) {
      case "versement_vtc": {
        const contractId = keep(ids.k, a.contractId);
        const amount = num(a.amount, 1e8);
        if (!contractId || !amount) {
          ask(str(a.question) ?? "Pour quel chauffeur et quel montant ?");
          break;
        }
        out.push({ ...base, type: "versement_vtc", contractId, amount: Math.round(amount), method: METHODS.includes(a.method) ? a.method : "especes", date: isDay(a.date) ? a.date : today, reference: str(a.reference, 80) });
        break;
      }
      case "depense": {
        const vehicleId = keep(ids.v, a.vehicleId);
        const amount = num(a.amount, 1e9);
        if (!amount) {
          ask(str(a.question) ?? "Quel est le montant de la dépense ?");
          break;
        }
        out.push({
          ...base,
          type: "depense",
          vehicleId,
          amount: Math.round(amount),
          expenseKind: EXPENSE_KINDS.includes(String(a.expenseKind)) ? String(a.expenseKind) : "autre",
          date: isDay(a.date) ? a.date : today,
          label: str(a.label, 120),
          liters: num(a.liters, 2e3) ? Math.round(a.liters * 100) / 100 : null,
          mileage: num(a.mileage, 5e6) ? Math.round(a.mileage) : null,
          chargedTo: a.chargedTo === "chauffeur" ? "chauffeur" : null,
          confidence: vehicleId ? confidence : "basse"
        });
        break;
      }
      case "kilometrage": {
        const vehicleId = keep(ids.v, a.vehicleId);
        const mileage = num(a.mileage, 5e6);
        if (!mileage) {
          ask(str(a.question) ?? "Quel kilométrage ?");
          break;
        }
        out.push({ ...base, type: "kilometrage", vehicleId, mileage: Math.round(mileage), confidence: vehicleId ? confidence : "basse" });
        break;
      }
      case "echeance": {
        const vehicleId = keep(ids.v, a.vehicleId);
        if (!DOCS.includes(a.document) || !isDay(a.expiry)) {
          ask(str(a.question) ?? "Quel document et quelle date de fin de validité ?");
          break;
        }
        out.push({ ...base, type: "echeance", vehicleId, document: a.document, expiry: a.expiry, confidence: vehicleId ? confidence : "basse" });
        break;
      }
      case "permis": {
        const driverId = keep(ids.d, a.driverId);
        const clientId = driverId ? null : keep(ids.c, a.clientId);
        if (!isDay(a.expiry) && !str(a.licenseNumber)) {
          ask(str(a.question) ?? "Le permis est-il lisible ?");
          break;
        }
        out.push({ ...base, type: "permis", driverId, clientId, licenseNumber: str(a.licenseNumber, 40), expiry: isDay(a.expiry) ? a.expiry : null, clientName: str(a.clientName, 120), confidence: driverId || clientId ? confidence : "basse" });
        break;
      }
      case "reservation": {
        out.push({
          ...base,
          type: "reservation",
          vehicleId: keep(ids.v, a.vehicleId),
          clientId: keep(ids.c, a.clientId),
          clientName: str(a.clientName, 120),
          clientPhone: str(a.clientPhone, 30),
          start: isStamp(a.start) ? a.start.slice(0, 16) : null,
          end: isStamp(a.end) ? a.end.slice(0, 16) : null,
          withDriver: a.withDriver === true
        });
        break;
      }
      case "question":
        ask(str(a.question, 300) ?? "Pouvez-vous préciser ?");
        break;
      default:
        break;
    }
  }
  return { summary: str(r.summary, 400) ?? (out.length ? "Voici ce que j’ai compris." : "Je n’ai rien trouvé à enregistrer."), actions: out };
}
function aiQuota(plan, trial) {
  if (trial) return 150;
  return plan === "essentiel" ? 60 : plan === "pro" ? 600 : 2e3;
}

// supabase/functions/ai-assist/core.ts
var MAX_IMAGES = 4;
var MAX_ETAT_IMAGES = 12;
var MAX_IMAGE_B64 = 45e5;
var MAX_TEXT = 8e3;
var cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
var json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
async function handle(req, admin, callModel) {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ logId: null, error: "POST attendu" }, 405);
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s*/i, "");
  const { data: u } = await admin.auth.getUser(jwt);
  if (!u?.user) return json({ logId: null, error: "Non connecté" }, 401);
  const body = await req.json().catch(() => ({}));
  if (!body.orgId || !["saisie", "photo", "import", "rediger", "etat"].includes(body.mode ?? "")) return json({ logId: null, error: "Demande incomplète" }, 400);
  const today = /^\d{4}-\d{2}-\d{2}$/.test(body.today ?? "") ? body.today : (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
  const text = (body.text ?? "").slice(0, MAX_TEXT).trim();
  const images = (body.images ?? []).slice(0, body.mode === "etat" ? MAX_ETAT_IMAGES : MAX_IMAGES).filter((i) => i && typeof i.data === "string" && i.data.length <= MAX_IMAGE_B64 && ["image/jpeg", "image/png", "image/webp", "application/pdf"].includes(i.mediaType));
  if (body.mode === "saisie" && !text) return json({ logId: null, error: "Écrivez ou dictez ce qu’il faut enregistrer." }, 400);
  if (body.mode === "photo" && images.length === 0) return json({ logId: null, error: "Ajoutez une photo." }, 400);
  if (body.mode === "import" && images.length === 0 && !text) return json({ logId: null, error: "Ajoutez une photo du cahier ou collez la liste." }, 400);
  if (body.mode === "rediger" && !text) return json({ logId: null, error: "Aucun message à réécrire." }, 400);
  const departCount = Math.max(0, Math.min(images.length, Math.round(Number(body.departCount ?? 0))));
  if (body.mode === "etat" && (departCount === 0 || departCount === images.length)) return json({ logId: null, error: "Il faut des photos du départ et du retour." }, 400);
  const { data: member } = await admin.from("memberships").select("role").eq("org_id", body.orgId).eq("user_id", u.user.id).maybeSingle();
  if (!member || member.role === "employe") return json({ logId: null, error: "Non autorisé" }, 403);
  const { data: org } = await admin.from("organizations").select("plan, trial_ends_at, paid_until").eq("id", body.orgId).single();
  const trial = !!org?.trial_ends_at && Date.parse(org.trial_ends_at) > Date.now();
  const quota = aiQuota(org?.plan ?? "essentiel", trial);
  const month = today.slice(0, 7);
  const { data: taken, error: qErr } = await admin.rpc("ai_take_quota", { p_org: body.orgId, p_month: month, p_limit: quota });
  if (qErr) return json({ logId: null, error: "Service indisponible, réessayez." }, 500);
  const used = typeof taken === "number" ? taken : -1;
  if (used < 0) {
    return json({ logId: null, error: `Vous avez utilisé les ${quota} demandes au copilote incluses ce mois-ci. La saisie manuelle reste disponible.`, remaining: 0 }, 429);
  }
  const ctx = await loadContext(admin, body.orgId, body.mode === "saisie" || body.mode === "photo");
  const system = systemPrompt(body.mode, today, body.importKind);
  const content = [];
  for (const img of images) {
    content.push(img.mediaType === "application/pdf" ? { type: "document", source: { type: "base64", media_type: img.mediaType, data: img.data } } : { type: "image", source: { type: "base64", media_type: img.mediaType, data: img.data } });
  }
  const instruction = (body.instruction ?? "").slice(0, 300).trim();
  const userText = body.mode === "import" ? text ? `Liste du gérant :
${text}` : "Recopie le contenu du document." : body.mode === "rediger" ? `CONSIGNE : ${instruction || "Rends-le plus clair et plus chaleureux."}

BROUILLON :
${text}` : body.mode === "etat" ? `Les ${departCount} premières photos sont celles du DÉPART, les ${images.length - departCount} suivantes celles du RETOUR.${text ? `
Remarque du gérant : ${text}` : ""}` : `${contextText(ctx)}

MESSAGE DU GÉRANT :
${text || "(photo seule)"}`;
  content.push({ type: "text", text: userText });
  const tool = body.mode === "import" ? IMPORT_TOOL : body.mode === "rediger" ? REDIGER_TOOL : body.mode === "etat" ? ETAT_TOOL : PROPOSE_TOOL;
  const reply = await callModel({ system, content, tool, maxTokens: body.mode === "import" ? 8e3 : 2e3 });
  await admin.rpc("ai_add_tokens", { p_org: body.orgId, p_month: month, p_in: reply.inputTokens, p_out: reply.outputTokens });
  if (reply.error || !reply.input) {
    await admin.rpc("ai_refund_quota", { p_org: body.orgId, p_month: month });
    return json({ logId: null, error: "Le copilote n’a pas pu répondre. Réessayez ou saisissez à la main." }, 502);
  }
  let response;
  if (body.mode === "rediger") {
    const draft = String(reply.input.text ?? "").trim().slice(0, 1200);
    response = { logId: null, draft: draft || text };
  } else if (body.mode === "etat") {
    response = { logId: null, inspection: sanitizeInspection(reply.input, images.length - departCount) };
  } else if (body.mode === "import") {
    const raw = reply.input;
    const rows = (Array.isArray(raw.rows) ? raw.rows : []).slice(0, 300).filter((r) => r && typeof r === "object");
    response = { logId: null, imported: { summary: String(raw.summary ?? "").slice(0, 400), rows } };
  } else {
    response = { logId: null, result: sanitizeResult(reply.input, ctx, today) };
  }
  const { data: log } = await admin.from("ai_log").insert({
    org_id: body.orgId,
    user_id: u.user.id,
    mode: body.mode,
    import_kind: body.importKind ?? null,
    input_text: text.slice(0, 1e3) || null,
    images: images.length,
    output: response.result ?? response.inspection ?? (response.draft ? { draft: response.draft } : { summary: response.imported?.summary, rows: response.imported?.rows.length }),
    input_tokens: reply.inputTokens,
    output_tokens: reply.outputTokens
  }).select("id").single();
  return json({ ...response, logId: log?.id ?? null, remaining: Math.max(0, quota - used) });
}
async function loadContext(admin, orgId, full) {
  if (!full) return { vehicles: [], drivers: [], clients: [], contracts: [] };
  const [v, d, c, k] = await Promise.all([
    admin.from("vehicles").select("id, plate, brand, model, mileage").eq("org_id", orgId).eq("out_of_service", false).limit(400),
    admin.from("drivers").select("id, name, phone").eq("org_id", orgId).eq("active", true).limit(300),
    admin.from("clients").select("id, name, phone").eq("org_id", orgId).order("created_at", { ascending: false }).limit(300),
    admin.from("vtc_contracts").select("id, number, driver_id, vehicle_id, daily_amount").eq("org_id", orgId).in("status", ["actif", "suspendu"]).limit(300)
  ]);
  const list = (r) => r.data ?? [];
  const s = (x) => String(x ?? "");
  return {
    vehicles: list(v).map((x) => ({ id: s(x.id), plate: s(x.plate), brand: s(x.brand), model: s(x.model), mileage: Number(x.mileage ?? 0) })),
    drivers: list(d).map((x) => ({ id: s(x.id), name: s(x.name), phone: s(x.phone) })),
    clients: list(c).map((x) => ({ id: s(x.id), name: s(x.name), phone: s(x.phone) })),
    contracts: list(k).map((x) => ({ id: s(x.id), number: s(x.number), driverId: s(x.driver_id), vehicleId: s(x.vehicle_id), dailyAmount: Number(x.daily_amount ?? 0) }))
  };
}
export {
  handle
};
