import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { extname, resolve } from 'node:path';

const root = fileURLToPath(new URL('.', import.meta.url));
const port = Number(process.env.PORT || 5173);
const host = '127.0.0.1';
const files = new Set(['/index.html', '/conectado.html', '/app.js', '/styles.css', '/supabase/config.js', '/supabase/adapter.js', '/supabase/connection.js']);
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.webp': 'image/webp' };

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('PORT debe ser un puerto válido.');
  process.exit(1);
}

const server = createServer(async (req, res) => {
  const respond = (status, message, extra = {}) => {
    res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff', ...extra });
    res.end(req.method === 'HEAD' ? undefined : message);
  };
  if (req.method !== 'GET' && req.method !== 'HEAD') return respond(405, 'Método no permitido', { Allow: 'GET, HEAD' });
  let path;
  try { path = new URL(req.url, 'http://localhost').pathname; }
  catch { return respond(400, 'Solicitud inválida'); }
  if (path === '/') path = '/index.html';
  if (!files.has(path) && !/^\/assets\/[a-z0-9-]+\.webp$/.test(path)) return respond(404, 'Archivo no encontrado');
  try {
    const content = await readFile(resolve(root, '.' + path));
    res.writeHead(200, {
      'Content-Type': types[extname(path)],
      'Content-Length': content.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(req.method === 'HEAD' ? undefined : content);
  } catch (error) {
    respond(error.code === 'ENOENT' ? 404 : 500, 'No se pudo abrir el archivo');
  }
});
server.on('error', error => {
  console.error(error.code === 'EADDRINUSE' ? 'El puerto está ocupado. Cierra el otro servidor o cambia PORT.' : error.message);
  process.exit(1);
});
server.listen(port, host, () => {
  console.log('\nGela Pack está disponible en:');
  console.log('  Maqueta:   http://' + host + ':' + port + '/');
  console.log('  Supabase:  http://' + host + ':' + port + '/conectado.html');
  console.log('\nPresiona Ctrl+C para detener el servidor.\n');
});
