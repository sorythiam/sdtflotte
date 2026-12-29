import { useMemo, useState, type FormEvent } from 'react';
import { ExpenseTabs } from '../components/ExpenseTabs';
import { cur } from '../domain/currency';
import { Empty, ErrorBox, Modal } from '../components/ui';
import { cardName, defaultCard, gradeLabel, gradeOf, PAYMENTS } from '../domain/fuel';
import { EXPENSE_KINDS, expenseLabel, expensesIn, summarizeExpenses, validateExpense } from '../domain/expenses';
import { dateShort, money, num } from '../domain/format';
import type { Expense, ExpenseKind, ExpensePayment } from '../domain/types';
import { useData } from '../state/DataContext';
import { useSignedUrls } from '../state/useSignedUrls';
import { shrinkPhoto } from '../components/photos';

const MAX_RECEIPT = 5 * 1024 * 1024;

export type Range = 'mois' | 'mois-1' | '3mois' | 'annee' | 'tout';
export const ranges: [Range, string][] = [
  ['mois', 'Ce mois'],
  ['mois-1', 'Mois dernier'],
  ['3mois', '3 derniers mois'],
  ['annee', 'Cette année'],
  ['tout', 'Tout'],
];

export function rangeBounds(r: Range, now: Date): { from: string; to: string } {
  const y = now.getFullYear();
  const m = now.getMonth();
  const d = (yy: number, mm: number) => {
    const x = new Date(Date.UTC(yy, mm, 1));
    return x.toISOString().slice(0, 10);
  };
  switch (r) {
    case 'mois': return { from: d(y, m), to: d(y, m + 1) };
    case 'mois-1': return { from: d(y, m - 1), to: d(y, m) };
    case '3mois': return { from: d(y, m - 2), to: d(y, m + 1) };
    case 'annee': return { from: d(y, 0), to: d(y + 1, 0) };
    case 'tout': return { from: '0000-01-01', to: '9999-12-31' };
  }
}

