import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => {
  // Attached server-side by the proxy so the token never reaches the browser bundle.
  const { API_TOKEN } = loadEnv(mode, "../api", "API_TOKEN");
  const headers = API_TOKEN ? { Authorization: `Bearer ${API_TOKEN.trim()}` } : undefined;
  return {
  plugins: [react()],
  server: {
    // Loopback only: this proxy reaches an API that can place orders.
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": { target: "http://127.0.0.1:8080", headers },
      "/health": "http://127.0.0.1:8080",
      "/ws": {
        target: "ws://127.0.0.1:8080",
        ws: true,
        headers,
      },
    },
  },
  };
});
