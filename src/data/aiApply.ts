// Enregistre une proposition du copilote après « Confirmer », avec les mêmes contrôles que les formulaires.

import { DOC_FIELD, DOC_LABEL, type AiAction } from '../domain/ai';
import { expenseLabel } from '../domain/expenses';
import type { Driver, ExpenseKind, Vehicle, VtcContract } from '../domain/types';
import type { Store } from './store';

interface Snapshot { vehicles: Vehicle[]; drivers: Driver[]; vtc_contracts: VtcContract[] }

/** Ce qui manque pour enregistrer la proposition ; null si elle est complète. */
export function missingFor(a: AiAction): string | null {
  switch (a.type) {
    case 'versement_vtc': return !a.contractId ? 'Choisissez le chauffeur.' : !a.amount ? 'Indiquez le montant.' : null;
    case 'depense': return !a.vehicleId ? 'Choisissez le véhicule.' : !a.amount ? 'Indiquez le montant.' : null;
    case 'kilometrage': return !a.vehicleId ? 'Choisissez le véhicule.' : !a.mileage ? 'Indiquez le kilométrage.' : null;
    case 'echeance': return !a.vehicleId ? 'Choisissez le véhicule.' : !a.expiry ? 'Indiquez la date.' : null;
    case 'permis': return !a.driverId && !a.clientId ? 'Choisissez le chauffeur ou le client.' : null;
    case 'reservation': return null;
    default: return 'Répondez à la question en complétant votre message.';
  }
}

/** Enregistre l'action ; renvoie le message de confirmation, ou une adresse à ouvrir (réservation). */
export async function applyAction(store: Store, data: Snapshot, a: AiAction, who: string | null): Promise<{ message: string; open?: string }> {
  const miss = missingFor(a);
  if (miss) throw new Error(miss);
  const vehicle = a.vehicleId ? data.vehicles.find((v) => v.id === a.vehicleId) : undefined;
  switch (a.type) {
    case 'versement_vtc': {
      await store.insert('vtc_payments', {
        contractId: a.contractId!, paidOn: a.date!, amount: Math.round(a.amount!), method: a.method ?? 'especes',
        reference: a.reference ?? null, note: 'Saisi avec le copilote', createdBy: who, createdAt: new Date().toISOString(),
        collectedBy: null, handedAt: null, handedBy: null,
      });
      const c = data.vtc_contracts.find((x) => x.id === a.contractId);
      const d = data.drivers.find((x) => x.id === c?.driverId);
      return { message: `Versement de ${d?.name ?? 'chauffeur'} enregistré` };
    }
    case 'depense': {
      const kind = (a.expenseKind ?? 'autre') as ExpenseKind;
      const vtc = a.chargedTo === 'chauffeur' ? data.vtc_contracts.find((c) => c.vehicleId === a.vehicleId && c.status === 'actif') : undefined;
      await store.insert('expenses', {
        vehicleId: a.vehicleId!, date: a.date!, kind, amount: Math.round(a.amount!), label: a.label ?? null,
        mileage: a.mileage ?? null, reservationId: null,
        ...(kind === 'carburant' ? { liters: a.liters ?? null, fullTank: true } : {}),
        ...(vtc ? { chargedTo: 'chauffeur' as const, vtcContractId: vtc.id } : {}),
      });
      if (a.mileage && vehicle && a.mileage > vehicle.mileage) await store.update('vehicles', vehicle.id, { mileage: a.mileage });
      return { message: `${expenseLabel[kind] ?? 'Dépense'} enregistrée sur ${vehicle?.plate ?? 'le véhicule'}` };
    }
    case 'kilometrage': {
      if (vehicle && a.mileage! < vehicle.mileage) throw new Error(`Le compteur de ${vehicle.plate} est déjà à ${vehicle.mileage.toLocaleString('fr-FR')} km.`);
      await store.update('vehicles', a.vehicleId!, { mileage: a.mileage! });
      return { message: `Compteur de ${vehicle?.plate ?? 'véhicule'} mis à jour` };
    }
    case 'echeance': {
      await store.update('vehicles', a.vehicleId!, { [DOC_FIELD[a.document!]]: a.expiry } as never);
      return { message: `${DOC_LABEL[a.document!]} de ${vehicle?.plate ?? 'véhicule'} mise à jour` };
    }
    case 'permis': {
      const patch = { ...(a.licenseNumber ? { licenseNumber: a.licenseNumber } : {}), ...(a.expiry ? { licenseExpiry: a.expiry } : {}) };
      if (a.driverId) await store.update('drivers', a.driverId, patch);
      else await store.update('clients', a.clientId!, patch as never);
      return { message: 'Permis mis à jour' };
    }
    case 'reservation': {
      const p = new URLSearchParams({ nouvelle: '1' });
      if (a.vehicleId) p.set('vehicule', a.vehicleId);
      if (a.clientId) p.set('client', a.clientId);
      if (a.start) p.set('debut', a.start);
      if (a.end) p.set('fin', a.end);
      if (a.withDriver) p.set('chauffeur', '1');
      if (!a.clientId && (a.clientName || a.clientPhone)) p.set('note', `Client à créer : ${[a.clientName, a.clientPhone].filter(Boolean).join(', ')}`);
      return { message: 'Formulaire de réservation prérempli', open: `/reservations?${p.toString()}` };
    }
    default:
      throw new Error('Rien à enregistrer.');
  }
}
