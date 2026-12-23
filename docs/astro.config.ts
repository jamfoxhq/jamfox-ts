// The browser client's reference, made with the Jamfox docs kit. It is a version of the product
// `client`, built at its release's tag, v<version> for the version the root package.json names:
//
//   npx astro build --base /client/v0.2.0
import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";
import jamfoxDocs from "jamfox-docs-kit";

export default defineConfig({
  site: "https://docs.jamfox.com",
  integrations: [
    starlight({
      title: "Jamfox browser client",
      description:
        "The reference of client.js, the script a Jamfox game's page loads from /_jamfox/client.js " +
        "to join its world, open stubs to actors, send commands and receive messages; and of " +
        "client.d.ts, its TypeScript declarations.",
      sidebar: [
        { label: "Start", items: [{ slug: "index", label: "Overview" }] },
        {
          label: "Using the client",
          items: ["joining", "stubs", "sending", "receiving", "values", "connection-and-endings"],
        },
        { label: "Reference", items: ["types", "api"] },
      ],
      plugins: [jamfoxDocs({ product: "client" })],
    }),
  ],
});
