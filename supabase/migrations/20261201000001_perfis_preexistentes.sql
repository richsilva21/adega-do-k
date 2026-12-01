-- =============================================================================
-- Usuários criados no Auth ANTES das migrações não têm perfil (o trigger ainda
-- não existia). 1) cria perfis inativos para eles; 2) promover_primeiro_admin
-- passa a criar o perfil se faltar e a falhar alto se nada mudar.
-- =============================================================================

insert into public.perfis (id, nome, login, papel, ativo)
select u.id,
       split_part(u.email, '@', 1),
       lower(u.email),
       'operador',
       false
  from auth.users u
 where not exists (select 1 from public.perfis p where p.id = u.id)
   and u.email is not null;

create or replace function public.promover_primeiro_admin(p_email text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_id    uuid;
  v_email text;
begin
  if exists (select 1 from public.perfis where papel = 'admin' and ativo) then
    raise exception 'Já existe um administrador ativo. Use a tela Usuários.';
  end if;
  select id, email into v_id, v_email from auth.users where lower(email) = lower(trim(p_email));
  if v_id is null then
    raise exception 'Usuário % não encontrado em Authentication > Users.', p_email;
  end if;

  insert into public.perfis (id, nome, login, papel, ativo)
  values (v_id, split_part(v_email, '@', 1), lower(split_part(v_email, '@', 1)), 'admin', true)
  on conflict (id) do update set papel = 'admin', ativo = true;

  update auth.users
     set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"papel":"admin"}'::jsonb
   where id = v_id;

  if not exists (select 1 from public.perfis where id = v_id and papel = 'admin' and ativo) then
    raise exception 'Falha ao promover %.', p_email;
  end if;
end $$;

revoke execute on function public.promover_primeiro_admin(text) from public, anon, authenticated;
