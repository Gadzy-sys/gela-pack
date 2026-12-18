/* Data access for Gela Pack. Requires a Supabase JS v2 client with a signed-in user.
   Owner isolation is enforced by database policies and RPCs, not by these JS filters. */
window.createGelaData = function(client){
 const unwrap=async query=>{const {data,error}=await query;if(error)throw new Error(error.message);return data};
 const list=async(table)=>{const rows=[];for(let from=0;;from+=500){const page=await unwrap(client.from(table).select('*').order('id').range(from,from+499));rows.push(...page);if(page.length<500)return rows}};
 const eq=(x)=>x==null?null:Number(x);
 const code=(prefix,id)=>prefix+'-'+String(id).padStart(4,'0');
 const rpc=(name,args)=>unwrap(client.rpc(name,args));
 return {
  async load(){
   const [c,p,s,b,v,details,m]=await Promise.all(['gp_categories','gp_products','gp_suppliers','gp_purchases','gp_sales','gp_sale_items','gp_movements'].map(list));
   return {
    categories:c.map(x=>({id:eq(x.id),name:x.name})),
    products:p.map(x=>({id:eq(x.id),name:x.name,cat:eq(x.category_id),pack:eq(x.units_per_pack),stock:eq(x.stock),min:eq(x.minimum_stock),cost:eq(x.cost),price:eq(x.price)})),
    suppliers:s.map(x=>({id:eq(x.id),name:x.name,ruc:x.ruc||'',phone:x.phone||'',address:x.address||''})),
    purchases:b.reverse().map(x=>({id:code('C',x.id),supplier:eq(x.supplier_id),product:eq(x.product_id),qty:eq(x.quantity),total:eq(x.total),date:x.operation_date,status:'Recibido'})),
    sales:v.reverse().map(x=>({id:code('V',x.id),client:x.client,items:details.filter(y=>y.sale_id===x.id).map(y=>({product:eq(y.product_id),name:y.product_name,qty:eq(y.quantity),price:eq(y.price)})),total:eq(x.total),charged:eq(x.charged),payment:x.payment,date:x.operation_date})),
    movements:m.reverse().map(x=>({product:eq(x.product_id),type:x.movement_type,qty:eq(x.quantity),reason:x.reason,ref:x.purchase_id?code('C',x.purchase_id):x.sale_id?code('V',x.sale_id):'—',date:x.operation_date}))
   }
  },
  category:name=>unwrap(client.from('gp_categories').insert({name})),
  supplier:(name,ruc,phone,address)=>unwrap(client.from('gp_suppliers').insert({name,ruc:ruc||null,phone:phone||null,address:address||null})),
  product:(p)=>rpc('gp_create_product',{p_category:p.cat,p_name:p.name,p_pack:p.pack,p_stock:p.stock,p_minimum:p.min,p_cost:p.cost,p_price:p.price}),
  purchase:(p,request)=>rpc('gp_register_purchase',{p_supplier:p.supplier,p_product:p.product,p_qty:p.qty,p_total:p.total,p_date:p.date,p_request:request}),
  sale:(s,request)=>rpc('gp_register_sale',{p_client:s.client,p_payment:s.payment,p_charged:s.charged,p_expected_total:s.total,p_items:s.items.map(x=>({product_id:x.product,quantity:x.qty})),p_request:request}),
  movement:(m,request)=>rpc('gp_adjust_stock',{p_product:m.product,p_type:m.type,p_qty:m.qty,p_reason:m.reason,p_date:m.date,p_request:request}),
  prices:(id,cost,price)=>rpc('gp_set_prices',{p_product:id,p_cost:cost,p_price:price})
 };
};
