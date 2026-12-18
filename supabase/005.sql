-- Gela Pack 005 | Ejecutar una vez después de 004.
begin;
alter table public.gp_products
 add column packages_per_sheet integer check(packages_per_sheet>0),
 add column sheet_cost numeric(18,6) check(sheet_cost>=0 and sheet_cost<>'NaN'::numeric),
 add column archived boolean not null default false,
 add constraint gp_reference_pair check((packages_per_sheet is null)=(sheet_cost is null)),
 add constraint gp_archived_empty check(not archived or (not active and stock=0)),
 alter column units_per_pack drop not null;
-- NULL significa que se desconoce el contenido físico. Ninguna fila anterior cambia.
alter table public.gp_sale_items alter column pack_at_sale drop not null;
alter table public.gp_categories add column archived boolean not null default false;
alter table public.gp_purchases add column sheet_detail jsonb;
create index gp_product_sales on public.gp_sale_items(owner_id,product_id);
-- Las políticas de lectura privadas de 004 siguen vigentes, incluso para el historial.
revoke insert(name) on public.gp_categories from authenticated;
revoke insert,update,delete on public.gp_categories,public.gp_products from authenticated,anon,public;
alter policy owner_category_insert on public.gp_categories with check(false);
revoke execute on function public.gp_edit(bigint,bigint,text,int,int,numeric,boolean,text),
 public.gp_create_product(bigint,text,int,int,int,numeric,numeric),
 public.gp_set_prices(bigint,numeric,numeric) from public,anon,authenticated;

create function public.gp_inventory_admin() returns uuid language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid();
begin
 if u is null or u is distinct from public.gp_workspace() then raise exception 'Solo administradores'; end if;
 -- Serializa los cambios de catálogo del negocio. Las ventas bloquean los productos por id.
 perform pg_advisory_xact_lock(hashtextextended(u::text,5));
 return u;
end $$;
revoke all on function public.gp_inventory_admin() from public,anon,authenticated;

create function public.gp_category_change(p_id bigint,p_name text,p_remove boolean,p_target bigint)
returns void language plpgsql security definer set search_path='' as $$
declare u uuid:=public.gp_inventory_admin(); n text:=trim(regexp_replace(p_name,'[[:space:]]+',' ','g'));
begin
 if p_id is not null then
  perform 1 from public.gp_categories where owner_id=u and id=p_id and not archived for update;
  if not found then raise exception 'Categoría no disponible'; end if;
  perform 1 from public.gp_products where owner_id=u and category_id=p_id order by id for update;
  if exists(select from public.gp_sale_items i join public.gp_products p on p.id=i.product_id where p.owner_id=u and p.category_id=p_id)
  then raise exception 'Categoría con ventas registradas'; end if;
 end if;
 if p_remove then
  if p_id is null then raise exception 'Selecciona una categoría'; end if;
  if exists(select from public.gp_products where owner_id=u and category_id=p_id) then
   if not exists(select from public.gp_categories where owner_id=u and id=p_target and id<>p_id and not archived)
   then raise exception 'Elige otra categoría para los productos'; end if;
   update public.gp_products set category_id=p_target where owner_id=u and category_id=p_id;
  end if;
  update public.gp_categories set archived=true where owner_id=u and id=p_id;
 else
  if exists(select from public.gp_categories where owner_id=u and id is distinct from p_id and lower(trim(regexp_replace(name,'[[:space:]]+',' ','g')))=lower(n))
  then raise exception 'Nombre de categoría ya registrado'; end if;
  if p_id is null then insert into public.gp_categories(owner_id,name) values(u,n);
  else update public.gp_categories set name=n where owner_id=u and id=p_id; end if;
 end if;
end $$;

create function public.gp_sheet_product(p_id bigint,p_category bigint,p_name text,p_packages int,p_sheet numeric,p_stock int,p_minimum int,p_price numeric,p_photo text)
returns bigint language plpgsql security definer set search_path='' as $$
declare u uuid:=public.gp_inventory_admin(); pid bigint; n text:=trim(regexp_replace(p_name,'[[:space:]]+',' ','g'));
begin
 if p_packages is null or p_packages<1 or p_sheet is null or p_sheet<0 or p_sheet='NaN'::numeric or p_price='NaN'::numeric or p_price<0 or
 (p_photo is not null and split_part(p_photo,'/',1)<>u::text) then raise exception 'Datos de producto inválidos'; end if;
 if not exists(select from public.gp_categories where owner_id=u and id=p_category and not archived) then raise exception 'Categoría no disponible'; end if;
 if p_id is null then
  pid:=public.gp_create_product(p_category,n,null,p_stock,p_minimum,round(round(p_sheet,6)/p_packages,6),p_price);
 else
  select id into pid from public.gp_products where owner_id=u and id=p_id and not archived for update;
  if not found or p_stock is not null then raise exception 'Usa movimientos para ajustar stock'; end if;
  if exists(select from public.gp_sale_items where owner_id=u and product_id=pid) then raise exception 'Producto con ventas registradas'; end if;
 end if;
 update public.gp_products set category_id=p_category,name=n,packages_per_sheet=p_packages,sheet_cost=p_sheet,
 minimum_stock=p_minimum,price=p_price,photo=p_photo where owner_id=u and id=pid;
 return pid;
