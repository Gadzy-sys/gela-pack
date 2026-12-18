-- Gela Pack 004. Aplicar una vez sobre schema.sql, nunca sobre otra versión de 004.
begin;
lock table public.gp_categories, public.gp_suppliers, public.gp_products, public.gp_purchases, public.gp_sales, public.gp_sale_items, public.gp_movements in access exclusive mode;
-- En el esquema original los propietarios son los únicos administradores.
create table public.gp_admins(user_id uuid primary key references auth.users);
insert into public.gp_admins select owner_id from public.gp_categories union select owner_id from public.gp_suppliers;
create table public.gp_sellers(
 user_id uuid primary key references auth.users,
 owner_id uuid not null references public.gp_admins(user_id),
 max_discount numeric(5,2) not null default 0 check(max_discount between 0 and 100),
 check(user_id<>owner_id));
create index gp_sellers_by_owner on public.gp_sellers(owner_id);
create table public.gp_exceptions(
 request_id uuid primary key, owner_id uuid not null references public.gp_admins,
 seller uuid not null references public.gp_sellers,
 items jsonb not null, total numeric(14,2) not null, charged numeric(14,2) not null,
 approved_at timestamptz not null default now(), used_sale bigint unique references public.gp_sales,
 check(charged between 0 and total));
alter table public.gp_admins enable row level security;
alter table public.gp_sellers enable row level security;
alter table public.gp_exceptions enable row level security;
revoke all on public.gp_admins,public.gp_sellers,public.gp_exceptions from public,anon,authenticated;

create function public.gp_workspace() returns uuid stable language sql security definer set search_path='' as $$
 select coalesce((select owner_id from public.gp_sellers where user_id=auth.uid()),
 (select user_id from public.gp_admins where user_id=auth.uid()))
$$;
create function public.gp_profile() returns jsonb stable language sql security definer set search_path='' as $$
 select case when public.gp_workspace()=auth.uid() then jsonb_build_object('role','admin')
 else (select jsonb_build_object('role','seller','limit',max_discount,'id',user_id) from public.gp_sellers where user_id=auth.uid()) end
$$;
create function public.gp_assign(p_user uuid,p_limit numeric default 0) returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or auth.uid() is distinct from public.gp_workspace() or exists(select from public.gp_admins where user_id=p_user)
 then raise exception 'Asignación no permitida'; end if;
 insert into public.gp_sellers(user_id,owner_id,max_discount) values(p_user,auth.uid(),p_limit)
 on conflict(user_id) do update set max_discount=excluded.max_discount where gp_sellers.owner_id=auth.uid();
 if not found then raise exception 'Asignación no permitida'; end if;
end $$;
create function public.gp_approve(p_request uuid,p_user uuid,p_items jsonb,p_total numeric,p_charged numeric)
returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or auth.uid() is distinct from public.gp_workspace()
 or not exists(select from public.gp_sellers where user_id=p_user and owner_id=auth.uid())
 then raise exception 'Solo administrador'; end if;
 insert into public.gp_exceptions(request_id,owner_id,seller,items,total,charged)
 values(p_request,auth.uid(),p_user,p_items,p_total,p_charged);
end $$;

-- Mantener la lectura original por propietario y exigir además rol administrativo.
do $$
declare t text;
begin
 foreach t in array array['gp_categories','gp_products','gp_suppliers','gp_purchases','gp_sales','gp_sale_items','gp_movements'] loop
 execute format('alter policy owner_read on public.%I using (owner_id=(select auth.uid()) and owner_id=(select public.gp_workspace()))',t);
 end loop;
end $$;
alter table public.gp_products alter column cost type numeric(18,6);
alter table public.gp_sale_items alter column cost_at_sale type numeric(18,6),
 add column pack_at_sale integer check(pack_at_sale>0);
-- En schema.sql ninguna RPC permitía cambiar las unidades por paquete.
update public.gp_sale_items i set pack_at_sale=p.units_per_pack from public.gp_products p
 where p.owner_id=i.owner_id and p.id=i.product_id;
alter table public.gp_sale_items alter column pack_at_sale set not null;
alter policy owner_category_insert on public.gp_categories with check(owner_id=auth.uid() and owner_id=public.gp_workspace());
alter policy owner_supplier_insert on public.gp_suppliers with check(owner_id=auth.uid() and owner_id=public.gp_workspace());
alter table public.gp_products add column active boolean not null default true,add column photo text;
create function public.gp_catalog(p_after bigint default 0)
returns table(id bigint,name text,category_id bigint,category text,units_per_pack int,stock int,price numeric)
stable language sql security definer set search_path='' as $$
 select p.id,p.name,p.category_id,c.name,p.units_per_pack,p.stock,p.price
 from public.gp_products p join public.gp_categories c on c.owner_id=p.owner_id and c.id=p.category_id
 where p.owner_id=public.gp_workspace() and p.active and p.id>p_after order by p.id limit 500
