import { hostname, networkInterfaces } from "node:os";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import manifestPlugin from "./src/infrastructure/build/atomic-manifest-plugin.cjs";
const { AtomicManifestPlugin } = manifestPlugin;
const require = createRequire(import.meta.url);
const { PHASE_PRODUCTION_BUILD, PHASE_DEVELOPMENT_SERVER } = require('next/constants');

export default async function configure(phase) {
  // Worker dependency tracing is packaging work, never part of dev/HMR or startup.
  let documentFiles = [];
  if (phase === PHASE_PRODUCTION_BUILD) {
    const { nodeFileTrace } = require('next/dist/compiled/@vercel/nft');
    const projectDirectory = fileURLToPath(new URL('.', import.meta.url));
    const trace = await nodeFileTrace(['src/infrastructure/documents/document-worker.cjs'], { base: projectDirectory, processCwd: projectDirectory });
    documentFiles = [...trace.fileList];
  }
/** @type {import("next").NextConfig} */
const nextConfig = {
  output: "standalone",
  outputFileTracingIncludes: {
    "/*": [
      "src/infrastructure/database/*.sql",
      ...documentFiles,
      "src/infrastructure/documents/assets/*",
      "node_modules/pdfkit/js/data/*",
      "node_modules/pdfjs-dist/package.json",
      "node_modules/pdfjs-dist/legacy/build/*.mjs",
      "node_modules/pdfjs-dist/{cmaps,standard_fonts,wasm,iccs}/**/*",
      "node_modules/@napi-rs/canvas*/**/*",
      "node_modules/@earendil-works/pi-*/dist/**/*",
      "node_modules/@earendil-works/pi-*/package.json",
      "node_modules/better-sqlite3/build/Release/*.node",
    ],
  },
  ...(process.env.AI_WORKSPACE_BUILD_DIR ? {distDir:process.env.AI_WORKSPACE_BUILD_DIR} : {}),
  allowedDevOrigins: [
    // Next rejects bare wildcards; **.* matches IPv4 addresses and dotted hosts.
    "**.*",
    hostname(),
    ...Object.values(networkInterfaces()).flatMap(addresses =>
      (addresses ?? []).filter(address => address.family === "IPv6")
        .flatMap(address => [address.address, `[${address.address}]`]),
    ),
    ...(process.env.AI_WORKSPACE_ALLOWED_DEV_ORIGINS ?? "")
      .split(",")
      .map(origin => origin.trim())
      .filter(Boolean),
  ],
  devIndicators: false,
  reactStrictMode: true,
  // Pi loads project-local extensions, credentials and provider modules with
  // Node APIs at runtime. It must remain external to the server bundle.
  serverExternalPackages: ["better-sqlite3", "@earendil-works/pi-coding-agent", "docx", "exceljs", "pdfkit", "pdfjs-dist", "sharp",
    ...(phase === PHASE_DEVELOPMENT_SERVER ? ["@earendil-works/pi-ai", "typebox", "undici", "linkedom", "@mozilla/readability"] : []),
  ],
  webpack(config, { dev }) {
    if (dev) {
      // Keep Next's caches and parallelism for fast API rebuilds and HMR.
      config.plugins.push(new AtomicManifestPlugin());
    }
    return config;
  },
};

return nextConfig;
}