end $$;

create function public.gp_product_action(p_id bigint,p_action text,p_price numeric default null,p_packages int default null,p_sheet numeric default null)
returns void language plpgsql security definer set search_path='' as $$
declare u uuid:=public.gp_inventory_admin(); r public.gp_products;
begin
 select * into r from public.gp_products where owner_id=u and id=p_id and not archived for update;
 if not found then raise exception 'Producto no disponible'; end if;
 if p_action='remove' then
  if exists(select from public.gp_sale_items where owner_id=u and product_id=p_id) then raise exception 'Producto con ventas registradas'; end if;
  if r.stock<>0 then raise exception 'Resuelve las existencias mediante movimientos antes de eliminar'; end if;
  update public.gp_products set archived=true,active=false where id=p_id and owner_id=u;
 elsif p_action in ('enable','disable') then
  update public.gp_products set active=(p_action='enable') where id=p_id and owner_id=u;
 elsif p_action='price' and p_price>=0 and p_price<>'NaN'::numeric then
  if p_packages is not null or p_sheet is not null then
   if r.packages_per_sheet is not null or p_packages is null or p_sheet is null or p_sheet<0 then raise exception 'Referencia inválida'; end if;
   update public.gp_products set packages_per_sheet=p_packages,sheet_cost=p_sheet where id=p_id and owner_id=u;
  end if;
  update public.gp_products set price=p_price where id=p_id and owner_id=u;
 else raise exception 'Acción o precio inválido'; end if;
end $$;
-- El costo de sueltos es el importe del lote de paquetes sueltos.
create or replace function public.gp_batch(p_supplier bigint,p_date date,p_request uuid,p_lines jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare r record; pid bigint; q int; amount numeric;
begin
 if auth.uid() is null or auth.uid() is distinct from public.gp_workspace() or p_request is null or jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) not between 1 and 200 then raise exception 'Compra no válida'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 if exists(select from public.gp_purchases where owner_id=auth.uid() and batch_id=p_request) then return p_request; end if;
 for r in select * from jsonb_to_recordset(p_lines) as j(product bigint,sheets int,packages int,sheet numeric,loose int,loose_total numeric,qty int,total numeric) order by product loop
  if r.sheets is null and r.loose is null and r.sheet is null and r.packages is null and r.loose_total is null then
   -- Clientes anteriores: cantidades y total por paquetes.
   q:=r.qty; amount:=r.total;
  else
   if r.sheets is null or r.loose is null or r.sheets<0 or r.loose<0 or r.sheet is null or r.loose_total is null
    or r.sheet<0 or r.loose_total<0 or r.sheet='NaN'::numeric or r.loose_total='NaN'::numeric
    or (r.packages is not null and r.packages<1) or (r.sheets>0 and coalesce(r.packages,0)<1) or (r.sheets=0 and r.sheet<>0)
    or (r.loose=0 and r.loose_total<>0) then raise exception 'Revisa planchas y paquetes'; end if;
   q:=r.sheets*coalesce(r.packages,0)+r.loose;
   amount:=round(r.sheets*round(r.sheet,6)+round(r.loose_total,2),2);
  end if;
  pid:=public.gp_register_purchase(p_supplier,r.product,q,amount,p_date,gen_random_uuid());
  update public.gp_purchases set batch_id=p_request,sheet_detail=case when r.sheets is not null then
   jsonb_build_object('sheets',r.sheets,'packages',r.packages,'sheet',r.sheet,'loose',r.loose,'loose_total',r.loose_total) end
   where owner_id=auth.uid() and id=pid;
 end loop;
 return p_request;
end $$;

create function public.gp_sheet_catalog(p_after bigint default 0)
returns table(id bigint,name text,category_id bigint,category text,packages_per_sheet int,stock int,price numeric)
stable language sql security definer set search_path='' as $$
 select p.id,p.name,p.category_id,c.name,p.packages_per_sheet,p.stock,p.price
 from public.gp_products p join public.gp_categories c on c.owner_id=p.owner_id and c.id=p.category_id
 where p.owner_id=public.gp_workspace() and p.active and p.id>p_after order by p.id limit 500
$$;
revoke all on function public.gp_category_change(bigint,text,boolean,bigint),public.gp_sheet_product(bigint,bigint,text,int,numeric,int,int,numeric,text),public.gp_product_action(bigint,text,numeric,int,numeric),public.gp_sheet_catalog(bigint) from public,anon;
grant execute on function public.gp_category_change(bigint,text,boolean,bigint),public.gp_sheet_product(bigint,bigint,text,int,numeric,int,int,numeric,text),public.gp_product_action(bigint,text,numeric,int,numeric),public.gp_sheet_catalog(bigint) to authenticated;

create or replace function public.gp_reverse(p_sale bigint,p_kind text,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare r record; u uuid:=auth.uid();
begin
 if u is null or u is distinct from public.gp_workspace() then raise exception 'Solo administrador'; end if;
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
