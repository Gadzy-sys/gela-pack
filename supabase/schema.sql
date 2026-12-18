-- Gela Pack. Initial migration for a NEW Supabase project.
-- Run once as project owner in SQL Editor. No example data inserted.
-- Auth.uid() is the owner of each record. One account initially; devices use the same login.
begin;
create table public.gp_categories (
 id bigint generated always as identity primary key,
 owner_id uuid not null default auth.uid() references auth.users(id) on delete restrict,
 name text not null check (length(trim(name)) between 1 and 80),
 unique(owner_id,id)
);
create unique index gp_categories_name_uq on public.gp_categories(owner_id,lower(trim(name)));
create table public.gp_suppliers (
 id bigint generated always as identity primary key,
 owner_id uuid not null default auth.uid() references auth.users(id) on delete restrict,
 name text not null check(length(trim(name)) between 1 and 100),
 ruc text check(ruc is null or ruc ~ '^[0-9]{11}$'), phone text, address text,
 unique(owner_id,id)
);
create unique index gp_supplier_name_uq on public.gp_suppliers(owner_id,lower(trim(name)));
create unique index gp_supplier_ruc_uq on public.gp_suppliers(owner_id,ruc) where ruc is not null;
create table public.gp_products (
 id bigint generated always as identity primary key,
 owner_id uuid not null references auth.users(id) on delete restrict,
 category_id bigint not null,
 name text not null check(length(trim(name)) between 1 and 100),
 units_per_pack integer not null check(units_per_pack>0),
 stock integer not null default 0 check(stock>=0),
 minimum_stock integer not null default 10 check(minimum_stock>=0),
 cost numeric(14,2) not null check(cost>=0),
 price numeric(14,2) not null check(price>=0),
 unique(owner_id,id),
 foreign key(owner_id,category_id) references public.gp_categories(owner_id,id)
);
create unique index gp_product_name_uq on public.gp_products(owner_id,category_id,lower(trim(name)));
create table public.gp_purchases (
 id bigint generated always as identity primary key,
 owner_id uuid not null references auth.users(id) on delete restrict,
 supplier_id bigint not null,
 product_id bigint not null,
 quantity integer not null check(quantity>0),
 total numeric(14,2) not null check(total>=0),
 operation_date date not null,
 request_id uuid not null, created_at timestamptz not null default now(),
 unique(owner_id,id),unique(owner_id,request_id),
 foreign key(owner_id,supplier_id) references public.gp_suppliers(owner_id,id),
 foreign key(owner_id,product_id) references public.gp_products(owner_id,id)
);
create table public.gp_sales (
 id bigint generated always as identity primary key,
 owner_id uuid not null references auth.users(id) on delete restrict,
 client text, payment text not null check(payment in ('Efectivo','Yape','Plin','Transferencia','Tarjeta','Otro')),
 total numeric(14,2) not null check(total>=0),
 charged numeric(14,2) not null check(charged between 0 and total),
 discount numeric(14,2) generated always as (total-charged) stored,
 operation_date date not null,
 request_id uuid not null, created_at timestamptz not null default now(),
 unique(owner_id,id),unique(owner_id,request_id)
);
create table public.gp_sale_items (
 id bigint generated always as identity primary key,
 owner_id uuid not null references auth.users(id) on delete restrict,
 sale_id bigint not null, product_id bigint not null,
 product_name text not null, quantity integer not null check(quantity>0),
 price numeric(14,2) not null check(price>=0),
 cost_at_sale numeric(14,2) not null check(cost_at_sale>=0),
 subtotal numeric(14,2) generated always as (quantity*price) stored,
 unique(owner_id,sale_id,product_id),
 foreign key(owner_id,sale_id) references public.gp_sales(owner_id,id),
 foreign key(owner_id,product_id) references public.gp_products(owner_id,id)
);
create table public.gp_movements (
 id bigint generated always as identity primary key,
 owner_id uuid not null references auth.users(id) on delete restrict,
 product_id bigint not null,
 movement_type text not null check(movement_type in ('Entrada','Salida')),
 quantity integer not null check(quantity>0), reason text not null,
 purchase_id bigint, sale_id bigint, request_id uuid,
 operation_date date not null, created_at timestamptz not null default now(),
 foreign key(owner_id,product_id) references public.gp_products(owner_id,id),
 foreign key(owner_id,purchase_id) references public.gp_purchases(owner_id,id),
 foreign key(owner_id,sale_id) references public.gp_sales(owner_id,id),
 check(purchase_id is null or sale_id is null),
 unique(owner_id,request_id)
);
create index gp_purchases_owner_date on public.gp_purchases(owner_id,operation_date desc);
create index gp_sales_owner_date on public.gp_sales(owner_id,operation_date desc);
create index gp_movements_owner_date on public.gp_movements(owner_id,operation_date desc);
create index gp_movements_owner_product on public.gp_movements(owner_id,product_id);
-- Owner-scoped SELECT. Anonymous users cannot read or write business data.
do $$
declare t text;
begin
 foreach t in array array['gp_categories','gp_suppliers','gp_products','gp_purchases','gp_sales','gp_sale_items','gp_movements'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on table public.%I from public, anon, authenticated',t);
  execute format('grant select on table public.%I to authenticated',t);
  execute format('create policy owner_read on public.%I for select to authenticated using (owner_id = (select auth.uid()))',t);
 end loop;
end $$;
grant insert(name) on public.gp_categories to authenticated;
grant insert(name,ruc,phone,address) on public.gp_suppliers to authenticated;
create policy owner_category_insert on public.gp_categories for insert to authenticated with check(owner_id=(select auth.uid()));
create policy owner_supplier_insert on public.gp_suppliers for insert to authenticated with check(owner_id=(select auth.uid()));

-- Mutations that change stock run entirely inside PostgreSQL transactions.
-- Definer functions use a fixed empty search_path and validate auth.uid() and ownership.
create function public.gp_create_product(p_category bigint,p_name text,p_pack integer,p_stock integer,p_minimum integer,p_cost numeric,p_price numeric)
returns bigint language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); pid bigint;
begin
 if u is null then raise exception 'Inicia sesión'; end if;
 if p_stock is null or p_stock<0 then raise exception 'Stock inicial no válido'; end if;
 insert into public.gp_products(owner_id,category_id,name,units_per_pack,stock,minimum_stock,cost,price)
 values(u,p_category,trim(p_name),p_pack,p_stock,p_minimum,p_cost,p_price) returning id into pid;
 if p_stock>0 then
  insert into public.gp_movements(owner_id,product_id,movement_type,quantity,reason,operation_date)
  values(u,pid,'Entrada',p_stock,'Stock inicial',(now() at time zone 'America/Lima')::date);
 end if;
 return pid;
