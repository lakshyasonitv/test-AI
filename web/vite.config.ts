import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Express serves the React build from web/dist. In web:dev, API and run-file calls go to Express.
export default defineConfig({
  root: __dirname,
  base: "/",
  plugins: [react()],
  build: { outDir: "dist", emptyOutDir: true, sourcemap: true },
  server: {
    port: 5173,
    proxy: {
      "/api": "http://localhost:3001",
      "/runs": "http://localhost:3001",
      "/style.css": "http://localhost:3001",
      "/theme.css": "http://localhost:3001",
    },
  },
});