$$;
alter table public.gp_purchases add column batch_id uuid;
alter table public.gp_sales add column sold_by uuid;
alter table public.gp_sales alter column sold_by set default auth.uid();
create table public.gp_reversals(
 sale_id bigint primary key,owner_id uuid not null, actor uuid not null,
 reason text not null check(length(trim(reason))>0),kind text not null check(kind in ('Anulación','Devolución')),
 created_at timestamptz default now(),foreign key(owner_id,sale_id) references public.gp_sales(owner_id,id));
alter table public.gp_reversals enable row level security;
revoke all on public.gp_reversals from public,anon,authenticated;
grant select on public.gp_reversals to authenticated;
create policy workspace_read on public.gp_reversals for select to authenticated using(owner_id=(select auth.uid()) and owner_id=(select public.gp_workspace()));

create function public.gp_edit(p_id bigint,p_category bigint,p_name text,p_pack int,p_minimum int,p_price numeric,p_active boolean,p_photo text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or auth.uid() is distinct from public.gp_workspace() or (p_photo is not null and split_part(p_photo,'/',1)<>auth.uid()::text) then raise exception 'Sin permiso'; end if;
 if p_price='NaN'::numeric then raise exception 'Importe inválido'; end if;
 update public.gp_products set category_id=p_category,name=trim(p_name),units_per_pack=p_pack,minimum_stock=p_minimum,price=p_price,active=p_active,photo=p_photo
 where owner_id=auth.uid() and id=p_id and (stock=0 or units_per_pack=p_pack);
 if not found then raise exception 'Comprueba el producto. Solo puedes cambiar el contenido sin existencias'; end if;
end $$;
create function public.gp_batch(p_supplier bigint,p_date date,p_request uuid,p_lines jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare r record; pid bigint;
begin
 if auth.uid() is null or auth.uid() is distinct from public.gp_workspace() or p_request is null or jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) not between 1 and 200 then raise exception 'Compra no válida'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 if exists(select from public.gp_purchases where owner_id=auth.uid() and batch_id=p_request) then return p_request; end if;
 for r in select * from jsonb_to_recordset(p_lines) as j(product bigint,qty int,total numeric) order by product loop
 pid:=public.gp_register_purchase(p_supplier,r.product,r.qty,r.total,p_date,gen_random_uuid());
 update public.gp_purchases set batch_id=p_request where id=pid;
 end loop;
 return p_request;
end $$;
create index gp_batch_idx on public.gp_purchases(owner_id,batch_id);
create function public.gp_reverse(p_sale bigint,p_kind text,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare r record; u uuid:=auth.uid();
begin
 if u is null or u is distinct from public.gp_workspace() then raise exception 'Solo administrador'; end if;
 insert into public.gp_reversals(sale_id,owner_id,actor,reason,kind) values(p_sale,u,u,p_reason,p_kind);
 for r in select * from public.gp_sale_items where owner_id=u and sale_id=p_sale order by product_id loop
 perform 1 from public.gp_products where owner_id=u and id=r.product_id and units_per_pack=r.pack_at_sale for update;
 if not found then raise exception 'Presentación diferente a la venta original'; end if;
 update public.gp_products set cost=round((stock*cost+r.quantity*r.cost_at_sale)/(stock+r.quantity),6),stock=stock+r.quantity where owner_id=u and id=r.product_id;
 insert into public.gp_movements(owner_id,product_id,movement_type,quantity,reason,sale_id,operation_date)
 values(u,r.product_id,'Entrada',r.quantity,p_kind||' · '||p_reason,p_sale,(now() at time zone 'America/Lima')::date);
 end loop;
end $$;
create or replace function public.gp_create_product(p_category bigint,p_name text,p_pack integer,p_stock integer,p_minimum integer,p_cost numeric,p_price numeric)
returns bigint language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); pid bigint;
begin
 if u is null or u is distinct from public.gp_workspace() then raise exception 'Inicia sesión'; end if;
 if p_cost='NaN'::numeric or p_price='NaN'::numeric then raise exception 'Importe inválido'; end if;
 if p_stock is null or p_stock<0 then raise exception 'Stock inicial no válido'; end if;
 insert into public.gp_products(owner_id,category_id,name,units_per_pack,stock,minimum_stock,cost,price)
 values(u,p_category,trim(p_name),p_pack,p_stock,p_minimum,p_cost,p_price) returning id into pid;
 if p_stock>0 then
  insert into public.gp_movements(owner_id,product_id,movement_type,quantity,reason,operation_date)
  values(u,pid,'Entrada',p_stock,'Stock inicial',(now() at time zone 'America/Lima')::date);
 end if;
 return pid;
end $$;
create or replace function public.gp_register_purchase(p_supplier bigint,p_product bigint,p_qty integer,p_total numeric,p_date date,p_request uuid)
returns bigint language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); pid bigint;
begin
 if u is null or u is distinct from public.gp_workspace() then raise exception 'Inicia sesión'; end if;
 if p_qty is null or p_qty<1 or p_total is null or p_total='NaN'::numeric or p_total<0 or p_date is null or p_request is null then raise exception 'Datos de compra no válidos'; end if;
 select id into pid from public.gp_purchases where owner_id=u and request_id=p_request;
 if found then return pid; end if;
 -- Lock the affected product and verify it belongs to this account.
 perform id from public.gp_products where owner_id=u and id=p_product and active for update;
 if not found then raise exception 'Producto no disponible'; end if;
 -- A concurrent retry with the same request returns the original ID, never adds stock twice.
 insert into public.gp_purchases(owner_id,supplier_id,product_id,quantity,total,operation_date,request_id)
 values(u,p_supplier,p_product,p_qty,p_total,p_date,p_request)
 on conflict(owner_id,request_id) do nothing returning id into pid;
 if pid is null then select id into pid from public.gp_purchases where owner_id=u and request_id=p_request; return pid; end if;
 update public.gp_products set stock=stock+p_qty,cost=round((stock*cost+round(p_total,2))/(stock+p_qty),6) where owner_id=u and id=p_product;
 insert into public.gp_movements(owner_id,product_id,movement_type,quantity,reason,purchase_id,operation_date)
 values(u,p_product,'Entrada',p_qty,'Compra',pid,p_date);
 return pid;