end $$;
create function public.gp_register_purchase(p_supplier bigint,p_product bigint,p_qty integer,p_total numeric,p_date date,p_request uuid)
returns bigint language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); pid bigint;
begin
 if u is null then raise exception 'Inicia sesión'; end if;
 if p_qty is null or p_qty<1 or p_total is null or p_total<0 or p_date is null or p_request is null then raise exception 'Datos de compra no válidos'; end if;
 select id into pid from public.gp_purchases where owner_id=u and request_id=p_request;
 if found then return pid; end if;
 -- Lock the affected product and verify it belongs to this account.
 perform id from public.gp_products where owner_id=u and id=p_product for update;
 if not found then raise exception 'Producto no disponible'; end if;
 -- A concurrent retry with the same request returns the original ID, never adds stock twice.
 insert into public.gp_purchases(owner_id,supplier_id,product_id,quantity,total,operation_date,request_id)
 values(u,p_supplier,p_product,p_qty,p_total,p_date,p_request)
 on conflict(owner_id,request_id) do nothing returning id into pid;
 if pid is null then select id into pid from public.gp_purchases where owner_id=u and request_id=p_request; return pid; end if;
 update public.gp_products set stock=stock+p_qty,cost=round(round(p_total,2)/p_qty,2) where owner_id=u and id=p_product;
 insert into public.gp_movements(owner_id,product_id,movement_type,quantity,reason,purchase_id,operation_date)
 values(u,p_product,'Entrada',p_qty,'Compra',pid,p_date);
 return pid;
end $$;

