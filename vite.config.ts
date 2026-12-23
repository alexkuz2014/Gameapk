import { defineConfig } from "vite";

// base: "./" keeps every asset path relative so a Capacitor/WebView wrap can load
// the bundle from file:// or any custom scheme without a web origin.
export default defineConfig({
  base: "./",
  build: {
    target: "es2022",
    assetsInlineLimit: 4096,
    sourcemap: false,
  },
  server: { host: "127.0.0.1", port: 5173 },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
  },
});
