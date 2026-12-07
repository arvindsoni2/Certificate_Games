import { defineConfig } from "vite";
import { resolve } from "node:path";

export default defineConfig({
  build: {
    rollupOptions: {
      input: {
        hall: resolve(__dirname, "index.html"),
        saaBreach: resolve(__dirname, "saa-c03/breach/index.html")
      }
    }
  }
});
