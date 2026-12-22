import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ErrorBox, Modal } from '../components/ui';
import { SignaturePad } from '../components/SignaturePad';
import { contractSettings } from '../domain/contract';
import { dateLong, dateTime, money } from '../domain/format';
import type { VtcContract } from '../domain/types';
import { DAYS_FR, VTC_CHARGES } from '../domain/vtc';
import { SHIFT_LABEL, vtcContractArticles } from '../domain/vtcPlus';
import { useData } from '../state/DataContext';
import { useSignedUrls } from '../state/useSignedUrls';

const blank = '……………………';

/** Contrat écrit entre le propriétaire et le chauffeur VTC, imprimable et signé à l'écran. */
export function VtcContractPaper() {
  const { id } = useParams();
  const { data, session, can } = useData();
  const [signing, setSigning] = useState(false);
  const c = data.vtc_contracts.find((x) => x.id === id);
  const sigPaths = useMemo(() => (c ? [c.driverSignature, c.guarantorSignature, c.ownerSignature].filter(Boolean) as string[] : []), [c]);
  const urls = useSignedUrls(sigPaths, 'client');
  if (!c) {
    return (
      <div className="card">
        <p>Contrat introuvable.</p>
        <Link to="/vtc">Retour aux contrats VTC</Link>
      </div>
    );
  }
  const org = session!.org;
  const s = contractSettings(org.name, org.contract);
  const v = data.vehicles.find((x) => x.id === c.vehicleId);
  const d = data.drivers.find((x) => x.id === c.driverId);
  const owner = v?.ownerId ? data.vehicle_owners.find((o) => o.id === v.ownerId) ?? null : null;
  const articles = vtcContractArticles(c, {
    vehicle: v, driver: d, owner, manager: s.legalName, money, dayNames: DAYS_FR,
    charges: VTC_CHARGES.map(([k, label]) => [k, label]),
  });
  const sig = (p: string | null | undefined, alt: string) => (p && urls[p] ? <img className="ct-sig-img" src={urls[p]} alt={alt} /> : null);

  return (
    <>
      <header className="page-head no-print">
        <div>
          <span className="small muted"><Link to="/vtc">Chauffeurs VTC</Link> › <Link to={`/vtc/${c.id}`}>{c.number}</Link> › Contrat écrit</span>
          <h1>Contrat {c.number}</h1>
          {c.signedAt && <p className="small muted" style={{ margin: 0 }}>Signé le {dateTime(c.signedAt)}</p>}
        </div>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <Link className="btn" to={`/vtc/${c.id}`}>Retour au contrat</Link>
          {can('direction', 'agent') && <button className="btn" onClick={() => setSigning(true)}>{c.signedAt ? 'Signer à nouveau' : 'Faire signer à l’écran'}</button>}
          <button className="btn btn-dark" onClick={() => window.print()}>Imprimer ou enregistrer en PDF</button>
        </div>
      </header>
      <p className="hint no-print" style={{ marginTop: 0 }}>
        Modèle établi à partir des conditions du contrat VTC. Faites-le relire par un juriste avant la première utilisation. Pour signer sur papier, imprimez-le en deux exemplaires.
      </p>

      <article className="paper">
        <header className="ct-head">
          <div className="ct-brand">
            {s.logo && <img src={s.logo} alt="" className="ct-logo" />}
            <div>
              <div className="ct-org">{s.legalName}</div>
              <div className="ct-small">
                {[s.address, s.city].filter(Boolean).join(', ')}
                {(s.phone || s.email) && <br />}
                {[s.phone, s.email].filter(Boolean).join(' · ')}
                {s.registration && <br />}
                {s.registration}
              </div>
            </div>
          </div>
          <div className="ct-title">
            <div>Contrat de mise à disposition d’un véhicule{c.formula === 'location_vente' ? ' en location-vente' : ''}</div>
            <strong>N° {c.number}</strong>
            <div className="ct-small">Établi le {dateLong(c.createdAt || c.startDate)}</div>
          </div>
        </header>

        <div className="ct-grid">
          <section>
            <h3>Le propriétaire</h3>
            <dl className="ct-dl">
              <dt>Société</dt><dd>{s.legalName}</dd>
              {owner && <><dt>Pour le compte de</dt><dd>{owner.name}{owner.phone ? ` · ${owner.phone}` : ''}</dd></>}
              <dt>Adresse</dt><dd>{[s.address, s.city].filter(Boolean).join(', ') || blank}</dd>
              <dt>Contact</dt><dd>{[s.phone, s.email].filter(Boolean).join(' · ') || blank}</dd>
            </dl>
          </section>
          <section>
            <h3>Le chauffeur</h3>
            <dl className="ct-dl">
              <dt>Nom</dt><dd>{d?.name ?? blank}</dd>
              <dt>Téléphone</dt><dd>{d?.phone || blank}</dd>
              <dt>Pièce</dt><dd>{d?.idNumber || blank}</dd>
              <dt>Adresse</dt><dd>{d?.address || blank}</dd>
              <dt>Permis</dt><dd>{[d?.licenseNumber, d?.licenseCategory && `cat. ${d.licenseCategory}`].filter(Boolean).join(' · ') || blank}</dd>
              <dt>Urgence</dt><dd>{[d?.emergencyName, d?.emergencyPhone].filter(Boolean).join(' · ') || blank}</dd>
            </dl>
          </section>
          <section>
            <h3>Le véhicule</h3>
            <dl className="ct-dl">
              <dt>Modèle</dt><dd>{v ? `${v.brand} ${v.model}${v.year ? ` (${v.year})` : ''}` : blank}</dd>
              <dt>Immatriculation</dt><dd>{v?.plate ?? blank}</dd>
              <dt>Châssis</dt><dd>{v?.vin || blank}</dd>
              <dt>Kilométrage remis</dt><dd>{blank}</dd>
              {v?.transportLicense && <><dt>Licence de transport</dt><dd>{v.transportLicense}{v.transportLicenseExpiry ? `, valable jusqu’au ${dateLong(v.transportLicenseExpiry)}` : ''}</dd></>}
            </dl>
          </section>
          <section>
            <h3>Conditions</h3>
            <dl className="ct-dl">
              <dt>Versement</dt><dd>{money(c.dailyAmount)} par jour travaillé</dd>
              <dt>Repos</dt><dd>{c.restDays.map((k) => DAYS_FR[k]).join(', ') || 'aucun'}</dd>
              <dt>Caution</dt><dd>{money(c.caution)}</dd>
              <dt>Début</dt><dd>{dateLong(c.startDate)}{c.endDate ? ` · fin ${dateLong(c.endDate)}` : ''}</dd>
              {c.shift && <><dt>Équipe</dt><dd>{SHIFT_LABEL[c.shift]}</dd></>}
              {c.formula === 'location_vente' && c.totalPrice && <><dt>Prix du véhicule</dt><dd>{money(c.totalPrice)}</dd></>}
            </dl>
          </section>
        </div>

        <section className="ct-terms">
          <h3>Clauses</h3>
          {articles.map((a, i) => (
            <p key={i}><strong>Article {i + 1} – {a.title}. </strong>{a.body}</p>
          ))}
          {c.notes && <p><strong>Conditions particulières. </strong>{c.notes}</p>}
        </section>

        <section className="ct-avoid-break">
          <p>Fait à {s.city || blank}, le {c.signedAt ? dateLong(c.signedAt) : blank}, en deux exemplaires.</p>
          <div className="ct-sign">
            <div>
              <strong>Le propriétaire</strong>
              <span className="ct-small">{owner ? `${s.legalName}, pour ${owner.name}` : 'Nom, signature et cachet'}</span>
              {sig(c.ownerSignature, 'Signature du propriétaire')}
            </div>
            <div>
              <strong>Le chauffeur</strong>
              <span className="ct-small">{d?.name ?? ''} — « lu et approuvé »</span>
              {sig(c.driverSignature, `Signature de ${d?.name ?? 'chauffeur'}`)}
            </div>
          </div>
          {d?.guarantorName && (
            <div className="ct-sign">
              <div>
                <strong>Le garant</strong>
                <span className="ct-small">{d.guarantorName} — « bon pour caution »</span>
                {sig(c.guarantorSignature, `Signature de ${d.guarantorName}`)}
              </div>
              <div />
            </div>
          )}
          <p className="ct-small" style={{ marginTop: 16 }}>Paraphes : ………… · Contrat {c.number} · {s.legalName}</p>
        </section>
      </article>
      {signing && <SignDialog c={c} hasGuarantor={!!d?.guarantorName} driverName={d?.name ?? 'le chauffeur'} onClose={() => setSigning(false)} />}
    </>
  );
}

