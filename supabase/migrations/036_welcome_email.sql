-- Yoon Fleet — e-mail d'accueil des nouveaux espaces vides : noté dans le journal des relances
-- avec l'étape 0, pour qu'un inscrit ne le reçoive qu'une fois.
alter table public.nudge_log drop constraint if exists nudge_log_step_check;
alter table public.nudge_log add constraint nudge_log_step_check check (step between 0 and 3);
