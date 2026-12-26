import { useMetier } from '../state/useMetier';
import { useState, type FormEvent, type ReactNode } from 'react';
import { shrinkPhoto } from '../components/photos';
import { MAX_PHOTOS } from '../domain/photos';
import { PLAN_TEMPLATES } from '../domain/maintenancePlan';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ImportDialog } from '../components/ImportDialog';
import { Empty, ErrorBox, Modal, VehicleBadge } from '../components/ui';
import { num, pluriel } from '../domain/format';
import { expiryAlerts, vehicleStatusAt } from '../domain/rules';
import type { Fuel, Vehicle } from '../domain/types';
import { useData } from '../state/DataContext';
import { inVtc } from '../domain/vtc';

export function Vehicles() {
  const { data, now, can, session } = useData();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState('');
  const [importing, setImporting] = useState(() => new URLSearchParams(window.location.search).get('importer') === '1');
  const editing = params.get('v');
  const alerts = expiryAlerts(data.vehicles, now, 30);
  const list = data.vehicles
    .filter((v) => `${v.plate} ${v.brand} ${v.model} ${v.category}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => a.category.localeCompare(b.category) || a.plate.localeCompare(b.plate));
  const editable = can('direction', 'agent', 'mecanicien');
  const go = useNavigate();

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Véhicules</h1>
          <p className="muted small">
            {pluriel(data.vehicles.length, 'véhicule')} · quota de la formule : {session?.org.vehicleQuota}
          </p>
        </div>
        {editable && (
          <div className="row">
            <button className="btn" onClick={() => setImporting(true)}>
              Importer depuis Excel
            </button>
            <button className="btn btn-primary" onClick={() => setParams({ v: 'nouveau' })}>
              Ajouter un véhicule
            </button>
          </div>
        )}
      </header>
      <label className="field">
        <input type="search" aria-label="Rechercher un véhicule" placeholder="Rechercher une plaque, un modèle, une catégorie…" value={q} onChange={(e) => setQ(e.target.value)} />
      </label>
      <section className="card">
        {list.length === 0 ? (
          <Empty>Aucun véhicule. Ajoutez le premier, ou importez toute votre flotte depuis Excel.</Empty>
        ) : (
          <>
                    <div className="m-only m-cards">
            {list.map((v) => {
              const a = alerts.filter((x) => x.vehicleId === v.id);
              const vtcC = inVtc(v.id, data.vtc_contracts, now.toISOString().slice(0, 10), data.vtc_adjustments);
              return (
                <Link key={v.id} to={`/vehicules/${v.id}`} className="m-card m-link">
                  {vtcC ? <span className="badge">En VTC</span> : <VehicleBadge status={vehicleStatusAt(v, now, data.reservations, data.maintenances, data.blocks)} />}
                  <strong>{v.brand} {v.model} · {v.plate}</strong>
                  {a.map((x) => (
                    <span key={x.document} className="small" style={{ color: x.daysLeft < 0 ? 'var(--danger)' : 'var(--ocre-text)', fontWeight: 600 }}>
                      {x.document} {x.daysLeft < 0 ? 'expirée' : `J-${x.daysLeft}`}
                    </span>
                  ))}
                  <span className="small muted">{num(v.mileage)} km</span>
                </Link>
              );
            })}
          </div>
          <div className="table-wrap d-only" tabIndex={0} aria-label="Liste des véhicules">
            <table className="data">
              <thead>
                <tr>
                  <th>Véhicule</th>
                  <th>Catégorie</th>
                  <th className="right">Kilométrage</th>
                  <th>Documents</th>
                  <th>Statut</th>
                </tr>
              </thead>
              <tbody>
                {list.map((v) => {
                  const a = alerts.filter((x) => x.vehicleId === v.id);
                  return (
                    <tr key={v.id} className="clickable" onClick={() => go(`/vehicules/${v.id}`)}>
                      <td>
                        <div className="row" style={{ gap: 12, flexWrap: 'nowrap' }}>
                          {v.photos?.length ? <img className="thumb" src={v.photos[0]} alt="" /> : <span className="thumb thumb-empty" aria-hidden="true" />}
                          <span>
                            <Link to={`/vehicules/${v.id}`} onClick={(e) => e.stopPropagation()}><strong>{v.brand} {v.model}</strong></Link>
                            <br />
                            <span className="muted">{v.plate}{v.year ? ` · ${v.year}` : ''}{v.photos?.length ? ` · ${v.photos.length} photo${v.photos.length > 1 ? 's' : ''}` : ''}</span>
                          </span>
                        </div>
                      </td>
                      <td>{v.category}{v.seats ? <><br /><span className="muted small">{v.seats} places{v.driverRequired ? ' · avec chauffeur' : ''}</span></> : null}</td>
                      <td className="right num">{num(v.mileage)} km</td>
                      <td>
                        {a.length === 0 ? (
                          <span className="muted">À jour</span>
                        ) : (
                          a.map((x) => (
                            <div key={x.document} style={{ color: x.daysLeft < 0 ? 'var(--danger)' : 'var(--ocre-text)', fontWeight: 600 }}>
                              {x.document} {x.daysLeft < 0 ? 'expirée' : `J-${x.daysLeft}`}
                            </div>
                          ))
                        )}
                      </td>
                      <td>{inVtc(v.id, data.vtc_contracts, now.toISOString().slice(0, 10), data.vtc_adjustments) ? <Link className="badge" to={`/vtc/${inVtc(v.id, data.vtc_contracts, now.toISOString().slice(0, 10), data.vtc_adjustments)!.id}`} onClick={(e) => e.stopPropagation()}>En VTC</Link> : <VehicleBadge status={vehicleStatusAt(v, now, data.reservations, data.maintenances, data.blocks)} />}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )}
      </section>
      {editing && <VehicleForm key={editing} id={editing} onClose={() => setParams({})} />}
      {importing && <ImportDialog kind="vehicles" onClose={() => setImporting(false)} />}
    </>
  );
}

/** Création : sections supplémentaires repliées sous « Ajouter plus de détails ». Modification : tout est visible. */
function MoreDetails({ open, children }: { open: boolean; children: ReactNode }) {
  if (open) return <>{children}</>;
  return (
    <details className="more-details">
      <summary>Ajouter plus de détails</summary>
      <div className="stack" style={{ marginTop: 'var(--space-3)' }}>{children}</div>
    </details>
  );
}

export function VehicleForm({ id, onClose }: { id: string; onClose: () => void }) {
  const { data, store, refresh, toast, session } = useData();
  const existing = data.vehicles.find((v) => v.id === id);
  const categories = data.rates.map((r) => r.category);
  const prefill = new URLSearchParams(id === 'nouveau' ? window.location.search : '');
  const nav = useNavigate();
  const blank = (): Omit<Vehicle, 'id'> => ({
    // Premier véhicule saisi sur l'écran « Votre espace est prêt » : plaque, marque et modèle préremplis.
    plate: prefill.get('plaque') ?? '', brand: prefill.get('marque') ?? '', model: prefill.get('modele') ?? '', year: new Date().getFullYear(), category: categories[0] ?? '', fuel: 'diesel',
    mileage: 0, outOfService: false, insuranceExpiry: null, inspectionExpiry: null, vignetteExpiry: null,
  });
  const [f, setF] = useState<Omit<Vehicle, 'id'>>(existing ?? blank);
  // Kilométrage vide au départ (pas 0) : il faut lire le compteur.
  const [km, setKm] = useState(existing ? String(existing.mileage) : '');
  // Après l'ajout : proposer de compléter les échéances ou d'ajouter un autre véhicule.
  const [addedId, setAddedId] = useState<string | null>(null);
  const { principal } = useMetier();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Photos : celles déjà enregistrées (adresse) et les nouvelles, réduites mais pas encore envoyées.
  type Pic = { url: string; blob?: Blob };
  const [pics, setPics] = useState<Pic[]>(() => (existing?.photos ?? []).map((url) => ({ url })));
  const [preparing, setPreparing] = useState(false);
  const [basePlans, setBasePlans] = useState(true);
  const set = <K extends keyof typeof f>(k: K, val: (typeof f)[K]) => setF({ ...f, [k]: val });

  async function addPhotos(files: FileList | null) {
    if (!files?.length) return;
    setError(null);
    const room = MAX_PHOTOS - pics.length;
    if (room <= 0) return setError(`${MAX_PHOTOS} photos au plus par véhicule.`);
    setPreparing(true);
    try {
      const added: Pic[] = [];
      for (const file of [...files].slice(0, room)) {
        const blob = await shrinkPhoto(file, store.mode === 'demo' ? 720 : 1600, store.mode === 'demo' ? 0.7 : 0.82);
        added.push({ url: URL.createObjectURL(blob), blob });
      }
      setPics((p) => [...p, ...added]);
      if (files.length > room) setError(`Seules ${room} photo(s) ont été ajoutées : ${MAX_PHOTOS} au plus par véhicule.`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setPreparing(false);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const plate = f.plate.trim().toUpperCase();
    if (data.vehicles.some((v) => v.plate === plate && v.id !== id)) return setError('Cette immatriculation existe déjà.');
    if (!existing && km.trim() === '') return setError('Indiquez le kilométrage du compteur.');
    setBusy(true);
    let createdId = '';
    try {
      const photos: string[] = [];
      for (const p of pics) photos.push(p.blob ? await store.uploadVehiclePhoto(p.blob) : p.url);
      const row = { ...f, plate, photos };
      if (existing) await store.update('vehicles', id, row);
      else {
        const created = await store.insert('vehicles', row);
        createdId = created.id;
        // Rappels de base : vidange (sauf électrique) et pneus, comptés à partir du kilométrage d'entrée.
        if (basePlans) {
          const today = new Date().toISOString().slice(0, 10);
          const wanted = PLAN_TEMPLATES.filter((t) => t.label === 'Pneus' || (t.label.startsWith('Vidange') && f.fuel !== 'electrique'));
          for (const t of wanted) {
            await store.insert('maintenance_plans', { vehicleId: created.id, label: t.label, everyKm: t.everyKm, everyMonths: t.everyMonths, lastKm: f.mileage, lastDate: today, active: true, createdAt: new Date().toISOString() });
          }
        }
      }
      // Photos retirées : supprimées du stockage une fois la fiche enregistrée.
      for (const old of existing?.photos ?? []) if (!photos.includes(old)) await store.deleteVehiclePhoto(old).catch(() => undefined);
      pics.forEach((p) => p.blob && URL.revokeObjectURL(p.url));
      await refresh();
      toast(existing ? 'Véhicule mis à jour' : 'Véhicule ajouté');
      if (existing) onClose();
      else setAddedId(createdId);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (addedId) {
    return (
      <Modal title="Véhicule ajouté" onClose={onClose}>
        <p style={{ margin: 0 }}>Véhicule ajouté. Ajoutez l’assurance et la visite technique pour être alerté à temps.</p>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={() => { setAddedId(null); setF(blank()); setKm(''); setPics([]); }}>Ajouter un autre</button>
          {principal === 'vtc' ? (
            <>
              <button type="button" className="btn" onClick={() => nav(`/vehicules?v=${addedId}`, { replace: true })}>Compléter</button>
              <button type="button" className="btn btn-primary" onClick={() => nav(data.drivers.length ? '/vtc/contrats?nouveau=1' : '/chauffeurs?nouveau=1', { replace: true })}>{data.drivers.length ? 'Confier à un chauffeur' : 'Ajouter son chauffeur'}</button>
            </>
          ) : (
            <button type="button" className="btn btn-primary" onClick={() => nav(`/vehicules?v=${addedId}`, { replace: true })}>Compléter</button>
          )}
        </div>
      </Modal>
    );
  }

  return (
    <Modal title={existing ? `${existing.brand} ${existing.model}` : 'Nouveau véhicule'} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <div className="grid-2">
          <label className="field">Immatriculation<input required value={f.plate} onChange={(e) => set('plate', e.target.value)} /></label>
          <label className="field">
            Catégorie
            <select required value={f.category} onChange={(e) => set('category', e.target.value)}>
              {categories.map((c) => <option key={c}>{c}</option>)}
            </select>
          </label>
          <label className="field">Marque<input required value={f.brand} onChange={(e) => set('brand', e.target.value)} /></label>
          <label className="field">Modèle<input required value={f.model} onChange={(e) => set('model', e.target.value)} /></label>
          <label className="field">Kilométrage<input type="number" inputMode="numeric" min={0} required value={km} onChange={(e) => { setKm(e.target.value); set('mileage', Number(e.target.value) || 0); }} /></label>
        </div>
        {/* Création : 5 champs d'abord, le reste replié. Modification : tout reste visible. */}
        <MoreDetails open={!!existing}>
        <div className="grid-2">
          <label className="field">Année<input type="number" min={1980} max={2100} value={f.year ?? ''} onChange={(e) => set('year', e.target.value ? Number(e.target.value) : null)} /></label>
          <label className="field">
            Carburant
            <select value={f.fuel} onChange={(e) => set('fuel', e.target.value as Fuel)}>
              <option value="diesel">Diesel (gasoil)</option><option value="essence">Essence</option><option value="hybride">Hybride</option><option value="electrique">Électrique</option>
            </select>
          </label>
          <label className="field">Assurance valable jusqu’au<input type="date" value={f.insuranceExpiry ?? ''} onChange={(e) => set('insuranceExpiry', e.target.value || null)} /></label>
          <label className="field">Visite technique jusqu’au<input type="date" value={f.inspectionExpiry ?? ''} onChange={(e) => set('inspectionExpiry', e.target.value || null)} /></label>
          <label className="field">Vignette jusqu’au<input type="date" value={f.vignetteExpiry ?? ''} onChange={(e) => set('vignetteExpiry', e.target.value || null)} /></label>
          <label className="field">Numéro de châssis<input value={f.vin ?? ''} maxLength={40} onChange={(e) => set('vin', e.target.value.toUpperCase() || null)} placeholder="17 caractères (VIN)" /></label>
        </div>
        {session?.org.fleetMode !== 'interne' && (
          <fieldset className="form-group stack">
            <legend>Transport de personnes et propriétaire</legend>
            <div className="grid-2">
              <label className="field">Licence de transport n°<input maxLength={40} value={f.transportLicense ?? ''} onChange={(e) => set('transportLicense', e.target.value || null)} /></label>
              <label className="field">Licence valable jusqu’au<input type="date" value={f.transportLicenseExpiry ?? ''} onChange={(e) => set('transportLicenseExpiry', e.target.value || null)} /></label>
              <label className="field">Carte de taxi n°<input maxLength={40} value={f.taxiCard ?? ''} onChange={(e) => set('taxiCard', e.target.value || null)} /></label>
              <label className="field">Carte valable jusqu’au<input type="date" value={f.taxiCardExpiry ?? ''} onChange={(e) => set('taxiCardExpiry', e.target.value || null)} /></label>
              {data.vehicle_owners.length > 0 && (
                <label className="field">Propriétaire
                  <select value={f.ownerId ?? ''} onChange={(e) => set('ownerId', e.target.value || null)}>
                    <option value="">Votre entreprise</option>
                    {data.vehicle_owners.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                  </select>
                </label>
              )}
            </div>
            <span className="hint">Licence et carte : alertes avant échéance, et reprises dans le contrat écrit du chauffeur VTC.</span>
          </fieldset>
        )}
        <fieldset className="form-group stack">
          <legend>Capacité</legend>
          <div className="grid-2">
            <label className="field">Places assises (chauffeur compris)<input type="number" min={1} max={99} value={f.seats ?? ''} onChange={(e) => set('seats', e.target.value ? Number(e.target.value) : null)} /></label>
            <label className="field">Bagages<input type="number" min={0} max={99} value={f.luggage ?? ''} onChange={(e) => set('luggage', e.target.value ? Number(e.target.value) : null)} /></label>
            <label className="field">Réservoir (litres)<input type="number" min={5} max={1500} value={f.tankLiters ?? ''} onChange={(e) => set('tankLiters', e.target.value ? Number(e.target.value) : null)} /></label>
          </div>
          <label className="check">
            <input type="checkbox" checked={!!f.driverRequired} onChange={(e) => set('driverRequired', e.target.checked)} />
            Toujours loué avec chauffeur (bus, minibus, permis D)
          </label>
        </fieldset>
        <fieldset className="form-group stack">
          <legend>Photos ({pics.length}/{MAX_PHOTOS})</legend>
          <p className="hint" style={{ margin: 0 }}>
            Montrées aux clients sur la page de réservation en ligne. La première sert de couverture. Avant, arrière, profil et intérieur suffisent.
          </p>
          {pics.length > 0 && (
            <div className="photo-grid">
              {pics.map((p, k) => (
                <figure key={p.url} className={k === 0 ? 'cover' : undefined}>
                  <img src={p.url} alt={`Photo ${k + 1}`} />
                  <figcaption>
                    {k === 0 ? (
                      <span className="badge badge-success">Couverture</span>
                    ) : (
                      <button type="button" className="btn btn-sm" onClick={() => setPics([p, ...pics.filter((x) => x !== p)])}>Couverture</button>
                    )}
                    <button type="button" className="btn btn-sm btn-ghost" aria-label={`Retirer la photo ${k + 1}`} onClick={() => setPics(pics.filter((x) => x !== p))}>Retirer</button>
                  </figcaption>
                </figure>
              ))}
            </div>
          )}
          {pics.length < MAX_PHOTOS && (
            <label className="btn" style={{ alignSelf: 'flex-start' }}>
              {preparing ? 'Préparation…' : 'Ajouter des photos'}
              <input type="file" accept="image/*" multiple className="sr-only" onChange={(e) => { void addPhotos(e.target.files); e.target.value = ''; }} />
            </label>
          )}
        </fieldset>
        <label className="check">
          <input type="checkbox" checked={f.outOfService} onChange={(e) => set('outOfService', e.target.checked)} />
          Hors service (ne peut plus être loué, ne compte pas dans le quota)
        </label>
        </MoreDetails>
        {!existing && (
          <label className="check">
            <input type="checkbox" checked={basePlans} onChange={(e) => setBasePlans(e.target.checked)} />
            Créer les rappels d’entretien de base : {f.fuel === 'electrique' ? 'pneus' : 'vidange et pneus'}, à partir du kilométrage actuel (modifiables dans Entretiens)
          </label>
        )}
        <ErrorBox error={error} />
        <div className="modal-foot">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary" disabled={busy || preparing}>{busy ? 'Enregistrement…' : existing ? 'Enregistrer' : 'Ajouter'}</button>
        </div>
      </form>
    </Modal>
  );
}
