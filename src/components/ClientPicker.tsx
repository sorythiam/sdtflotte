import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { emptyClient, normalizeClient, validateQuickClient } from '../domain/clients';
import { matchClient } from '../domain/booking';
import type { Client, ClientKind } from '../domain/types';
import { useData } from '../state/DataContext';
import { ErrorBox } from './ui';

/**
 * Champ « Client » des réservations et des devis : recherche par nom ou par téléphone, et création
 * d'une fiche courte sans quitter le formulaire. Rôle combobox : flèches, Entrée, Échap.
 * Un client blacklisté reste visible avec son motif, mais ne peut pas être choisi.
 */
export function ClientPicker({ value, onChange, label = 'Client' }: { value: string; onChange: (id: string) => void; label?: string }) {
  const { data, store, refresh, toast } = useData();
  const id = useId();
  const listId = `${id}-list`;
  const selected = data.clients.find((c) => c.id === value) ?? null;
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [creating, setCreating] = useState<null | { kind: ClientKind; name: string; contactName: string; phone: string }>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [justCreated, setJustCreated] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const digits = q.replace(/\D/g, '');
  const looksLikePhone = digits.length >= 3 && digits.length >= q.replace(/[\s+().-]/g, '').length - 1;
  const matches = useMemo(() => {
    const t = q.trim().toLowerCase();
    const list = data.clients
      .filter((c) => {
        if (!t) return true;
        if (c.name.toLowerCase().includes(t) || (c.contactName ?? '').toLowerCase().includes(t)) return true;
        return digits.length >= 3 && [c.phone, c.contactPhone].some((p) => p && p.replace(/\D/g, '').includes(digits));
      })
      .sort((a, b) => a.name.localeCompare(b.name));
    return list.slice(0, 8);
  }, [data.clients, q, digits]);
  // Options : les clients trouvés, puis « + Nouveau client ».
  const count = matches.length + 1;

  function choose(c: Client) {
    if (c.score === 'blacklist') return;
    onChange(c.id);
    setQ('');
    setOpen(false);
    setJustCreated(null);
  }
  function startCreate() {
    const t = q.trim();
    setCreating({ kind: 'particulier', name: looksLikePhone ? '' : t, contactName: '', phone: looksLikePhone ? t : '' });
    setOpen(false);
    setError(null);
  }
  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((a) => (a + 1) % count);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setOpen(true);
      setActive((a) => (a - 1 + count) % count);
    } else if (e.key === 'Enter') {
      if (!open) return;
      e.preventDefault();
      if (active < matches.length) choose(matches[active]);
      else startCreate();
    } else if (e.key === 'Escape' && open) {
      // Ferme la liste sans fermer la fenêtre de saisie autour.
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    }
  }

  const dup = creating ? matchClient(data.clients, creating.phone, null) : undefined;

  async function add() {
    if (!creating) return;
    setError(null);
    const err = validateQuickClient(creating);
    if (err) return setError(err);
    if (dup) return setError(`Ce numéro est celui de ${dup.name}.`);
    setBusy(true);
    try {
      const company = creating.kind === 'entreprise';
      const row = normalizeClient({
        ...emptyClient(creating.kind),
        name: creating.name,
        phone: creating.phone,
        contactName: company ? creating.contactName : null,
        contactPhone: company ? creating.phone : null,
      });
      const saved = await store.insert('clients', row);
      await refresh();
      onChange(saved.id);
      setJustCreated(saved.id);
      setCreating(null);
      setQ('');
      toast('Client ajouté');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const set = (patch: Partial<NonNullable<typeof creating>>) => setCreating((c) => (c ? { ...c, ...patch } : c));
  const enterAdds = (e: KeyboardEvent) => {
    // Entrée dans le mini-formulaire : ajoute le client, sans envoyer la réservation.
    if (e.key === 'Enter') {
      e.preventDefault();
      void add();
    }
  };

  return (
    <div className="field client-picker">
      <label htmlFor={`${id}-input`}>{label}</label>
      {selected && !creating ? (
        <div className="clp-selected">
          <span>
            <strong>{selected.name}</strong>
            {selected.phone && <span className="muted"> · {selected.phone}</span>}
            {selected.score === 'surveiller' && <span className="badge badge-warning" style={{ marginLeft: 6 }}>À surveiller</span>}
          </span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => { onChange(''); setJustCreated(null); setTimeout(() => inputRef.current?.focus(), 0); }}>Changer</button>
        </div>
      ) : !creating ? (
        <div className="clp-box">
          <input
            ref={inputRef}
            id={`${id}-input`}
            role="combobox"
            aria-expanded={open}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={open ? `${id}-opt-${active}` : undefined}
            autoComplete="off"
            placeholder="Rechercher un nom ou un numéro"
            value={q}
            onChange={(e) => { setQ(e.target.value); setOpen(true); setActive(0); }}
            onFocus={() => setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 150)}
            onKeyDown={onKey}
          />
          {/* Champ requis pour l'envoi du formulaire parent. */}
          <input tabIndex={-1} aria-hidden="true" className="clp-required" required value={value} onChange={() => undefined} />
          {open && (
            <ul id={listId} role="listbox" className="clp-list" aria-label="Clients">
              {matches.map((c, i) => {
                const blocked = c.score === 'blacklist';
                return (
                  <li
                    key={c.id}
                    id={`${id}-opt-${i}`}
                    role="option"
                    aria-selected={i === active}
                    aria-disabled={blocked || undefined}
                    className={`${i === active ? 'on' : ''}${blocked ? ' off' : ''}`}
                    onMouseDown={(e) => { e.preventDefault(); choose(c); }}
                  >
                    <span>{c.name}{c.phone ? <span className="muted"> · {c.phone}</span> : null}</span>
                    {blocked && <span className="small" style={{ color: 'var(--danger)' }}>Blacklisté{c.scoreReason ? ` : ${c.scoreReason}` : ''}</span>}
                    {c.score === 'surveiller' && <span className="badge badge-warning">À surveiller</span>}
                  </li>
                );
              })}
              <li
                id={`${id}-opt-${matches.length}`}
                role="option"
                aria-selected={active === matches.length}
                className={`clp-new${active === matches.length ? ' on' : ''}`}
                onMouseDown={(e) => { e.preventDefault(); startCreate(); }}
              >
                + Nouveau client{q.trim() ? ` « ${q.trim()} »` : ''}
              </li>
            </ul>
          )}
        </div>
      ) : (
        <div className="clp-new-form stack" role="group" aria-label="Nouveau client">
          <div className="seg" role="group" aria-label="Type de client">
            {(['particulier', 'entreprise'] as const).map((k) => (
              <button key={k} type="button" aria-pressed={creating.kind === k} className={creating.kind === k ? 'on' : ''} onClick={() => set({ kind: k })}>
                {k === 'particulier' ? 'Particulier' : 'Entreprise'}
              </button>
            ))}
          </div>
          <label className="field">
            {creating.kind === 'entreprise' ? 'Raison sociale' : 'Nom'}
            <input autoFocus value={creating.name} onChange={(e) => set({ name: e.target.value })} onKeyDown={enterAdds} />
          </label>
          {creating.kind === 'entreprise' && (
            <label className="field">
              Personne de contact
              <input value={creating.contactName} onChange={(e) => set({ contactName: e.target.value })} onKeyDown={enterAdds} />
            </label>
          )}
          <label className="field">
            Téléphone
            <input type="tel" inputMode="tel" value={creating.phone} onChange={(e) => set({ phone: e.target.value })} onKeyDown={enterAdds} />
          </label>
          {dup && (
            <div className="notice" role="status">
              Ce numéro est celui de <strong>{dup.name}</strong>.{' '}
              <button type="button" className="btn btn-sm" disabled={dup.score === 'blacklist'} onClick={() => { setCreating(null); choose(dup); }}>
                Utiliser cette fiche
              </button>
            </div>
          )}
          <ErrorBox error={error} />
          <div className="row">
            <button type="button" className="btn btn-dark" disabled={busy} onClick={() => void add()}>{busy ? 'Un instant…' : 'Ajouter ce client'}</button>
            <button type="button" className="btn btn-ghost" onClick={() => { setCreating(null); setError(null); }}>Annuler</button>
          </div>
        </div>
      )}
      {justCreated && value === justCreated && !creating && (
        <span className="hint">Pièce et permis à compléter avant la remise des clés.</span>
      )}
    </div>
  );
}
