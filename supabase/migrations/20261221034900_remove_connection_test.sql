-- Only remove the one-off connectivity check. Abort if it has been repurposed.
do $$
begin
  lock table public.todos in access exclusive mode;
  if (select count(*) from public.todos) <> 1
     or not exists (select 1 from public.todos where id = 1 and title = '连接测试') then
    raise exception 'Unexpected data in todos. Review it before removing this table.';
  end if;
  drop table public.todos;
end
$$;