create function public.gp_register_sale(p_client text,p_payment text,p_charged numeric,p_expected_total numeric,p_items jsonb,p_request uuid)
returns bigint language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); sid bigint; line record; pr record; total_value numeric(14,2):=0; d date:=(now() at time zone 'America/Lima')::date;
begin
 if u is null then raise exception 'Inicia sesión'; end if;
 if p_request is null or p_charged is null or p_charged<0 or jsonb_typeof(p_items) is distinct from 'array' then raise exception 'Datos de venta no válidos'; end if;
 if jsonb_array_length(p_items)<1 or jsonb_array_length(p_items)>200 then raise exception 'Agrega entre 1 y 200 productos'; end if;
 if exists(select 1 from jsonb_to_recordset(p_items) as j(product_id bigint,quantity integer) where product_id is null or quantity is null or quantity<1) then raise exception 'Cantidad o producto no válido'; end if;
 if exists(select 1 from jsonb_to_recordset(p_items) as j(product_id bigint,quantity integer) group by product_id having count(*)>1) then raise exception 'No repitas productos en la venta'; end if;
 select id into sid from public.gp_sales where owner_id=u and request_id=p_request;
 if found then return sid; end if;
 -- Lock products in ID order to prevent simultaneous sales overselling stock.
 for line in select * from jsonb_to_recordset(p_items) as j(product_id bigint,quantity integer) order by product_id loop
  select id,stock,price,cost into pr from public.gp_products where owner_id=u and id=line.product_id for update;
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
 insert into public.gp_sales(owner_id,client,payment,total,charged,operation_date,request_id)
 values(u,nullif(trim(p_client),''),p_payment,total_value,p_charged,d,p_request)
 on conflict(owner_id,request_id) do nothing returning id into sid;
 if sid is null then select id into sid from public.gp_sales where owner_id=u and request_id=p_request; return sid; end if;
 for line in select * from jsonb_to_recordset(p_items) as j(product_id bigint,quantity integer) order by product_id loop
  select id,name,price,cost into pr from public.gp_products where owner_id=u and id=line.product_id;
  insert into public.gp_sale_items(owner_id,sale_id,product_id,product_name,quantity,price,cost_at_sale)
  values(u,sid,pr.id,pr.name,line.quantity,pr.price,pr.cost);
  update public.gp_products set stock=stock-line.quantity where owner_id=u and id=pr.id;
  insert into public.gp_movements(owner_id,product_id,movement_type,quantity,reason,sale_id,operation_date)
  values(u,pr.id,'Salida',line.quantity,'Venta',sid,d);
 end loop;
 return sid;
end $$;

create function public.gp_adjust_stock(p_product bigint,p_type text,p_qty integer,p_reason text,p_date date,p_request uuid)
returns bigint language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); mid bigint; current_stock integer;
begin
 if u is null then raise exception 'Inicia sesión'; end if;
 if p_type is null or p_type not in ('Entrada','Salida') or p_qty is null or p_qty<1 or nullif(trim(p_reason),'') is null or p_date is null or p_request is null then raise exception 'Movimiento no válido'; end if;
 if p_reason in ('Compra','Venta','Stock inicial') then raise exception 'Utiliza el registro correspondiente'; end if;
 select id into mid from public.gp_movements where owner_id=u and request_id=p_request;
 if found then return mid; end if;
 select stock into current_stock from public.gp_products where owner_id=u and id=p_product for update;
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

create function public.gp_set_prices(p_product bigint,p_cost numeric,p_price numeric)
returns void language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid();
begin
 if u is null then raise exception 'Inicia sesión'; end if;
 update public.gp_products set cost=p_cost,price=p_price where owner_id=u and id=p_product;
 if not found then raise exception 'Producto no disponible'; end if;
end $$;
-- Revoke broad inherited/default execution grants on these exact functions.
revoke all on function public.gp_create_product(bigint,text,integer,integer,integer,numeric,numeric) from public, anon, authenticated;
revoke all on function public.gp_register_purchase(bigint,bigint,integer,numeric,date,uuid) from public, anon, authenticated;
revoke all on function public.gp_register_sale(text,text,numeric,numeric,jsonb,uuid) from public, anon, authenticated;
revoke all on function public.gp_adjust_stock(bigint,text,integer,text,date,uuid) from public, anon, authenticated;
revoke all on function public.gp_set_prices(bigint,numeric,numeric) from public, anon, authenticated;
grant execute on function public.gp_create_product(bigint,text,integer,integer,integer,numeric,numeric) to authenticated;
grant execute on function public.gp_register_purchase(bigint,bigint,integer,numeric,date,uuid) to authenticated;
grant execute on function public.gp_register_sale(text,text,numeric,numeric,jsonb,uuid) to authenticated;
grant execute on function public.gp_adjust_stock(bigint,text,integer,text,date,uuid) to authenticated;
grant execute on function public.gp_set_prices(bigint,numeric,numeric) to authenticated;
commit;