export function Expenses() {
  const { data, now, can } = useData();
  const [range, setRange] = useState<Range>('mois');
  const [vehicleId, setVehicleId] = useState('');
  const [kind, setKind] = useState<ExpenseKind | ''>('');
  const [editing, setEditing] = useState<Expense | 'new' | null>(null);
  const canWrite = can('direction', 'agent', 'comptable', 'mecanicien');
  const canDelete = can('direction', 'comptable');

  const { from, to } = rangeBounds(range, now);
  const list = useMemo(
    () =>
      expensesIn(data.expenses, from, to)
        .filter((e) => (!vehicleId || e.vehicleId === vehicleId) && (!kind || e.kind === kind))
        .sort((a, b) => b.date.localeCompare(a.date)),
    [data.expenses, from, to, vehicleId, kind],
  );
  const sum = summarizeExpenses(list);
  const vehicleName = (id: string) => {
    const v = data.vehicles.find((x) => x.id === id);
    return v ? `${v.brand} ${v.model}` : 'Véhicule supprimé';
  };

  return (
    <>
      <ExpenseTabs />
      <header className="page-head">
        <div>
          <h1>Dépenses</h1>
          <p className="small muted" style={{ margin: 0 }}>
            Carburant, pneus, réparations, amendes… Les entretiens planifiés restent dans Maintenance. Tout est déduit de la marge dans les rapports.
          </p>
        </div>
        {canWrite && (
          <button className="btn btn-primary" onClick={() => setEditing('new')} disabled={data.vehicles.length === 0}>
            Ajouter une dépense
          </button>
        )}
      </header>

      <div className="row">
        <div className="tabs" role="group" aria-label="Période">
          {ranges.map(([k, l]) => (
            <button key={k} type="button" aria-pressed={range === k} onClick={() => setRange(k)}>{l}</button>
          ))}
        </div>
        <select value={vehicleId} onChange={(e) => setVehicleId(e.target.value)} aria-label="Véhicule" style={{ width: 'auto' }}>
          <option value="">Tous les véhicules</option>
          {data.vehicles.map((v) => <option key={v.id} value={v.id}>{v.brand} {v.model} · {v.plate}</option>)}
        </select>
        <select value={kind} onChange={(e) => setKind(e.target.value as ExpenseKind | '')} aria-label="Type" style={{ width: 'auto' }}>
          <option value="">Tous les types</option>
          {EXPENSE_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </div>

      <section className="kpis" aria-label="Totaux">
        <div className="card kpi">
          <span className="kpi-label">Total</span>
          <span className="kpi-value num">{money(sum.total, '')}</span>
          <span className="small muted">{list.length} dépense{list.length > 1 ? 's' : ''}</span>
        </div>
        {sum.byKind.slice(0, 3).map((k) => (
          <div key={k.kind} className="card kpi">
            <span className="kpi-label">{k.label}</span>
            <span className="kpi-value num">{money(k.amount, '')}</span>
            <span className="small muted">{sum.total ? Math.round((k.amount / sum.total) * 100) : 0} % du total</span>
          </div>
        ))}
      </section>

      <section className="card" aria-labelledby="liste">
        <h2 id="liste" className="sr-only">Liste des dépenses</h2>
        {list.length === 0 ? (
          <Empty>Aucune dépense sur cette période.</Empty>
        ) : (
          <div className="table-wrap m-stack">
            <table className="data">
              <thead>
                <tr><th>Date</th><th>Véhicule</th><th>Type</th><th>Libellé</th><th className="right">Km</th><th className="right">Montant</th><th /></tr>
              </thead>
              <tbody>
                {list.map((e) => {
                  const v = data.vehicles.find((x) => x.id === e.vehicleId);
                  const res = e.reservationId ? data.reservations.find((r) => r.id === e.reservationId) : undefined;
                  return (
                    <tr key={e.id}>
                      <td data-label="Date" style={{ whiteSpace: 'nowrap' }}><span>{dateShort(e.date + 'T12:00:00')}</span></td>
                      <td className="m-title"><strong>{vehicleName(e.vehicleId)}</strong><br /><span className="muted">{v?.plate}</span></td>
                      <td data-label="Type"><span>{expenseLabel[e.kind]}</span></td>
                      <td className="m-hide-empty">
                        {e.label ?? ''}
                        {e.kind === 'carburant' && (e.liters != null || e.fuelCardId) && (
                          <><br /><span className="muted">{[e.liters != null ? `${num(Number(e.liters))} L` : null, e.fuelCardId ? (() => { const c = data.fuel_cards.find((x) => x.id === e.fuelCardId); return c ? cardName(c) : 'Carte carburant'; })() : null].filter(Boolean).join(' · ')}</span></>
                        )}
                        {res && <><br /><span className="muted">Contrat {res.number}</span></>}
                        {e.receiptPath && <><br /><span className="badge badge-muted">Justificatif</span></>}
                      </td>
                      <td className="right num" {...(e.mileage != null ? { 'data-label': 'Km' } : {})}>{e.mileage != null ? <span>{num(e.mileage)}</span> : ''}</td>
                      <td className="right num" data-label="Montant" style={{ whiteSpace: 'nowrap', fontWeight: 600 }}><span>{money(e.amount)}</span></td>
                      <td className="right m-act">{canWrite && <button className="btn btn-sm btn-ghost" onClick={() => setEditing(e)}>Modifier</button>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {sum.byKind.length > 0 && (
        <section className="card" aria-labelledby="partype">
          <h2 id="partype">Par type</h2>
          <div className="stack" style={{ gap: 8 }}>
            {sum.byKind.map((k) => (
              <div key={k.kind} className="row" style={{ flexWrap: 'nowrap', gap: 12 }}>
                <span style={{ flex: '0 1 150px', minWidth: 0 }}>{k.label}</span>
                <div style={{ flex: 1, height: 10, background: 'var(--sable)', borderRadius: 5 }} aria-hidden="true">
                  <div style={{ height: 10, borderRadius: 5, background: 'var(--atlantique)', width: `${(k.amount / sum.total) * 100}%` }} />
                </div>
                <span className="num" style={{ minWidth: 90, textAlign: 'right', flex: 'none', whiteSpace: 'nowrap' }}>{money(k.amount)}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {editing && <ExpenseDialog expense={editing === 'new' ? null : editing} canDelete={canDelete} defaultVehicle={vehicleId} onClose={() => setEditing(null)} />}
    </>
  );
}

export function ExpenseDialog({ expense, canDelete, defaultVehicle, defaultKind = 'carburant', onClose }: { expense: Expense | null; canDelete: boolean; defaultVehicle: string; defaultKind?: ExpenseKind; onClose: () => void }) {
  const { data, store, refresh, toast, now } = useData();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const startCard = !expense && defaultKind === 'carburant' && defaultVehicle ? defaultCard(data.fuel_cards, defaultVehicle) : null;
  const [f, setF] = useState({
    vehicleId: expense?.vehicleId ?? defaultVehicle ?? '',
    date: expense?.date ?? today,
    kind: expense?.kind ?? defaultKind,
    amount: expense ? String(expense.amount) : '',
    label: expense?.label ?? '',
    mileage: expense?.mileage != null ? String(expense.mileage) : '',
    reservationId: expense?.reservationId ?? '',
    liters: expense?.liters != null ? String(expense.liters).replace('.', ',') : '',
    fullTank: expense?.fullTank ?? true,
    payment: (expense ? expense.payment ?? '' : startCard ? 'carte_carburant' : '') as ExpensePayment | '',
    fuelCardId: expense ? expense.fuelCardId ?? '' : startCard?.id ?? '',
  });
  const isFuel = f.kind === 'carburant';
  // Pneus : un changement de pneus remet à zéro le plan d'entretien « Pneus » du véhicule.
  const tyrePlan = f.kind === 'pneus' ? data.maintenance_plans.find((p) => p.active && p.vehicleId === f.vehicleId && /pneu/i.test(p.label)) : undefined;
  const [resetTyres, setResetTyres] = useState(!expense);
  const cards = data.fuel_cards.filter((c) => c.active || c.id === f.fuelCardId);
  // Plein : la carte du véhicule est proposée d'office.
  function pickVehicle(vehicleId: string) {
    const next = { ...f, vehicleId, reservationId: '' };
    if (isFuel && !expense) {
      const c = defaultCard(data.fuel_cards, vehicleId);
      if (c) Object.assign(next, { payment: 'carte_carburant', fuelCardId: c.id });
    }
    setF(next);
  }
  const litersNum = f.liters.trim() ? Number(f.liters.replace(/\s/g, '').replace(',', '.')) : null;
  const amountNum = Number(f.amount.replace(/\s/g, ''));
  const perLiter = litersNum && amountNum ? Math.round(amountNum / litersNum) : null;
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Contrats du véhicule autour de la date : pour rattacher une amende ou un plein au bon client.
  const contracts = data.reservations
    .filter((r) => r.vehicleId === f.vehicleId && r.status !== 'annulee')
    .filter((r) => Math.abs(Date.parse(r.start) - Date.parse(f.date)) < 120 * 86400000)
    .sort((a, b) => b.start.localeCompare(a.start));

  // Justificatif : envoyé au moment d'enregistrer, pour ne rien laisser traîner si on annule.
  const [receipt, setReceipt] = useState<string | null>(expense?.receiptPath ?? null);
  const [pending, setPending] = useState<{ blob: Blob; url: string; pdf: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const receiptUrl = useSignedUrls(receipt && !pending ? [receipt] : [], 'receipt')[receipt ?? ''];
  async function pickReceipt(file: File | undefined) {
    if (!file) return;
    setError(null);
    try {
      const pdf = file.type === 'application/pdf';
      if (!pdf && !file.type.startsWith('image/')) return setError('Joignez une photo ou un PDF.');
      const blob = pdf ? file : await shrinkPhoto(file, store.mode === 'demo' ? 900 : 1600, 0.8);
      if (blob.size > MAX_RECEIPT) return setError('Fichier trop lourd : 5 Mo au plus.');
      if (pending) URL.revokeObjectURL(pending.url);
      setPending({ blob, url: URL.createObjectURL(blob), pdf });
    } catch (ex) {
      setError((ex as Error).message);
    }
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (busy) return;
    const row = {
      vehicleId: f.vehicleId,
      date: f.date,
      kind: f.kind,
      amount: Number(f.amount.replace(/\s/g, '')),
      label: f.label.trim() || null,
      mileage: f.mileage.trim() ? Number(f.mileage.replace(/\s/g, '')) : null,
      reservationId: f.reservationId || null,
      liters: isFuel ? litersNum : null,
      fullTank: isFuel ? f.fullTank : true,
      payment: f.payment || null,
      fuelCardId: f.payment === 'carte_carburant' && f.fuelCardId ? f.fuelCardId : null,
      receiptPath: receipt,
    };
    const err = validateExpense(row, today);
    if (err) return setError(err);
    setBusy(true);
    try {
      if (pending) {
        if (navigator.onLine === false) throw new Error('Connexion requise pour joindre un justificatif.');
        row.receiptPath = await store.uploadReceipt(pending.blob);
      }
      if (expense) await store.update('expenses', expense.id, row);
      else await store.insert('expenses', row);
      // Le compteur saisi fait avancer celui du véhicule : les rappels d'entretien restent justes.
      const veh = data.vehicles.find((v) => v.id === row.vehicleId);
      if (veh && row.mileage != null && row.mileage > veh.mileage) await store.update('vehicles', veh.id, { mileage: row.mileage });
      if (tyrePlan && resetTyres) {
        const km = row.mileage ?? data.vehicles.find((v) => v.id === row.vehicleId)?.mileage ?? null;
        await store.update('maintenance_plans', tyrePlan.id, { lastKm: km, lastDate: row.date });
      }
      // Justificatif remplacé ou retiré : l'ancien fichier est supprimé.
      if (expense?.receiptPath && expense.receiptPath !== row.receiptPath) await store.deleteReceipt(expense.receiptPath).catch(() => undefined);
      await refresh();
      toast(expense ? 'Dépense modifiée' : 'Dépense ajoutée');
      onClose();
    } catch (ex) {
      setError((ex as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!expense) return;
    try {
      await store.remove('expenses', expense.id);
      if (expense.receiptPath) await store.deleteReceipt(expense.receiptPath).catch(() => undefined);
      await refresh();
      toast('Dépense supprimée');
      onClose();
    } catch (ex) {
      setError((ex as Error).message);
    }
  }

  return (
    <Modal title={expense ? 'Modifier la dépense' : 'Nouvelle dépense'} onClose={onClose}>
      <form className="stack" onSubmit={save}>
        <div className="grid-2">
          <label className="field">
            Véhicule
            <select required value={f.vehicleId} onChange={(e) => pickVehicle(e.target.value)}>
              <option value="">Choisir…</option>
              {data.vehicles.map((v) => <option key={v.id} value={v.id}>{v.brand} {v.model} · {v.plate}</option>)}
            </select>
          </label>
          <label className="field">
            Type
            <select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as ExpenseKind, ...(e.target.value !== 'carburant' && f.payment === 'carte_carburant' ? { payment: '' as const, fuelCardId: '' } : {}) })}>
              {EXPENSE_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
          <label className="field">Date<input type="date" required max={today} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></label>
          <label className="field">Montant ({cur()})<input required inputMode="numeric" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
          {isFuel && (
            <label className="field">
              {(() => { const g = gradeOf(data.vehicles.find((v) => v.id === f.vehicleId)?.fuel); return g ? `Litres de ${gradeLabel[g].toLowerCase()}` : 'Litres'; })()}
              <input inputMode="decimal" value={f.liters} onChange={(e) => setF({ ...f, liters: e.target.value })} placeholder="ex. 45,5" />
              {perLiter != null && Number.isFinite(perLiter) && <span className="small muted">{money(perLiter)} le litre</span>}
            </label>
          )}
          <label className="field">
            Paiement
            <select value={f.payment} onChange={(e) => setF({ ...f, payment: e.target.value as ExpensePayment | '', fuelCardId: e.target.value === 'carte_carburant' ? f.fuelCardId || defaultCard(data.fuel_cards, f.vehicleId)?.id || '' : '' })}>
              <option value="">Non précisé</option>
              {PAYMENTS.filter(([k]) => isFuel || k !== 'carte_carburant').map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
          {isFuel && f.payment === 'carte_carburant' && (
            <label className="field">
              Carte utilisée
              <select value={f.fuelCardId} onChange={(e) => setF({ ...f, fuelCardId: e.target.value })}>
                <option value="">{cards.length ? 'Choisir…' : 'Aucune carte enregistrée'}</option>
                {cards.map((c) => <option key={c.id} value={c.id}>{cardName(c)}</option>)}
              </select>
            </label>
          )}
          <label className="field">{isFuel ? 'Kilométrage au compteur' : 'Kilométrage (facultatif)'}<input inputMode="numeric" value={f.mileage} onChange={(e) => setF({ ...f, mileage: e.target.value })} /></label>
          <label className="field">
            Contrat concerné (facultatif)
            <select value={f.reservationId} onChange={(e) => setF({ ...f, reservationId: e.target.value })} disabled={!f.vehicleId}>
              <option value="">Aucun</option>
              {contracts.map((r) => {
                const c = data.clients.find((x) => x.id === r.clientId);
                return <option key={r.id} value={r.id}>{r.number} · {c?.name} · {dateShort(r.start)}</option>;
              })}
            </select>
          </label>
        </div>
        {isFuel && (
          <label className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
            <input type="checkbox" checked={f.fullTank} onChange={(e) => setF({ ...f, fullTank: e.target.checked })} style={{ width: 'auto' }} />
            <span>Plein complet (réservoir rempli)</span>
          </label>
        )}
        {tyrePlan && (
          <label className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
            <input type="checkbox" checked={resetTyres} onChange={(e) => setResetTyres(e.target.checked)} style={{ width: 'auto' }} />
            <span>Pneus remplacés : remettre à zéro le suivi « {tyrePlan.label} » (prochain changement calculé à partir de ce kilométrage)</span>
          </label>
        )}
        {f.kind === 'pneus' && !tyrePlan && f.vehicleId && (
          <p className="hint" style={{ margin: 0 }}>
            Astuce : ajoutez un plan « Pneus » à ce véhicule dans Entretiens pour être prévenu du prochain changement.
          </p>
        )}
        {isFuel && (
          <p className="hint" style={{ margin: 0 }}>
            Avec les litres et le kilométrage à chaque plein, Yoon Fleet calcule la consommation de chaque véhicule et signale les écarts.
          </p>
        )}
        <label className="field">Libellé (facultatif)<input maxLength={200} value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} placeholder={isFuel ? 'Station, n° de ticket…' : 'Station, garage, n° de facture…'} /></label>
        {f.kind === 'amende' && (
          <p className="hint" style={{ margin: 0 }}>
            Amende à la charge du client : rattachez le contrat, puis facturez-la en frais sur la réservation pour qu’elle soit compensée dans la marge.
          </p>
        )}
        <div className="field">
          Justificatif (ticket, facture)
          {pending || receipt ? (
            <div className="row" style={{ gap: 10, alignItems: 'center' }}>
              {pending ? (
                pending.pdf ? <span className="badge">PDF prêt à envoyer</span> : <img src={pending.url} alt="Justificatif" style={{ width: 64, height: 64, objectFit: 'cover', borderRadius: 8 }} />
              ) : receiptUrl ? (
                <a href={receiptUrl} target="_blank" rel="noreferrer">Voir le justificatif</a>
              ) : (
                <span className="muted small">Justificatif joint</span>
              )}
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => { if (pending) URL.revokeObjectURL(pending.url); setPending(null); setReceipt(null); }}>Retirer</button>
            </div>
          ) : (
            <label className="btn btn-sm" style={{ alignSelf: 'flex-start' }}>
              Photographier ou joindre
              <input type="file" accept="image/*,application/pdf" className="sr-only" aria-label="Justificatif" onChange={(e) => { void pickReceipt(e.target.files?.[0]); e.target.value = ''; }} />
            </label>
          )}
        </div>
        <ErrorBox error={error} />
        <div className="modal-foot">
          {expense && canDelete && (
            confirmDelete ? (
              <button type="button" className="btn btn-danger" onClick={remove}>Confirmer la suppression</button>
            ) : (
              <button type="button" className="btn btn-ghost" onClick={() => setConfirmDelete(true)}>Supprimer</button>
            )
          )}
          <span style={{ flex: 1 }} />
          <button type="button" className="btn btn-ghost" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer'}</button>
        </div>
      </form>
    </Modal>
  );
}
