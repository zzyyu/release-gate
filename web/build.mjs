import { build } from "esbuild";
await build({
  entryPoints: ["web/main.jsx"],
  outfile: "web/dist/app.js",
  bundle: true,
  minify: true,
  jsx: "automatic",
  target: ["es2022"],
  legalComments: "eof",
});