// Sans fetch : la politique de sécurité du site n'autorise pas les adresses data: en connexion.
function dataUrlToBlob(url: string): Blob {
  const [head, b64] = url.split(',');
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: head.match(/data:([^;]+)/)?.[1] ?? 'image/png' });
}

function SignDialog({ c, hasGuarantor, driverName, onClose }: { c: VtcContract; hasGuarantor: boolean; driverName: string; onClose: () => void }) {
  const { store, refresh, toast } = useData();
  const [driver, setDriver] = useState<string | null>(null);
  const [guarantor, setGuarantor] = useState<string | null>(null);
  const [owner, setOwner] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    setError(null);
    if (!driver) return setError(`La signature de ${driverName} est obligatoire.`);
    if (hasGuarantor && !guarantor) return setError('Le garant doit signer aussi.');
    setBusy(true);
    try {
      const up = async (png: string | null) => (png ? store.uploadClientDocument(dataUrlToBlob(png), `vtc-${c.id}`) : null);
      const [dp, gp, op] = await Promise.all([up(driver), up(guarantor), up(owner)]);
      const old = [c.driverSignature, c.guarantorSignature, c.ownerSignature].filter(Boolean) as string[];
      await store.update('vtc_contracts', c.id, {
        signedAt: new Date().toISOString(), driverSignature: dp, guarantorSignature: gp, ownerSignature: op,
      });
      await Promise.all(old.map((p) => store.deleteClientDocument(p).catch(() => undefined)));
      await refresh();
      toast('Contrat signé');
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`Signature du contrat ${c.number}`} onClose={onClose}>
      <div className="stack">
        <p className="small muted" style={{ margin: 0 }}>Faites lire le contrat avant de signer. Chacun signe avec le doigt dans son cadre.</p>
        <div className="ct-sig-pads">
          <SignaturePad label={`Chauffeur : ${driverName}`} onChange={setDriver} />
          {hasGuarantor && <SignaturePad label="Garant" onChange={setGuarantor} />}
          <SignaturePad label="Propriétaire ou gestionnaire (facultatif)" onChange={setOwner} />
        </div>
        <ErrorBox error={error} />
        <div className="modal-foot">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Annuler</button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void save()}>Enregistrer les signatures</button>
        </div>
      </div>
    </Modal>
  );
}
