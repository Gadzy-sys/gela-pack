# Gela Pack 4

## Instalación y publicación

1. Usa Node 24 o superior y pnpm 11.25.0. Ejecuta `pnpm install --frozen-lockfile`, `pnpm test`, `pnpm build` y `pnpm dev`. Abre http://localhost:5173/gela-pack/. El archivo CMD también inicia Vite. Las guías de maqueta anteriores corresponden a v3.
2. Verifica que la base existente corresponda a supabase/schema.sql. Guarda una copia de la base y prueba en una instancia de ensayo. En una base existente no vuelvas a ejecutar schema.sql. En Supabase SQL Editor, con permisos de propietario, ejecuta una sola vez todo supabase/004.sql, desde begin hasta commit. Requiere Auth y Storage, y que no exista el bucket gp-products. Ante diferencias revisa el error y revierte la transacción pendiente con ROLLBACK antes de reintentar.
3. Los propietarios actuales administran su propio espacio. Para un vendedor crea un usuario nuevo en Auth y ejecuta con permisos de propietario `insert into public.gp_sellers(user_id,owner_id) values ('UUID_VENDEDOR','UUID_PROPIETARIO');` sustituyendo ambos valores. No asignes una cuenta propietaria como vendedor. El vendedor puede consultar todos los datos del negocio, incluidos costos y reportes, y registrar ventas. Las demás escrituras se rechazan en PostgreSQL. Restringe el alta de usuarios en Auth al personal autorizado.
4. La conexión predeterminada usa la clave publicable de supabase/config.js. Para otro entorno configura ambas variables de .env.example en .env.local. Nunca uses claves privadas en VITE_*. Prueba login, permisos, fotos y transacciones con cuentas de ensayo en móvil y escritorio. Comprueba que el propietario vea sus registros previos.
5. Solo tras verificar la migración y las pruebas, selecciona GitHub Actions como origen de Pages, integra codex/gestion en main y publica main. Comprueba el flujo y https://gadzy-sys.github.io/gela-pack/. El flujo publica exclusivamente dist.

## Operación y límites

- Pulsa el nombre del producto para editar, desactivar, adjuntar o ver una foto privada. El contenido del paquete se modifica únicamente sin stock. El precio y el costo también pueden ajustarse en Costos.
- En compras agrega cada línea antes de guardar. Los fardos multiplican cantidades, el costo ingresado corresponde a la línea entera. El promedio ponderado se redondea a céntimos por paquete en cada ingreso. La referencia común usa el primer ID de compra del lote. Los datos anteriores conservan sus importes.
- Desde el detalle de venta se puede anular o devolver la venta completa una vez. Se revierte el ingreso del periodo original y se repone el stock a costo histórico ponderado en la fecha de reversión. No procesa reembolsos bancarios. No hay devoluciones parciales.
- La rotación corresponde a paquetes vendidos en el periodo. CSV exporta la tabla filtrada completa. No se calculan pronósticos. El primer acceso carga el historial en bloques de 500. Las siguientes lecturas traen nuevas filas y controlan el recuento. Catálogos y reversiones se recargan. Para ver operaciones de otro dispositivo actualiza la página.
- Las pruebas locales usan PGlite con Auth y Storage simulados, y jsdom con respuestas HTTP simuladas. No comprueban las políticas reales de Storage ni el diseño en dispositivos físicos.
