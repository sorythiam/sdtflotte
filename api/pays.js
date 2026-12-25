// Pays du visiteur, d'après l'adresse IP (en-tête ajouté par Vercel). Sert à préremplir le pays
// du formulaire d'essai ; aucune donnée n'est enregistrée.
export function GET(request) {
  const c = (request.headers.get('x-vercel-ip-country') || '').toUpperCase();
  return Response.json({ pays: /^[A-Z]{2}$/.test(c) ? c : null }, { headers: { 'Cache-Control': 'private, no-store' } });
}
