import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        brand: {
          50: "#effaf8",
          100: "#d6f2ec",
          200: "#aee4d9",
          500: "#1f9e8a",
          600: "#147f70",
          700: "#11665b",
          800: "#0f514a",
          900: "#0c3f3a",
        },
        marigold: { 300: "#fcd174", 400: "#f8b73e", 500: "#ec9a15" },
      },
      fontFamily: {
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
        display: ["var(--font-display)", "var(--font-sans)", "sans-serif"],
      },
    },
  },
  plugins: [],
};

export default config;
