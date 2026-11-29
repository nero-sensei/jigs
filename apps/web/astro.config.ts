import preact from "@astrojs/preact";
import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://jigs.fyi",
  integrations: [preact({ compat: true })],
  vite: {
    resolve: {
      noExternal: ["@solana/kit-plugin-wallet", "@solana/react", "@wallet-standard/react"],
    },
  },
});
