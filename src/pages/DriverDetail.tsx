import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Empty, ErrorBox } from '../components/ui';
import { Lightbox, shrinkPhoto } from '../components/photos';
import { dateLong, dateShort, money } from '../domain/format';
import { isActive } from '../domain/rules';
import type { Driver, DriverDocSlot } from '../domain/types';
import { vtcBalance } from '../domain/vtc';
import { DRIVER_DOCS, dossierGaps, dossierScore, SHIFT_SHORT } from '../domain/vtcPlus';
import { useData } from '../state/DataContext';
import { useSignedUrls } from '../state/useSignedUrls';
import { Absences } from './Drivers';
import { vtcStatusLabel } from './Vtc';

type Form = Omit<Driver, 'id' | 'createdAt' | 'documents'>;

/** Dossier d'un chauffeur : identité, permis, contact d'urgence, garant, pièces scannées et historique. */
export function DriverDetail() {
  const { id } = useParams();
  const { data, store, refresh, toast, can, now } = useData();
  const d = data.drivers.find((x) => x.id === id);
  const editable = can('direction', 'agent');
  const seeDocs = can('direction', 'agent');
  const [f, setF] = useState<Form | null>(() => (d ? strip(d) : null));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [viewer, setViewer] = useState<number | null>(null);
  useEffect(() => { if (d && !f) setF(strip(d)); }, [d, f]);
  const docs = d?.documents ?? {};
  const paths = useMemo(() => Object.values(docs).filter(Boolean) as string[], [docs]);
  const urls = useSignedUrls(seeDocs ? paths : [], 'client');

  if (!d || !f) {
    return (
      <div className="card">
        <p>Chauffeur introuvable.</p>
        <Link to="/chauffeurs">Retour aux chauffeurs</Link>
      </div>
    );
  }
  const gaps = dossierGaps(d);
  const score = dossierScore(d);
  const contracts = data.vtc_contracts.filter((c) => c.driverId === d.id).sort((a, b) => b.startDate.localeCompare(a.startDate));
  const missions = data.reservations.filter((r) => r.driverId === d.id && isActive(r)).sort((a, b) => b.start.localeCompare(a.start));
  const shown = DRIVER_DOCS.filter((x) => docs[x.slot]);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF({ ...f, [k]: v });
  const txt = (k: keyof Form) => ({
    value: (f[k] as string | null) ?? '',
    disabled: !editable,
    onChange: (e: { target: { value: string } }) => set(k, (e.target.value || (k === 'name' || k === 'phone' ? '' : null)) as never),
  });

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (f!.name.trim().length < 2) return setError('Indiquez le nom du chauffeur.');
    if (f!.phone.replace(/\D/g, '').length < 8) return setError('Indiquez un téléphone valide.');
    if (f!.guarantorName && !f!.guarantorPhone) return setError('Indiquez le téléphone du garant.');
    setBusy('save');
    try {
      await store.update('drivers', d!.id, { ...f!, name: f!.name.trim(), phone: f!.phone.trim() });
      await refresh();
      toast('Dossier enregistré');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function upload(slot: DriverDocSlot, file: File | undefined) {
    if (!file) return;
    setBusy(slot);
    try {
      const path = await store.uploadClientDocument(await shrinkPhoto(file, 1800, 0.85), `chauffeur-${d!.id}`);
      const old = docs[slot];
      await store.update('drivers', d!.id, { documents: { ...docs, [slot]: path } });
      if (old) await store.deleteClientDocument(old).catch(() => undefined);
      await refresh();
      toast('Document enregistré');
    } catch (err) {
      toast((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <span className="small muted"><Link to="/chauffeurs">Chauffeurs</Link> › Dossier</span>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <h1>{d.name}</h1>
            {!d.active && <span className="badge badge-muted">Inactif</span>}
            <span className={`badge ${score === 100 ? 'badge-success' : score >= 60 ? 'badge-warning' : 'badge-danger'}`}>Dossier {score} %</span>
          </div>
          <p className="small muted">{d.phone}{d.licenseExpiry ? ` · permis valable jusqu’au ${dateLong(d.licenseExpiry)}` : ''}</p>
          {gaps.length > 0 && <p className="small" style={{ margin: 0, color: 'var(--ocre-text)' }}>À compléter : {gaps.join(', ')}.</p>}
        </div>
      </header>

      <div className="dossier-split">
        <form className="card stack" onSubmit={save} aria-labelledby="idt">
          <h2 id="idt">Identité</h2>
          <div className="grid-2">
            <label className="field">Nom<input required maxLength={120} {...txt('name')} /></label>
            <label className="field">Téléphone<input required type="tel" maxLength={30} {...txt('phone')} /></label>
            <label className="field">N° de pièce d’identité<input maxLength={40} placeholder="CNI ou passeport" {...txt('idNumber')} /></label>
            <label className="field">Pièce valable jusqu’au<input type="date" disabled={!editable} value={f.idExpiry ?? ''} onChange={(e) => set('idExpiry', e.target.value || null)} /></label>
            <label className="field" style={{ gridColumn: '1 / -1' }}>Adresse<input maxLength={200} {...txt('address')} /></label>
            <label className="field">N° de permis<input maxLength={40} {...txt('licenseNumber')} /></label>
            <label className="field">Catégories<input maxLength={20} placeholder="B, D" {...txt('licenseCategory')} /></label>
            <label className="field">Permis valable jusqu’au<input type="date" disabled={!editable} value={f.licenseExpiry ?? ''} onChange={(e) => set('licenseExpiry', e.target.value || null)} /></label>
          </div>

          <h3>Contact d’urgence</h3>
          <div className="grid-2">
            <label className="field">Nom<input maxLength={80} {...txt('emergencyName')} /></label>
            <label className="field">Téléphone<input type="tel" maxLength={30} {...txt('emergencyPhone')} /></label>
          </div>

          <h3>Garant</h3>
          <div className="grid-2">
            <label className="field">Nom du garant<input maxLength={80} {...txt('guarantorName')} /></label>
            <label className="field">Téléphone<input type="tel" maxLength={30} {...txt('guarantorPhone')} /></label>
            <label className="field">N° de pièce du garant<input maxLength={40} {...txt('guarantorId')} /></label>
            <label className="field">Lien avec le chauffeur<input maxLength={60} placeholder="Frère, oncle, employeur…" {...txt('guarantorRelation')} /></label>
          </div>
          <span className="hint">Le garant s’engage à payer ce que le chauffeur resterait devoir. Son engagement figure dans le contrat écrit, qu’il signe aussi.</span>

          <label className="field">Notes<textarea rows={2} maxLength={500} {...txt('notes')} /></label>
          <label className="check"><input type="checkbox" disabled={!editable} checked={f.active} onChange={(e) => set('active', e.target.checked)} /> Actif</label>
          <ErrorBox error={error} />
          {editable && <div><button className="btn btn-primary" disabled={busy === 'save'}>Enregistrer le dossier</button></div>}
        </form>

        <div className="stack">
          <section className="card" aria-labelledby="pcs">
            <h2 id="pcs">Pièces</h2>
            {!seeDocs ? (
              <span className="small muted">Les scans sont réservés à l’accueil et à la direction.</span>
            ) : (
              <div className="doc-grid">
                {DRIVER_DOCS.map((x) => {
                  const p = docs[x.slot];
                  const k = shown.findIndex((y) => y.slot === x.slot);
                  return (
                    <div key={x.slot} className="doc-slot">
                      {p && urls[p] ? (
                        <button type="button" className="doc-thumb" style={{ padding: 0, border: 0 }} onClick={() => setViewer(k)}><img src={urls[p]} alt={x.label} /></button>
                      ) : (
                        <span className="doc-empty muted small">{busy === x.slot ? 'Envoi…' : 'Aucun scan'}</span>
                      )}
                      <strong className="small">{x.label}</strong>
                      {editable && (
                        <label className="btn btn-sm" style={{ alignSelf: 'flex-start' }}>
                          {p ? 'Remplacer' : 'Photographier ou choisir'}
                          <input type="file" accept="image/*" className="sr-only" disabled={!!busy} onChange={(e) => { void upload(x.slot, e.target.files?.[0]); e.target.value = ''; }} />
                        </label>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="card" aria-labelledby="hist">
            <h2 id="hist">Historique</h2>
            {contracts.length === 0 && missions.length === 0 ? (
              <Empty>Aucun contrat VTC ni mission pour l’instant.</Empty>
            ) : (
              <ul className="dossier-list">
                {contracts.map((c) => {
                  const v = data.vehicles.find((x) => x.id === c.vehicleId);
                  const b = vtcBalance(c, data.vtc_payments, data.expenses, now, data.vtc_adjustments);
                  return (
                    <li key={c.id}>
                      <Link to={`/vtc/${c.id}`}><strong>{c.number}</strong></Link> · {v ? `${v.model} ${v.plate}` : ''}{c.shift ? ` · ${SHIFT_SHORT[c.shift].toLowerCase()}` : ''}
                      {' '}<span className={`badge ${vtcStatusLabel[c.status][1]}`}>{vtcStatusLabel[c.status][0]}</span>
                      <br /><span className="small muted">
                        Depuis le {dateShort(c.startDate)}{c.endDate ? ` jusqu’au ${dateShort(c.endDate)}` : ''} · versé {money(b.paid)} · {b.balance > 0 ? `${money(b.balance)} dû` : 'à jour'} · régularité {Math.round(b.regularity * 100)} %
                      </span>
                    </li>
                  );
                })}
                {missions.slice(0, 10).map((r) => (
                  <li key={r.id}>
                    <Link to={`/reservations/${r.id}`}>{r.number}</Link> · mission avec chauffeur
                    <br /><span className="small muted">{dateShort(r.start)} → {dateShort(r.end)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card"><Absences driverId={d.id} /></section>
        </div>
      </div>
      {viewer !== null && shown.length > 0 && (
        <Lightbox photos={shown.map((x) => urls[docs[x.slot]!]).filter(Boolean)} start={viewer} title={d.name} onClose={() => setViewer(null)} />
      )}
    </>
  );
}

function strip(d: Driver): Form {
  const { id: _i, createdAt: _c, documents: _d, ...rest } = d;
  return {
    idNumber: null, idExpiry: null, address: null, emergencyName: null, emergencyPhone: null,
    guarantorName: null, guarantorPhone: null, guarantorId: null, guarantorRelation: null, ...rest,
  };
}
