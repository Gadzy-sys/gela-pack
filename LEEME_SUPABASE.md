# Gela Pack — preparación para Supabase

**Estado:** integración preparada, sin proyecto real conectado. No cargues información real hasta terminar las verificaciones indicadas abajo. No se ejecutó la migración contra una instancia de PostgreSQL o Supabase en esta sesión.

## 1. Archivos

- `index.html`: maqueta de prueba offline con datos ficticios. No requiere Supabase, no conserva registros después de recargar.
- `conectado.html`: interfaz preparada para iniciar sesión, leer y registrar datos en Supabase. Se bloquea si no tiene proyecto configurado o conexión; no recurre a datos ficticios.
- `supabase/schema.sql`: migración SQL inicial para un proyecto **nuevo y vacío**. Crea categorías, proveedores, productos, compras, ventas, detalle de venta y movimientos, con políticas de acceso y operaciones atómicas.
- `supabase/config.js`: configuración deliberadamente vacía. Solo admite URL del proyecto y clave publicable (o la clave anon anterior).
- `supabase/adapter.js` y `supabase/connection.js`: mapeo de datos, autenticación y registro mediante el cliente Supabase JS v2.

## 2. Cuando estés en tu laptop

1. Ingresa a https://supabase.com/dashboard y crea un proyecto dedicado a Gela Pack. No compartas la contraseña de la base de datos.
2. Abre SQL Editor en ese proyecto nuevo. Revisa el archivo `supabase/schema.sql` y ejecútalo una sola vez. No ejecutes scripts de una base existente sin revisarlos.
3. En Authentication, crea tu primer usuario con tu correo y contraseña. Para esta primera etapa, se plantea una cuenta propietaria; las filas quedan aisladas por el UID de esa cuenta. Desactiva el registro público de usuarios si solo tú usarás la aplicación.
4. En el panel de conexión del proyecto, copia **Project URL** y **Publishable key** (o **anon** si es un proyecto anterior). Colócalos en `supabase/config.js`. No coloques una clave secreta, `service_role`, contraseña, token o cadena de conexión. La contraseña de inicio de sesión se escribe exclusivamente en la pantalla de acceso.
5. Descomprime este paquete y abre una terminal en la carpeta que contiene `conectado.html`. Si tienes Python 3, ejecuta:

   ```bash
   python -m http.server 8000 --bind 127.0.0.1
   ```

   Abre http://localhost:8000/conectado.html desde el navegador de la laptop. Requiere internet para la autenticación y comunicación con Supabase. El modo conectado no se abre mediante file://.
6. Inicia sesión con tu cuenta creada. Al conectarte por primera vez, el catálogo debe estar vacío. No se importan datos ficticios.

## 3. Qué datos guardaría

- Categorías y productos: el paquete comercializable es la unidad base; cada producto tiene unidades físicas por paquete, stock, mínimo, costo y precio.
- Proveedores: nombre, RUC, teléfono y dirección opcionales según corresponda.
- Compras: cantidad total de paquetes, costo, fecha y proveedor. Suman stock al confirmarse. Como criterio preliminar, el costo del producto se actualiza al último costo de adquisición por paquete; antes de uso real, confirmar si se prefiere costo promedio ponderado.
- Ventas: cliente opcional, varios productos, cantidades, precios históricos, descuento y método de pago. El total se verifica en servidor; si el precio cambió mientras se preparaba la venta, se rechaza para que se consulte otra vez.
- Movimientos: entradas y salidas provenientes de compras y ventas, y ajustes manuales con motivo. No permite stock negativo.
- Los totales de la vista se calculan desde las operaciones guardadas. Las operaciones de stock y sus movimientos ocurren en una misma transacción. La clave de solicitud evita duplicados en reintentos del mismo registro de compra, venta o ajuste.

## 4. Verificación antes de ingresar datos reales

- Abrir el modo conectado sin configurar: debe mostrar que falta la configuración.
- Iniciar sesión; verificar que las tablas estén vacías.
- Crear una categoría y un producto de prueba, precio S/ 5.00, stock inicial 0. Crear proveedor de prueba.
- Registrar una compra de 100 paquetes. Verificar inventario 100 y una entrada vinculada a compra.
- Registrar una venta de 2 paquetes por S/ 9.00 (precio de lista S/ 10.00). Verificar 98 paquetes, descuento S/ 1.00 y una salida vinculada a venta.
- Intentar vender 99 paquetes: debe rechazarse sin cambiar el stock. Probar una venta con dos productos y comprobar que ambas salidas tengan la misma referencia.
- Recargar la página, cerrar sesión e iniciar de nuevo: los registros deben persistir.
- Abrir sesión con un segundo usuario de prueba: no debe poder leer ni modificar los datos del primero. Probar petición sin sesión: lectura y escritura denegadas. Los productos no deben aceptar cambios directos de stock desde el frontend.
- Verificar una compra/venta repetida con el mismo identificador de solicitud; no debe volver a sumar/restar stock.
- Verificar en móvil y laptop los formularios y filtros. Revisar los permisos en el panel de Supabase antes de publicar.
- No mezclar datos de ensayo con producción: realiza las pruebas en proyecto de prueba o elimina el proyecto de prueba después de validar. La migración no trae operaciones de borrado ni datos semilla.
- Antes de iniciar uso real: acordar respaldo/recuperación, política de costos, correcciones/anulaciones y, si habrá distintos trabajadores, un modelo de negocio compartido con roles por persona. Esta revisión es de una cuenta propietaria, no un sistema completo multiusuario.

## 5. Referencias oficiales

- https://supabase.com/docs/guides/getting-started/api-keys
- https://supabase.com/docs/guides/database/secure-data
- https://supabase.com/docs/guides/database/functions
- https://supabase.com/docs/reference/javascript/initializing
- https://supabase.com/docs/reference/javascript/installing

**No se ha configurado ningún proyecto, no se ha creado ninguna cuenta y no se han usado credenciales.**
