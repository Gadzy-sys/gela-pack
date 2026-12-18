/* Connected preview: uses the same UI but never calls the offline mutation handlers.
   Requires schema.sql, Auth user, URL, publishable key, and an HTTP(S) origin.
   No connection is considered active until authenticated DB queries succeed. */
(async function(){
 const gate=$('#connection-gate'),status=$('#connection-status'),login=$('#login-form'),retry=$('#retry-connection');
 const config=window.GELA_SUPABASE||{};
 const clear=()=>{cats.length=products.length=suppliers.length=purchases.length=sales.length=0;movements=[];cart=[]};
 clear();
 function block(message,canLogin=false,canRetry=false){document.body.classList.add('connection-pending');gate.hidden=false;status.textContent=message;login.hidden=!canLogin;retry.hidden=!canRetry}
 function unblock(){gate.hidden=true;document.body.classList.remove('connection-pending');$('#live-status').textContent='Conectado'}
 if(!config.url||!config.publishableKey){block('Falta configurar la URL de tu proyecto y la clave publicable en supabase/config.js. Todavía no está conectado.');return}
 if(/^sb_secret_/i.test(config.publishableKey)){block('No utilices una clave secreta en la aplicación. Usa la clave publicable.');return}
 // Also reject legacy service_role key (JWT role check); never attempt to use it.
 if(config.publishableKey.split('.').length===3){try{let jwt=JSON.parse(atob(config.publishableKey.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')));if(jwt.role!=='anon'){block('La clave debe ser publicable o anon. No uses service_role.');return}}catch{block('La clave no tiene un formato válido.');return}}
 if(!window.supabase){block('No se pudo cargar el cliente de Supabase. Revisa tu conexión.',false,true);retry.onclick=()=>location.reload();return}
 if(location.protocol==='file:'){block('Abre este modo desde un servidor local (consulta LEEME_SUPABASE.md), no directamente como archivo.');return}
 let client;try{client=window.supabase.createClient(config.url,config.publishableKey)}catch(e){block('Configuración no válida: '+e.message);return}
 const db=createGelaData(client);let loading=false,requestId=null;
 const replace=(arr,values)=>arr.splice(0,arr.length,...values);
 async function sync(){const data=await db.load();replace(cats,data.categories);replace(products,data.products);replace(suppliers,data.suppliers);replace(purchases,data.purchases);replace(sales,data.sales);movements=data.movements;route()}
 async function start(){try{const {data,error}=await client.auth.getSession();if(error)throw error;if(!data.session){block('Inicia sesión con el usuario que has creado en Supabase Auth.',true);return}await sync();unblock()}catch(e){block('No se pudo leer la base de datos: '+e.message,false,true)}}
 retry.onclick=start;
 login.onsubmit=async e=>{e.preventDefault();const b=login.querySelector('button');b.disabled=true;try{const {error}=await client.auth.signInWithPassword({email:val('login-email'),password:$('#login-password').value});$('#login-password').value='';if(error)throw error;await start()}catch(e){block('No se pudo iniciar sesión: '+e.message,true)}finally{b.disabled=false}};
 $('#logout').onclick=async()=>{if(loading)return;block('Cerrando sesión…');const {error}=await client.auth.signOut();if(error){block('No se pudo cerrar sesión. Cierra la pestaña y vuelve a intentarlo.',false,true);return}clear();block('Sesión cerrada.',true)};
 client.auth.onAuthStateChange((event)=>{if(event==='SIGNED_OUT'){clear();block('Sesión cerrada. Inicia sesión nuevamente.',true)}});
 // Every dialog opens with a fresh idempotency ID. Retries of the same operation use the same ID.
 const offlineOpen=openForm;
 openForm=function(...args){if(!dlg.open)requestId=crypto.randomUUID();offlineOpen(...args);$('#dialog .dialog-info').textContent=args[3]===''?'Detalle registrado en Supabase.':'Operación real. Verifica los datos antes de confirmar.'};
 form.onsubmit=async e=>{
  e.preventDefault();if(loading)return;
  if(dialogType==='detail'){dlg.close();return}
  if(dialogType==='report'){const start=val('r-start'),end=val('r-end');if(start>end)return invalid('Revisa el rango de fechas.');reportRange={start,end};refresh('Periodo aplicado.');return}
  const btn=$('#save-dialog');loading=true;btn.disabled=true;
  let committed=false;
  try{
   switch(dialogType){
    case 'category':await db.category(val('cat-name'));break;
    case 'supplier':await db.supplier(val('s-name'),val('s-ruc'),val('s-phone'),val('s-address'));break;
    case 'product':await db.product({cat:num('p-cat'),name:val('p-name'),pack:num('p-pack'),stock:num('p-stock'),min:num('p-min'),cost:num('p-cost'),price:num('p-price')});break;
    case 'purchase':await db.purchase({supplier:num('purchase-supplier'),product:num('purchase-product'),qty:num('purchase-qty'),total:num('purchase-cost'),date:val('purchase-date')},requestId);break;
    case 'sale':{
     if(val('sale-product')||!cart.length)throw new Error('Agrega los productos a la lista antes de registrar.');
     const charged=num('sale-charged'),total=cartTotal();
     if(!Number.isFinite(charged)||charged<0||charged>total)throw new Error('Importe final no válido.');
     await db.sale({client:val('sale-client')||null,payment:val('sale-payment'),total,charged,items:cart},requestId);break;
    }
    case 'movement':await db.movement({product:num('m-product'),type:val('m-type'),qty:num('m-qty'),reason:val('m-reason')+(val('m-detail')?' · '+val('m-detail'):''),date:val('m-date')},requestId);break;
    case 'cost':await db.prices(num('cost-product'),num('cost-cost'),num('cost-price'));break;
    default:throw new Error('Operación no disponible');
   }
   committed=true;await sync();if(dialogType==='category'){tab='categories';renderTabs();renderTable()}if(dialogType==='supplier'){tab='suppliers';renderTabs();renderTable()}
   dlg.close();toast('Registro guardado en Supabase.');
  }catch(e){
   if(committed){dlg.close();block('La operación fue guardada, pero no se pudo actualizar la vista. No la repitas; vuelve a consultar.',false,true)}
   else invalid('No se confirmó el registro: '+e.message+'. Revisa el historial si se perdió la conexión antes de repetirlo.');
  }finally{loading=false;btn.disabled=false}
 };
 await start();
})();
