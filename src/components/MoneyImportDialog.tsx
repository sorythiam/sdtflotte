import { useState, type ChangeEvent } from 'react';
import { dateShort, money } from '../domain/format';
import {
  matchMoneyLines, parseMoneyStatement, PROVIDER_LABEL, PROVIDER_METHOD, type MoneyMatch, type StatementProvider,
} from '../domain/vtcPlus';
import { useData } from '../state/DataContext';
import { readSheetFile } from './FuelImportDialog';
import { ErrorBox, Modal } from './ui';

/**
 * Import du relevé marchand Wave ou Orange Money : chaque entrée d'argent est rapprochée du chauffeur
 * par son numéro, puis enregistrée comme versement après vérification. Les doublons sont écartés.
 */
export function MoneyImportDialog({ onClose }: { onClose: () => void }) {
  const { data, store, refresh, toast, session } = useData();
  const [provider, setProvider] = useState<StatementProvider>('wave');
  const [rows, setRows] = useState<MoneyMatch[] | null>(null);
  const [skipped, setSkipped] = useState(0);
  const [picked, setPicked] = useState<Record<number, string>>({}); // ligne → contrat choisi à la main
  const [off, setOff] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const active = data.vtc_contracts.filter((c) => c.status === 'actif' || c.status === 'suspendu');
  const dName = (cid: string) => {
    const c = data.vtc_contracts.find((x) => x.id === cid);
    return data.drivers.find((d) => d.id === c?.driverId)?.name ?? c?.number ?? '';
  };

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    setError(null);
    setRows(null);
    if (!file) return;
    try {
      const parsed = parseMoneyStatement(await readSheetFile(file));
      if (parsed.error) return setError(parsed.error);
      setSkipped(parsed.skipped);
      setRows(matchMoneyLines(parsed.lines, provider, { contracts: data.vtc_contracts, drivers: data.drivers, payments: data.vtc_payments }));
      setPicked({});
      setOff(new Set());
    } catch (err) {
      setError((err as Error).message || 'Fichier illisible.');
    }
  }

  const contractOf = (r: MoneyMatch) => picked[r.line] ?? r.contractId;
  const toSave = (rows ?? []).filter((r) => r.status !== 'doublon' && contractOf(r) && !off.has(r.line));
  const total = toSave.reduce((s, r) => s + r.amount, 0);

  async function run() {
    setError(null);
    setProgress(0);
    let done = 0;
    try {
      for (const r of toSave) {
        await store.insert('vtc_payments', {
          contractId: contractOf(r)!, paidOn: r.date, amount: r.amount, method: PROVIDER_METHOD[provider],
          reference: r.ref || null, note: `Relevé ${PROVIDER_LABEL[provider]}${r.name ? ` · ${r.name}` : ''}`,
          createdBy: session?.userEmail ?? null, createdAt: new Date().toISOString(), collectedBy: null, handedAt: null, handedBy: null, importRef: r.importRef,
        });
        done += 1;
        setProgress(done);
      }
      await refresh();
      toast(`${done} versement${done > 1 ? 's' : ''} enregistré${done > 1 ? 's' : ''}`);
      onClose();
    } catch (err) {
      await refresh();
      setError(`${done} enregistré(s), puis : ${(err as Error).message}`);
      setProgress(null);
    }
  }

  return (
    <Modal title="Importer un relevé Wave ou Orange Money" onClose={onClose}>
      <div className="stack">
        <p className="small muted" style={{ margin: 0 }}>
          Téléchargez le relevé de votre compte marchand (Excel ou CSV) puis déposez-le ici. Chaque paiement reçu est rattaché au chauffeur dont le numéro correspond ; vous vérifiez avant d’enregistrer.
        </p>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <label className="field">Relevé
            <select value={provider} onChange={(e) => { setProvider(e.target.value as StatementProvider); setRows(null); }}>
              <option value="wave">Wave</option>
              <option value="orange_money">Orange Money</option>
            </select>
          </label>
          <label className="btn" style={{ alignSelf: 'flex-end' }}>
            Choisir le fichier
            <input type="file" accept=".csv,.xlsx,text/csv" className="sr-only" onChange={(e) => void onFile(e)} />
          </label>
        </div>
        <ErrorBox error={error} />
        {rows && (
          <>
            <p className="small" style={{ margin: 0 }}>
              {rows.length} paiement(s) reçu(s) · {rows.filter((r) => r.status === 'ok').length} reconnu(s) · {rows.filter((r) => r.status === 'inconnu').length} numéro(s) inconnu(s) · {rows.filter((r) => r.status === 'doublon').length} déjà enregistré(s)
              {skipped ? ` · ${skipped} ligne(s) ignorée(s) (retraits, envois, lignes vides)` : ''}
            </p>
            <div className="table-wrap" style={{ maxHeight: 360 }}>
              <table className="data">
                <thead><tr><th /><th>Date</th><th>Numéro</th><th className="num">Montant</th><th>Chauffeur</th></tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.line} className={`imp-row-${r.status}`}>
                      <td>
                        {r.status !== 'doublon' && (
                          <input type="checkbox" aria-label={`Enregistrer la ligne ${r.line}`} disabled={!contractOf(r)} checked={!!contractOf(r) && !off.has(r.line)}
                            onChange={(e) => { const n = new Set(off); if (e.target.checked) n.delete(r.line); else n.add(r.line); setOff(n); }} />
                        )}
                      </td>
                      <td>{dateShort(r.date)}</td>
                      <td>{r.phone}{r.name ? <><br /><span className="small muted">{r.name}</span></> : null}</td>
                      <td className="num">{money(r.amount)}</td>
                      <td>
                        {r.status === 'doublon' ? <span className="small muted">Déjà enregistré</span> : (
                          <select aria-label={`Chauffeur pour la ligne ${r.line}`} value={contractOf(r) ?? ''} onChange={(e) => setPicked({ ...picked, [r.line]: e.target.value })}>
                            <option value="">{r.status === 'inconnu' ? 'Numéro inconnu : choisir' : 'Ne pas rattacher'}</option>
                            {active.map((c) => <option key={c.id} value={c.id}>{dName(c.id)} · {c.number}</option>)}
                          </select>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <span className="hint">Astuce : un numéro inconnu est souvent celui d’un proche qui paie pour le chauffeur. Rattachez-le à la main.</span>
          </>
        )}
        <div className="modal-foot">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Fermer</button>
          {rows && (
            <button type="button" className="btn btn-primary" disabled={toSave.length === 0 || progress !== null} onClick={() => void run()}>
              {progress !== null ? `Enregistrement ${progress}/${toSave.length}…` : `Enregistrer ${toSave.length} versement${toSave.length > 1 ? 's' : ''} · ${money(total)}`}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