end $$;

create or replace function public.gp_register_sale(p_client text,p_payment text,p_charged numeric,p_expected_total numeric,p_items jsonb,p_request uuid)
returns bigint language plpgsql security definer set search_path='' as $$
declare u uuid:=public.gp_workspace(); lim numeric; approved boolean:=false; sid bigint; line record; pr record; total_value numeric(14,2):=0; d date:=(now() at time zone 'America/Lima')::date;
begin
 if u is null or auth.uid() is null then raise exception 'Inicia sesión'; end if;
 if p_request is null or p_charged is null or p_charged<0 or jsonb_typeof(p_items) is distinct from 'array' then raise exception 'Datos de venta no válidos'; end if;
 if jsonb_array_length(p_items)<1 or jsonb_array_length(p_items)>200 then raise exception 'Agrega entre 1 y 200 productos'; end if;
 if exists(select 1 from jsonb_to_recordset(p_items) as j(product_id bigint,quantity integer) where product_id is null or quantity is null or quantity<1) then raise exception 'Cantidad o producto no válido'; end if;
 if exists(select 1 from jsonb_to_recordset(p_items) as j(product_id bigint,quantity integer) group by product_id having count(*)>1) then raise exception 'No repitas productos en la venta'; end if;
 if p_charged='NaN'::numeric then raise exception 'Operación no permitida'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_request::text,1));
 if u<>auth.uid() then
  select max_discount into lim from public.gp_sellers where user_id=auth.uid() and owner_id=u for share;
  if not found then raise exception 'Sin permiso'; end if;
 end if;
 select id into sid from public.gp_sales where owner_id=u and request_id=p_request;
 if found then
  if not exists(select from public.gp_sales where id=sid and coalesce(sold_by,owner_id)=auth.uid() and charged=round(p_charged,2) and total=round(p_expected_total,2) and payment=p_payment and client is not distinct from nullif(trim(p_client),''))
  or (select jsonb_agg(jsonb_build_object('product_id',product_id,'quantity',quantity) order by product_id) from public.gp_sale_items where sale_id=sid) is distinct from
  (select jsonb_agg(x order by (x->>'product_id')::bigint) from jsonb_array_elements(p_items) x)
  then raise exception 'Solicitud ya utilizada'; end if;
  return sid;
 end if;
 -- Lock products in ID order to prevent simultaneous sales overselling stock.
 for line in select * from jsonb_to_recordset(p_items) as j(product_id bigint,quantity integer) order by product_id loop
  select id,stock,price,cost into pr from public.gp_products where owner_id=u and id=line.product_id and active for update;
  if not found then raise exception 'Producto no disponible'; end if;
  if pr.stock<line.quantity then
   select id into sid from public.gp_sales where owner_id=u and request_id=p_request;
   if found then return sid; end if;
   raise exception 'Stock insuficiente';
  end if;
  total_value:=total_value+pr.price*line.quantity;
 end loop;
 -- Read price from database; never trust a price supplied by the browser.
 if p_expected_total is null or round(p_expected_total,2)<>total_value then raise exception 'Los precios cambiaron. Actualiza la lista antes de registrar la venta'; end if;
 if round(p_charged,2)>total_value then raise exception 'El importe cobrado excede el total'; end if;
 if u<>auth.uid() and (total_value-round(p_charged,2))*100>total_value*lim then
  perform 1 from public.gp_exceptions where request_id=p_request and owner_id=u and seller=auth.uid()
   and items=p_items and total=total_value and charged=round(p_charged,2) and used_sale is null
   and approved_at>clock_timestamp()-interval '15 minutes' for update;
  if not found then raise exception 'Descuento superior al límite. Solicita autorización administrativa.'; end if;
  approved:=true;
 end if;
 insert into public.gp_sales(owner_id,client,payment,total,charged,operation_date,request_id)
 values(u,nullif(trim(p_client),''),p_payment,total_value,p_charged,d,p_request)
 on conflict(owner_id,request_id) do nothing returning id into sid;
 if sid is null then select id into sid from public.gp_sales where owner_id=u and request_id=p_request; return sid; end if;
 for line in select * from jsonb_to_recordset(p_items) as j(product_id bigint,quantity integer) order by product_id loop
  select id,name,price,cost,units_per_pack into pr from public.gp_products where owner_id=u and id=line.product_id;
  insert into public.gp_sale_items(owner_id,sale_id,product_id,product_name,quantity,price,cost_at_sale,pack_at_sale)
  values(u,sid,pr.id,pr.name,line.quantity,pr.price,pr.cost,pr.units_per_pack);
  update public.gp_products set stock=stock-line.quantity where owner_id=u and id=pr.id;
  insert into public.gp_movements(owner_id,product_id,movement_type,quantity,reason,sale_id,operation_date)
  values(u,pr.id,'Salida',line.quantity,'Venta',sid,d);
 end loop;
 if approved then update public.gp_exceptions set used_sale=sid where request_id=p_request; end if;
 return sid;
