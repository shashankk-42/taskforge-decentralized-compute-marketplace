import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        background: "var(--bg-color)",
        foreground: "var(--text-color)",
        card: "var(--card-bg)",
        accent: "var(--accent-color)",
        "accent-secondary": "var(--accent-secondary)",
        border: "var(--border-color)",
        muted: "var(--input-bg)"
      },
      fontFamily: {
        display: ["var(--font-orbitron)", "sans-serif"],
        body: ["var(--font-inter)", "sans-serif"]
      },
      boxShadow: {
        glow: "0 0 20px rgba(6, 182, 212, 0.35)",
        "glow-purple": "0 0 20px rgba(139, 92, 246, 0.4)"
      }
    }
  },
  plugins: []
};

export default config;
