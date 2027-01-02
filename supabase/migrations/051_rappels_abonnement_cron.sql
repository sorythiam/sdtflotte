-- Yoon Fleet : rappels de l'abonnement (fin d'essai, renouvellement 30, 15 et 3 jours avant),
-- tous les jours à 7 h 10 UTC, juste après le récapitulatif du matin. Rejouable. À lancer après 050.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'yoonfleet-billing-reminders') then
    perform cron.unschedule('yoonfleet-billing-reminders');
  end if;
end $$;

select cron.schedule(
  'yoonfleet-billing-reminders',
  '10 7 * * *',
  $cron$
  select net.http_post(
    url := 'https://rayoutbyoswqskclofyw.supabase.co/functions/v1/billing-reminders',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'daily_digest_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
  $cron$
);
