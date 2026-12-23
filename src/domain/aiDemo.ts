// Copilote en mode démonstration (sans connexion au modèle) : quelques phrases types reconnues
// par des règles simples, pour essayer l'interface et pour les tests de parcours.

import { sanitizeResult, type AiContext, type AiRequest, type AiResponse } from './ai';

const n = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function amountIn(s: string): number | null {
  const m = n(s).match(/(\d[\d\s.]*)\s*(k|mille|000|f|fcfa|francs)?/);
  if (!m) return null;
  let v = Number(m[1].replace(/[\s.]/g, ''));
  if (m[2] === 'k' || m[2] === 'mille') v *= 1000;
  return v > 0 ? v : null;
}

export function demoAssist(req: AiRequest, ctx: AiContext): AiResponse {
  if (req.mode === 'rediger') {
    const t = (req.text ?? '').trim();
    const short = /court/i.test(req.instruction ?? '');
    const draft = short ? t.split(/(?<=[.!?])\s+/).slice(0, 2).join(' ') : `${t.replace(/^Bonjour/, 'Bonjour 🙂')}`;
    return { logId: null, draft: `${draft}${short ? '' : ''}`.trim() || t, remaining: 99 };
  }
  if (req.mode === 'etat') {
    return {
      logId: null, remaining: 99,
      inspection: {
        summary: 'Démonstration : une rayure possible au retour.',
        damages: [{ zone: 'Pare-choc avant', description: 'Rayure d’environ 10 cm, absente au départ.', severity: 'leger', photo: 1 }],
        uncertain: 'Lumière différente sur le côté droit : à vérifier sur place.',
      },
    };
  }
  if (req.mode === 'import') {
    return {
      logId: null,
      imported: {
        summary: 'Démonstration : deux véhicules lus sur la photo du cahier.',
        rows: [
          { plate: 'DK-9001-ZZ', brand: 'Toyota', model: 'Corolla', category: 'Berline', year: 2019, fuel: 'Essence', mileage: 98000 },
          { plate: 'DK-9002-ZZ', brand: 'Hyundai', model: 'H1', category: 'Minibus', year: 2018, fuel: 'Diesel', mileage: 154000 },
        ],
      },
      remaining: 99,
    };
  }
  if (req.mode === 'photo') {
    const v = ctx.vehicles[0];
    return {
      logId: null,
      result: sanitizeResult({
        summary: 'Ticket de carburant Total Liberté 6 : 40 litres pour 31 000 F.',
        actions: [{ type: 'depense', confidence: v ? 'moyenne' : 'basse', vehicleId: v?.id, expenseKind: 'carburant', amount: 31000, liters: 40, date: req.today, label: 'Total Liberté 6' }],
      }, ctx, req.today),
      remaining: 99,
    };
  }
  const actions: Record<string, unknown>[] = [];
  for (const part of (req.text ?? '').split(/[\n;]+|\bet puis\b/i).map((x) => x.trim()).filter(Boolean)) {
    const t = n(part);
    const method = /wave/.test(t) ? 'wave' : /\bom\b|orange/.test(t) ? 'orange_money' : 'especes';
    const driver = ctx.drivers.find((d) => t.includes(n(d.name).split(' ')[0]));
    const vehicle = ctx.vehicles.find((v) => t.includes(n(v.model)) || t.includes(n(v.plate)));
    if (/verse|paye|donne/.test(t) && driver) {
      const k = ctx.contracts.find((c) => c.driverId === driver.id);
      actions.push(k ? { type: 'versement_vtc', confidence: 'haute', contractId: k.id, amount: amountIn(part.replace(/^[^\d]*/, '')), method, date: req.today } : { type: 'question', question: `${driver.name} n’a pas de contrat VTC actif.` });
    } else if (/plein|carburant|essence|gasoil|litres?/.test(t)) {
      const liters = Number(t.match(/(\d+)\s*(l\b|litres?)/)?.[1] ?? 0) || null;
      const amount = amountIn(t.replace(/(\d+)\s*(l\b|litres?)/, ''));
      actions.push({ type: 'depense', confidence: vehicle ? 'haute' : 'basse', vehicleId: vehicle?.id, expenseKind: 'carburant', amount, liters, date: req.today });
    } else if (/compteur|km|kilometr/.test(t) && vehicle) {
      actions.push({ type: 'kilometrage', confidence: 'haute', vehicleId: vehicle.id, mileage: amountIn(t.replace(/[a-z]+-?\d*-?[a-z]*/g, ' ')) });
    } else {
      actions.push({ type: 'question', question: 'En démonstration, essayez par exemple : « Modou a versé 15 000 par Wave » ou « Plein de 40 litres pour la Celerio à 31 000 ».' });
    }
  }
  return { logId: null, result: sanitizeResult({ summary: 'Démonstration : voici ce que j’ai compris.', actions }, ctx, req.today), remaining: 99 };
}
