import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Empty, ErrorBox } from '../components/ui';
import type { OrgUnit } from '../domain/fleetInterne';
import type { Member } from '../domain/types';
import { useData } from '../state/DataContext';

/** Services de l'entreprise (flotte interne) et leur responsable, qui valide les demandes de véhicule. */
export function Units() {
  const { data, store, refresh, toast, can } = useData();
  const editable = can('direction');
  const [members, setMembers] = useState<Member[]>([]);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const loadMembers = useCallback(async () => setMembers(await store.listMembers().catch(() => [])), [store]);
  useEffect(() => void loadMembers(), [loadMembers]);

  async function run(fn: () => Promise<unknown>, ok: string) {
    setError(null);
    try {
      await fn();
      await refresh();
      toast(ok);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function add(e: FormEvent) {
    e.preventDefault();
    const n = name.trim();
    if (!n) return;
    if (data.org_units.some((u) => u.name.toLowerCase() === n.toLowerCase())) return setError('Ce service existe déjà.');
    await run(() => store.insert('org_units', { name: n, managerUserId: null } as Omit<OrgUnit, 'id'>), `Service « ${n} » ajouté.`);
    setName('');
  }

  const who = (m: Member) => m.displayName || m.email;
  const count = (u: OrgUnit) => members.filter((m) => m.unitId === u.id).length;

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Services et projets</h1>
          <p className="muted small">Chaque demande de véhicule est validée par le responsable de son service ou de son projet ; sans responsable, c’est la direction. Le budget mensuel sert au suivi des coûts par service.</p>
        </div>
      </header>
      <ErrorBox error={error} />
      <section className="card">
        {data.org_units.length === 0 ? (
          <Empty>Aucun service. Ajoutez vos services (Direction, Commercial, Projets…) pour que les demandes arrivent au bon responsable.</Empty>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>Service ou projet</th><th>Responsable (valide les demandes)</th><th>Budget mensuel</th><th className="num">Membres</th>{editable && <th className="right">Action</th>}</tr></thead>
              <tbody>
                {data.org_units.map((u) => (
                  <tr key={u.id}>
                    <td>
                      <strong>{u.name}</strong>
                      {editable ? (
                        <label className="field" style={{ minWidth: 120, marginTop: 6 }}>
                          <span className="sr-only">Type de {u.name}</span>
                          <select value={u.kind ?? 'service'} onChange={(e) => void run(() => store.update('org_units', u.id, { kind: e.target.value as 'service' | 'projet' }), `${u.name} modifié.`)}>
                            <option value="service">Service</option>
                            <option value="projet">Projet financé</option>
                          </select>
                        </label>
                      ) : <><br /><span className="small muted">{u.kind === 'projet' ? 'Projet financé' : 'Service'}</span></>}
                    </td>
                    <td>
                      {editable ? (
                        <label className="field" style={{ minWidth: 220 }}>
                          <span className="sr-only">Responsable de {u.name}</span>
                          <select value={u.managerUserId ?? ''} onChange={(e) => void run(() => store.update('org_units', u.id, { managerUserId: e.target.value || null }), `Responsable de ${u.name} modifié.`)}>
                            <option value="">La direction valide</option>
                            {members.map((m) => <option key={m.userId} value={m.userId}>{who(m)}</option>)}
                          </select>
                        </label>
                      ) : (members.find((m) => m.userId === u.managerUserId) ? who(members.find((m) => m.userId === u.managerUserId)!) : 'La direction')}
                    </td>
                    <td>
                      {editable ? (
                        <label className="field" style={{ minWidth: 130 }}>
                          <span className="sr-only">Budget mensuel de {u.name}</span>
                          <input type="number" min={0} step={1000} defaultValue={u.monthlyBudget ?? ''} placeholder="Aucun"
                            onBlur={(e) => {
                              const v = e.target.value === '' ? null : Math.max(0, Math.round(Number(e.target.value)));
                              if (v !== (u.monthlyBudget ?? null)) void run(() => store.update('org_units', u.id, { monthlyBudget: v }), `Budget de ${u.name} enregistré.`);
                            }} />
                        </label>
                      ) : u.monthlyBudget ? u.monthlyBudget.toLocaleString('fr-FR') : '—'}
                    </td>
                    <td className="num">{count(u)}</td>
                    {editable && (
                      <td className="right">
                        <button className="btn btn-sm btn-ghost" onClick={() => void run(() => store.remove('org_units', u.id), `Service « ${u.name} » supprimé.`)}>Supprimer</button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {editable && (
          <form className="row" style={{ marginTop: 'var(--space-4)', alignItems: 'flex-end' }} onSubmit={add}>
            <label className="field" style={{ flex: 1 }}>Nouveau service<input maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="Projets, Commercial, Logistique…" /></label>
            <button className="btn btn-primary">Ajouter</button>
          </form>
        )}
      </section>
    </>
  );
}
