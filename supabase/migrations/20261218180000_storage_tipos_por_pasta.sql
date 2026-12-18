-- ============================================================
-- Storage: cada pasta só aceita o tipo de arquivo dela (AUD-55, parte do banco)
-- ------------------------------------------------------------
-- Cole no SQL Editor do Supabase e rode. Pode rodar de novo: na segunda
-- vez não muda nada (as regras são trocadas por iguais).
--
-- No bucket "images", o admin podia enviar qualquer extensão em qualquer
-- pasta (o painel conferia o tipo só no navegador), e o responsável pela
-- biblioteca podia subir qualquer arquivo na pasta biblioteca/. Agora:
--   - admin: só imagem (jpg, jpeg, png, webp, gif) em qualquer pasta, e
--     áudio (mp3, m4a, aac, ogg, wav) só em podcasts/audio/;
--   - responsável pela biblioteca: só imagem, só em biblioteca/.
-- SVG e HTML ficam de fora (poderiam levar script). O programa da pregação
-- continua como estava: só envia o nome exato do vale (pregacoes/…mp3).
--
-- O limite de tamanho e a lista de tipos do próprio bucket ficam no painel
-- do Supabase (Storage → images → Edit bucket): passo a passo no
-- PARA-O-FELLIPE.md. Arquivos que já estão lá não mudam.
-- ============================================================

drop policy if exists "Site admin envia imagens" on storage.objects;
create policy "Site admin envia imagens" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'images' and public.is_site_admin()
    and case
      when (storage.foldername(name))[1] = 'podcasts' and (storage.foldername(name))[2] = 'audio'
        then storage.extension(name) in ('mp3', 'm4a', 'aac', 'ogg', 'wav')
      else storage.extension(name) in ('jpg', 'jpeg', 'png', 'webp', 'gif')
    end
  );

drop policy if exists "Site admin edita imagens" on storage.objects;
create policy "Site admin edita imagens" on storage.objects for update to authenticated
  using (bucket_id = 'images' and public.is_site_admin())
  with check (
    bucket_id = 'images' and public.is_site_admin()
    and case
      when (storage.foldername(name))[1] = 'podcasts' and (storage.foldername(name))[2] = 'audio'
        then storage.extension(name) in ('mp3', 'm4a', 'aac', 'ogg', 'wav')
      else storage.extension(name) in ('jpg', 'jpeg', 'png', 'webp', 'gif')
    end
  );

drop policy if exists "Biblioteca envia capas" on storage.objects;
create policy "Biblioteca envia capas" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'images' and (storage.foldername(name))[1] = 'biblioteca'
    and storage.extension(name) in ('jpg', 'jpeg', 'png', 'webp', 'gif')
    and public.is_library_admin()
  );

-- ---------- Conferir ----------
-- Esperado: regras com tipo por pasta = 3 · aceitam svg ou html = 0
select 'regras com tipo por pasta' as item,
       (select count(*) from pg_policies where schemaname = 'storage'
          and policyname in ('Site admin envia imagens', 'Site admin edita imagens', 'Biblioteca envia capas')
          and with_check like '%extension(name)%')::text as valor
union all
select 'aceitam svg ou html',
       (select count(*) from pg_policies where schemaname = 'storage'
          and policyname in ('Site admin envia imagens', 'Site admin edita imagens', 'Biblioteca envia capas')
          and (with_check like '%svg%' or with_check like '%html%'))::text;
