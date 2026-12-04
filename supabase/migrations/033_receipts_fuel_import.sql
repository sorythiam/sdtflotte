-- Yoon Fleet — justificatifs des dépenses (photo du ticket ou facture PDF, espace privé)
-- et référence de ligne des relevés de cartes carburant importés (pour ne pas importer deux fois).

alter table public.expenses
  add column if not exists receipt_path text check (receipt_path is null or length(receipt_path) <= 300),
  add column if not exists import_ref text check (import_ref is null or length(import_ref) <= 200);

-- Une même ligne de relevé ne peut être importée qu'une fois par entreprise.
create unique index if not exists expenses_import_ref on public.expenses (org_id, import_ref) where import_ref is not null;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('expense-receipts', 'expense-receipts', false, 5242880, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Chemin : <org_id>/<uuid>.<ext>. Mêmes rôles que pour saisir une dépense.
drop policy if exists expense_receipts_read on storage.objects;
create policy expense_receipts_read on storage.objects for select to authenticated
  using (
    bucket_id = 'expense-receipts'
    and (storage.foldername(name))[1] in (
      select org_id::text from public.memberships
      where user_id = auth.uid() and role in ('admin', 'direction', 'agent', 'comptable', 'mecanicien'))
  );
drop policy if exists expense_receipts_insert on storage.objects;
create policy expense_receipts_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'expense-receipts'
    and (storage.foldername(name))[1] in (
      select org_id::text from public.memberships
      where user_id = auth.uid() and role in ('admin', 'direction', 'agent', 'comptable', 'mecanicien'))
  );
drop policy if exists expense_receipts_delete on storage.objects;
create policy expense_receipts_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'expense-receipts'
    and (storage.foldername(name))[1] in (
      select org_id::text from public.memberships
      where user_id = auth.uid() and role in ('admin', 'direction', 'comptable'))
  );
