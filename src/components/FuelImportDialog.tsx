import { useState, type ChangeEvent } from 'react';
import { money, num } from '../domain/format';
import { FUEL_FIELDS, parseFuelStatement, type FuelRow } from '../domain/fuelImport';
import { parseCsv, type Cell, type ImportResult } from '../domain/importer';
import { useData } from '../state/DataContext';
import { ErrorBox, Modal } from './ui';

export async function readSheetFile(file: File): Promise<Cell[][]> {
  if (/\.csv$/i.test(file.name) || file.type === 'text/csv') return parseCsv(await file.text());
  if (!/\.xlsx$/i.test(file.name)) throw new Error('Format non reconnu : utilisez le relevé en Excel (.xlsx) ou CSV.');
  const { readSheet } = await import('read-excel-file/browser');
  return (await readSheet(file)) as Cell[][];
}

/** Import d'un relevé de cartes carburant : bilan ligne par ligne avant d'enregistrer. */
export function FuelImportDialog({ onClose }: { onClose: () => void }) {
  const { data, store, refresh, toast, now } = useData();
  const [result, setResult] = useState<(ImportResult<FuelRow> & { unknownCards: string[] }) | null>(null);
  const [fileName, setFileName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const vName = (id: string) => data.vehicles.find((v) => v.id === id)?.plate ?? '';

  async function downloadTemplate() {
    const writeXlsxFile = (await import('write-excel-file/browser')).default;
    const fields = FUEL_FIELDS;
    const header = fields.map((f) => ({ value: f.title, fontWeight: 'bold' as const }));
    const example = fields.map((f) => ({ value: String(f.example) }));
    await writeXlsxFile([{ data: [header, example], sheet: 'Relevé carburant', columns: fields.map(() => ({ width: 22 })) }] as never).toFile('modele_releve_carburant_yoonfleet.xlsx');
  }

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    setError(null);
    setResult(null);
    if (!file) return;
    setFileName(file.name);
    try {
      const sheet = await readSheetFile(file);
      setResult(parseFuelStatement(sheet, { vehicles: data.vehicles, cards: data.fuel_cards, expenses: data.expenses, today: now.toISOString().slice(0, 10) }));
    } catch (err) {
      setError((err as Error).message || 'Fichier illisible.');
    }
  }

  async function run() {
    if (!result) return;
    setError(null);
    let done = 0;
    setProgress(0);
    try {
      for (const row of result.rows) {
        await store.insert('expenses', row);
        done += 1;
        setProgress(done);
      }
      // Le compteur relevé à la pompe fait avancer celui du véhicule.
      for (const v of data.vehicles) {
        const top = Math.max(0, ...result.rows.filter((r) => r.vehicleId === v.id && r.mileage != null).map((r) => r.mileage!));
        if (top > v.mileage) await store.update('vehicles', v.id, { mileage: top });
      }
      await refresh();
      toast(`${done} plein${done > 1 ? 's' : ''} importé${done > 1 ? 's' : ''}`);
      onClose();
    } catch (err) {
      await refresh();
      setError(`${done} importé(s), puis arrêt : ${(err as Error).message}`);
      setProgress(null);
    }
  }

  const n = result?.rows.length ?? 0;
  const total = result?.rows.reduce((s, r) => s + r.amount, 0) ?? 0;

  return (
    <Modal title="Importer un relevé de cartes carburant" onClose={onClose}>
      <ol className="stack small" style={{ margin: 0, paddingLeft: 20, gap: 'var(--space-2)' }}>
        <li>Téléchargez le relevé mensuel depuis l’espace client de votre fournisseur (TotalEnergies, Shell, Vivo Energy, Oryx…), en Excel ou CSV.</li>
        <li>Yoon Fleet reconnaît les colonnes Date, Carte, Immatriculation, Montant, Litres, Kilométrage… Chaque plein est rattaché au véhicule de la carte.</li>
        <li>Les achats hors carburant (lavage, lubrifiant), les rechargements et les lignes déjà importées sont écartés. Rien n’est enregistré avant votre confirmation.</li>
      </ol>
      <div className="row">
        <label className="btn btn-dark" style={{ cursor: 'pointer' }}>
          Choisir le relevé (.xlsx ou .csv)
          <input type="file" accept=".xlsx,.csv" onChange={onFile} className="sr-only" />
        </label>
        <button type="button" className="btn btn-ghost" onClick={downloadTemplate}>Modèle Excel</button>
        {fileName && <span className="small muted">{fileName}</span>}
      </div>

      {result && result.missingColumns.length > 0 && (
        <div className="error" role="alert">
          Colonnes introuvables : {result.missingColumns.join(', ')}. Renommez-les dans le fichier ou partez du modèle.
        </div>
      )}

      {result && result.missingColumns.length === 0 && (
        <div className="stack" style={{ gap: 'var(--space-3)' }}>
          <div className="notice">
            <strong>{n}</strong> plein{n > 1 ? 's' : ''} prêt{n > 1 ? 's' : ''} à importer{n > 0 && <> pour {money(total)}</>}
            {result.skipped.length > 0 && <> · {result.skipped.length} ignoré(s)</>}
            {result.errors.length > 0 && <> · <strong style={{ color: 'var(--danger)' }}>{result.errors.length} ligne(s) à corriger</strong></>}
          </div>
          {result.unknownCards.length > 0 && (
            <p className="small" style={{ margin: 0 }}>
              Cartes inconnues : {result.unknownCards.map((c) => `···· ${c}`).join(', ')}. Ajoutez-les dans « Cartes carburant », rattachées à leur véhicule, puis importez de nouveau le relevé : les lignes déjà importées ne seront pas doublées.
            </p>
          )}
          {result.errors.length > 0 && (
            <div className="table-wrap" style={{ maxHeight: 200, overflowY: 'auto' }}>
              <table className="data">
                <thead><tr><th>Ligne</th><th>À corriger</th></tr></thead>
                <tbody>{result.errors.map((e, i) => <tr key={i}><td className="num">{e.line}</td><td>{e.message}</td></tr>)}</tbody>
              </table>
            </div>
          )}
          {result.skipped.length > 0 && (
            <details className="small">
              <summary>Voir les lignes ignorées</summary>
              <ul style={{ margin: '8px 0 0', paddingLeft: 20 }}>{result.skipped.map((s, i) => <li key={i}>Ligne {s.line} : {s.message}</li>)}</ul>
            </details>
          )}
          {n > 0 && (
            <div className="table-wrap" style={{ maxHeight: 220, overflowY: 'auto' }}>
              <table className="data">
                <thead><tr><th>Date</th><th>Véhicule</th><th className="right">Litres</th><th className="right">Montant</th><th className="right">Km</th></tr></thead>
                <tbody>
                  {result.rows.slice(0, 100).map((r, i) => (
                    <tr key={i}>
                      <td>{r.date.split('-').reverse().join('/')}</td>
                      <td>{vName(r.vehicleId)}</td>
                      <td className="right num">{r.liters != null ? String(r.liters).replace('.', ',') : '—'}</td>
                      <td className="right num">{money(r.amount)}</td>
                      <td className="right num">{r.mileage != null ? num(r.mileage) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <ErrorBox error={error} />
      <div className="modal-foot">
        <button type="button" className="btn btn-ghost" onClick={onClose}>Fermer</button>
        <button type="button" className="btn btn-primary" disabled={!n || progress !== null} onClick={run}>
          {progress !== null ? `Import… ${progress}/${n}` : `Importer ${n} plein${n > 1 ? 's' : ''}`}
        </button>
      </div>
    </Modal>
  );
}
