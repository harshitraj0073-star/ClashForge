import path from "node:path";
import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    path.join(__dirname, "app/**/*.{ts,tsx}"),
    path.join(__dirname, "components/**/*.{ts,tsx}"),
    path.join(__dirname, "game/**/*.{ts,tsx}"),
  ],
  theme: {
    extend: {
      colors: {
        obsidian: "#06090f",
        forge: {
          cyan: "#22d3ee",
          amber: "#f59e0b",
        },
      },
      fontFamily: {
        sans: ["Inter", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["JetBrains Mono", "ui-monospace", "SFMono-Regular", "monospace"],
      },
    },
  },
  plugins: [],
};

export default config;
