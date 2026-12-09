import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Lê apenas as variáveis VITE_* do .env da raiz, sem usar loadEnv() (que
// aplicaria NODE_ENV=development do .env e geraria um build de desenvolvimento).
function readRootViteEnv(rootDir: string): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const file of [".env", ".env.local"]) {
    let content: string;
    try {
      content = readFileSync(resolve(rootDir, file), "utf8");
    } catch {
      continue;
    }
    for (const line of content.split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (!match || !match[1].startsWith("VITE_")) continue;
      vars[match[1]] = match[2].replace(/^['"]|['"]$/g, "");
    }
  }
  return vars;
}

export default defineConfig(() => {
  const rootEnv = readRootViteEnv(resolve(__dirname, "../.."));
  const apiUrl =
    process.env.VITE_API_URL ??
    rootEnv.VITE_API_URL ??
    "http://localhost:3333";

  return {
    plugins: [react()],
    define: {
      "import.meta.env.VITE_API_URL": JSON.stringify(apiUrl),
    },
    server: {
      port: 5173,
      host: true,
    },
  };
});
