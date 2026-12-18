import { defineConfig, loadEnv } from "vite";
import { cpSync, copyFileSync } from "node:fs";
export default defineConfig(({ mode }) => {
  const { VITE_SUPABASE_PUBLISHABLE_KEY: key } = loadEnv(mode, process.cwd());
  if (key && !/^sb_publishable_[\w-]+$/.test(key))
    throw Error("Se requiere una clave publicable");
  return {
    base: "/gela-pack/",
    plugins: [
      {
        name: "gela-assets",
        apply: "build",
        closeBundle() {
          cpSync("assets", "dist/assets", { recursive: true });
          copyFileSync("dist/index.html", "dist/conectado.html");
        },
      },
    ],
  };
});
