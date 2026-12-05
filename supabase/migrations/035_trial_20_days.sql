-- Yoon Fleet — essai gratuit ramené à 20 jours pour les nouvelles inscriptions (décision du 5 décembre 2026).
-- Les essais déjà en cours gardent leur date de fin. La limite de 5 véhicules pendant l'essai est inchangée
-- (vehicle_quota par défaut à 5, appliquée par le déclencheur vehicles_quota).
alter table public.organizations alter column trial_ends_at set default (now() + interval '20 days');
