import { defineConfig, globalIgnores } from "eslint/config";
import obsidianmd from "eslint-plugin-obsidianmd";
import globals from "globals";

export default defineConfig([
  globalIgnores(["main.js", "node_modules", "coverage"]),
  // Keep the file patterns of this set: some of its parts are for package.json, manifest.json and LICENSE only,
  // and applied to a source file they switch all checks off without a word.
  ...obsidianmd.configs.recommended,
  {
    languageOptions: {
      parserOptions: { projectService: { allowDefaultProject: ["*.mjs", "native/*.mjs"] } },
    },
  },
  {
    files: ["**/*.ts"],
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
      "@typescript-eslint/no-explicit-any": "error",
      // Parts are handed over as plain objects of functions without `this`; a method taken from Obsidian is run with `.call`.
      "@typescript-eslint/unbound-method": "off",
      "no-restricted-syntax": [
        "error",
        {
          selector: "AssignmentExpression[left.property.name='innerHTML']",
          message: "Never set innerHTML. Note text is untrusted.",
        },
      ],
    },
  },
  {
    files: ["native/**/*.mjs", "*.mjs", "tests/**/*.ts"],
    languageOptions: { globals: { ...globals.node } },
  },
  {
    files: ["tests/**/*.ts"],
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unsafe-argument": "off",
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-call": "off",
      "@typescript-eslint/no-unsafe-member-access": "off",
    },
  },
  {
    // Obsidian reads `touchAction` from the style of the canvas itself, so a CSS class would not do.
    files: ["src/view/map-view.ts"],
    rules: { "obsidianmd/no-static-styles-assignment": "off" },
  },
  {
    // Programs for the computer of the developer, not part of the plugin.
    files: ["native/**/*.mjs"],
    rules: { "obsidianmd/no-nodejs-modules": "off", "obsidianmd/rule-custom-message": "off" },
  },
]);
