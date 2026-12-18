# Gela Pack — instalación local con pnpm

1. Extrae el ZIP en `C:\Zaly Corporation`. El archivo contiene la carpeta `Gela-Pack`.
2. Comprueba que tienes Node.js 20 o superior y pnpm. Si no tienes pnpm, ejecuta `npm install -g pnpm` desde la terminal.
3. Abre PowerShell o CMD en la carpeta del proyecto. Ejecuta:

   ```powershell
   cd "C:\Zaly Corporation\Gela-Pack"
   pnpm install --offline --frozen-lockfile
   pnpm dev
   ```

   También puedes hacer doble clic en `INICIAR-GELA-PACK.cmd`.
4. Abre http://127.0.0.1:5173 en Chrome. Para detener el servidor, presiona Ctrl+C en su terminal.

El servidor usa Node.js y no necesita dependencias de terceros para la maqueta. Solo escucha en tu propio equipo. Conserva el HTML, CSS, JavaScript y los recursos de la versión anterior.

## Dos modos
- http://127.0.0.1:5173/ — maqueta interactiva con datos ficticios. Los registros se reinician al recargar.
- http://127.0.0.1:5173/conectado.html — modo preparado para Supabase. Requiere internet, configuración del proyecto y autenticación. Consulta LEEME_SUPABASE.md para la migración y las verificaciones; para servirlo, usa pnpm dev en vez del servidor Python indicado allí.

No introduzcas datos reales hasta configurar y verificar Supabase. No incluye credenciales ni una base de datos conectada.
