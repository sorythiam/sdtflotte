import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { TRIAL_DAYS, VTC_MODULE } from '../domain/saas';
import { clearNewSpace } from '../lib/newSpace';
import { Logo } from '../components/ui';
import { useData } from '../state/DataContext';

/**
 * Première ouverture d'un espace tout juste créé : durée de l'essai, premier véhicule, nom (facultatif).
 * Le véhicule s'ouvre dans le formulaire complet, prérempli : la catégorie et le kilométrage y restent
 * demandés, pour que les tarifs et les alertes d'entretien partent de vraies valeurs.
 */
export function Welcome({ onDone }: { onDone: () => void }) {
  const { session, store } = useData();
  const nav = useNavigate();
  const [plate, setPlate] = useState('');
  const [brand, setBrand] = useState('');
  const [model, setModel] = useState('');
  const [name, setName] = useState('');
  useEffect(() => {
    document.title = 'Votre espace est prêt · Yoon Fleet';
  }, []);
  if (!session) return null;
  const org = session.org;
  const until = org.trialEndsAt ? new Date(org.trialEndsAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' }) : null;

  async function finish(to: string) {
    if (name.trim().length >= 2) await store.updateMemberUnit(session!.userId, session!.unitId ?? null, name.trim()).catch(() => undefined);
    clearNewSpace();
    onDone();
    nav(to, { replace: true });
  }
  function addVehicle(e: FormEvent) {
    e.preventDefault();
    const q = new URLSearchParams({ v: 'nouveau' });
    if (plate.trim()) q.set('plaque', plate.trim().toUpperCase());
    if (brand.trim()) q.set('marque', brand.trim());
    if (model.trim()) q.set('modele', model.trim());
    void finish(`/vehicules?${q.toString()}`);
  }

  return (
    <div className="auth trial">
      <div className="card">
        <div className="trial-head"><Logo inverse={false} size={32} /></div>
        <h1 className="trial-title">Votre espace est prêt</h1>
        <p style={{ margin: 0 }}>
          <strong>{org.name}</strong> : essai gratuit de {TRIAL_DAYS} jours{until ? `, jusqu’au ${until}` : ''}.
          {org.activite === 'vtc' && ` ${VTC_MODULE.label} compris pendant l’essai.`}
        </p>
        <form className="stack" onSubmit={addVehicle}>
          <h2 style={{ fontSize: 17, margin: 0 }}>Ajoutez votre premier véhicule</h2>
          <label className="field">Immatriculation<input autoCapitalize="characters" value={plate} onChange={(e) => setPlate(e.target.value)} placeholder="AA-123-BB" /></label>
          <div className="grid-2">
            <label className="field">Marque<input value={brand} onChange={(e) => setBrand(e.target.value)} placeholder="Toyota" /></label>
            <label className="field">Modèle<input value={model} onChange={(e) => setModel(e.target.value)} placeholder="Corolla" /></label>
          </div>
          <label className="field">
            Votre nom (facultatif)
            <input autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
            <span className="hint">Il apparaît sur les contrats et les messages de l’équipe.</span>
          </label>
          <button className="btn btn-primary">Ajouter ce véhicule</button>
        </form>
        <button type="button" className="btn btn-ghost" onClick={() => void finish('/')}>Plus tard, voir mon espace</button>
      </div>
    </div>
  );
}