end $$;

create or replace function public.gp_adjust_stock(p_product bigint,p_type text,p_qty integer,p_reason text,p_date date,p_request uuid)
returns bigint language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); mid bigint; current_stock integer;
begin
 if u is null or u is distinct from public.gp_workspace() then raise exception 'Inicia sesión'; end if;
 if p_type is null or p_type not in ('Entrada','Salida') or p_qty is null or p_qty<1 or nullif(trim(p_reason),'') is null or p_date is null or p_request is null then raise exception 'Movimiento no válido'; end if;
 if p_reason in ('Compra','Venta','Stock inicial') then raise exception 'Utiliza el registro correspondiente'; end if;
 select id into mid from public.gp_movements where owner_id=u and request_id=p_request;
 if found then return mid; end if;
 select stock into current_stock from public.gp_products where owner_id=u and id=p_product and active for update;
 if not found then raise exception 'Producto no disponible'; end if;
 select id into mid from public.gp_movements where owner_id=u and request_id=p_request;
 if found then return mid; end if;
 if p_type='Salida' and current_stock<p_qty then raise exception 'Stock insuficiente'; end if;
 insert into public.gp_movements(owner_id,product_id,movement_type,quantity,reason,operation_date,request_id)
 values(u,p_product,p_type,p_qty,p_reason,p_date,p_request)
 on conflict(owner_id,request_id) do nothing returning id into mid;
 if mid is null then select id into mid from public.gp_movements where owner_id=u and request_id=p_request; return mid; end if;
 update public.gp_products set stock=stock+case when p_type='Entrada' then p_qty else -p_qty end where owner_id=u and id=p_product;
 return mid;
end $$;

create or replace function public.gp_set_prices(p_product bigint,p_cost numeric,p_price numeric)
returns void language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid();
begin
 if u is null or u is distinct from public.gp_workspace() then raise exception 'Inicia sesión'; end if;
 if p_cost='NaN'::numeric or p_price='NaN'::numeric then raise exception 'Importe inválido'; end if;
 update public.gp_products set cost=p_cost,price=p_price where owner_id=u and id=p_product;
 if not found then raise exception 'Producto no disponible'; end if;
end $$;

do $$
declare f regprocedure;
begin
 for f in select oid::regprocedure from pg_proc where pronamespace='public'::regnamespace and proname in ('gp_approve','gp_assign','gp_catalog','gp_profile','gp_edit','gp_batch','gp_reverse','gp_workspace') loop
 execute format('revoke all on function %s from public,anon',f);
 execute format('grant execute on function %s to authenticated',f);
 end loop;
end $$;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('gp-products','gp-products',false,5242880,array['image/jpeg','image/png','image/webp']);
create policy gp_photos_read on storage.objects for select to authenticated using(bucket_id='gp-products' and split_part(name,'/',1)=public.gp_workspace()::text);
create policy gp_photos_insert on storage.objects for insert to authenticated with check(bucket_id='gp-products' and split_part(name,'/',1)=auth.uid()::text and auth.uid()=public.gp_workspace());
commit;
