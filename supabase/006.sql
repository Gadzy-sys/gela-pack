-- Gela Pack 006. Corrección explícita del costo unitario con auditoría.
begin;
create table public.gp_cost_corrections (
 id bigint generated always as identity primary key,
 owner_id uuid not null,
 product_id bigint not null,
 sale_item_id bigint references public.gp_sale_items(id),
 previous_cost numeric(18,6) not null,
 corrected_cost numeric(18,6) not null,
 reason text not null,
 corrected_at timestamptz not null default now(),
 foreign key(owner_id,product_id) references public.gp_products(owner_id,id)
);
alter table public.gp_cost_corrections enable row level security;
revoke all on public.gp_cost_corrections from public,anon,authenticated;
grant select on public.gp_cost_corrections to authenticated;
create policy owner_read on public.gp_cost_corrections for select to authenticated
 using(owner_id=(select auth.uid()) and owner_id=(select public.gp_workspace()));

create function public.gp_correct_cost(
 p_product bigint, p_sale_item bigint, p_previous numeric, p_cost numeric, p_reason text
) returns void language plpgsql security definer set search_path='' as $$
declare
 u uuid:=public.gp_inventory_admin();
 previous numeric;
 sid bigint;
begin
 if p_cost is null or p_cost<0 or p_cost>=1000000000000 or p_cost<>round(p_cost,6)
  or nullif(trim(p_reason),'') is null or length(trim(p_reason))>500 then
  raise exception 'Indica un costo unitario válido y el motivo de la corrección';
 end if;
 if p_sale_item is null then
  select cost into previous from public.gp_products
   where owner_id=u and id=p_product and not archived for update;
 else
  select sale_id into sid from public.gp_sale_items
   where owner_id=u and id=p_sale_item and product_id=p_product;
  perform 1 from public.gp_sales where owner_id=u and id=sid for update;
  if not found then raise exception 'Venta no disponible'; end if;
  if exists(select from public.gp_reversals where sale_id=sid) then
   raise exception 'La venta ya fue anulada o devuelta';
  end if;
  select cost_at_sale into previous from public.gp_sale_items
   where owner_id=u and id=p_sale_item for update;
 end if;
 if previous is null or previous is distinct from p_previous then
  raise exception 'El costo cambió o el producto no está disponible. Actualiza y vuelve a revisar.';
 end if;
 if previous=p_cost then return; end if;
 insert into public.gp_cost_corrections(owner_id,product_id,sale_item_id,previous_cost,corrected_cost,reason)
  values(u,p_product,p_sale_item,previous,p_cost,trim(p_reason));
 if p_sale_item is null then
  update public.gp_products set cost=p_cost where owner_id=u and id=p_product;
 else
  update public.gp_sale_items set cost_at_sale=p_cost where owner_id=u and id=p_sale_item;
 end if;
end $$;
revoke all on function public.gp_correct_cost(bigint,bigint,numeric,numeric,text) from public,anon;
grant execute on function public.gp_correct_cost(bigint,bigint,numeric,numeric,text) to authenticated;

create or replace function public.gp_reverse(p_sale bigint,p_kind text,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare r record; u uuid:=auth.uid();
begin
 if u is null or u is distinct from public.gp_workspace() then raise exception 'Solo administrador'; end if;
 -- Comparte este bloqueo con gp_correct_cost antes de leer el costo de venta.
 perform 1 from public.gp_sales where owner_id=u and id=p_sale for update;
 if not found then raise exception 'Venta no disponible'; end if;
 insert into public.gp_reversals(sale_id,owner_id,actor,reason,kind) values(p_sale,u,u,p_reason,p_kind);
 for r in select * from public.gp_sale_items where owner_id=u and sale_id=p_sale order by product_id loop
 perform 1 from public.gp_products where owner_id=u and id=r.product_id and units_per_pack is not distinct from r.pack_at_sale for update;
 if not found then raise exception 'Presentación diferente a la venta original'; end if;
 update public.gp_products set cost=round((stock*cost+r.quantity*r.cost_at_sale)/(stock+r.quantity),6),stock=stock+r.quantity where owner_id=u and id=r.product_id;
 insert into public.gp_movements(owner_id,product_id,movement_type,quantity,reason,sale_id,operation_date)
 values(u,r.product_id,'Entrada',r.quantity,p_kind||' · '||p_reason,p_sale,(now() at time zone 'America/Lima')::date);
 end loop;
end $$;
commit;
