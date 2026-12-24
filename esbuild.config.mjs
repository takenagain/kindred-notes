import esbuild from "esbuild";
import path from "node:path";
import process from "node:process";

const prod = process.argv[2] === "production";
const target = ["es2022", "safari16.4"];

// The worker is a program of its own. It goes into main.js as text, because a plugin is installed as three files.
const worker = {
  name: "worker",
  setup(build) {
    build.onResolve({ filter: /^worker-source$/ }, () => ({ path: "worker-source", namespace: "worker" }));
    build.onLoad({ filter: /.*/, namespace: "worker" }, async () => {
      const { outputFiles, metafile } = await esbuild.build({
        entryPoints: ["src/engine/worker.ts"],
        bundle: true,
        write: false,
        metafile: true,
        format: "iife",
        platform: "browser",
        target,
        minify: prod,
      });
      return { contents: outputFiles[0].text, loader: "text", watchFiles: Object.keys(metafile.inputs).map((file) => path.resolve(file)) };
    });
  },
};

const context = await esbuild.context({
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: ["obsidian", "electron", "@codemirror/*", "@lezer/*"],
  format: "cjs",
  platform: "browser",
  target,
  plugins: [worker],
  logLevel: "info",
  sourcemap: prod ? false : "inline",
  minify: prod,
  outfile: "main.js",
});

if (prod) {
  await context.rebuild();
  await context.dispose();
} else {
  await context.watch();
}
