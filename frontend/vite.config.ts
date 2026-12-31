import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

function resolveApiUrlFromOrigin(): string | undefined {
  if (process.env.VITE_API_URL?.trim()) return undefined;
  const origin = process.env.VITE_API_ORIGIN?.trim().replace(/\/+$/, "");
  if (!origin) return undefined;
  const withScheme = /^https?:\/\//i.test(origin) ? origin : `https://${origin}`;
  return `${withScheme}/api`;
}

const fallbackApiUrl = resolveApiUrlFromOrigin();

export default defineConfig({
  plugins: [react(), tailwindcss()],
  ...(fallbackApiUrl
    ? { define: { "import.meta.env.VITE_API_URL": JSON.stringify(fallbackApiUrl) } }
    : {}),
});
