/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["Inter", "ui-sans-serif", "system-ui", "-apple-system", "Segoe UI", "Roboto", "Helvetica Neue", "Arial", "sans-serif"],
      },
      fontSize: {
        xs: ["12px", "16px"],
        sm: ["13px", "16px"],
        base: ["13px", "16px"],
        md: ["14px", "18px"],
        lg: ["15px", "20px"],
        xl: ["16px", "22px"],
        "2xl": ["18px", "24px"],
        "3xl": ["20px", "26px"],
        "4xl": ["24px", "30px"],
      },
      colors: {
        bg: "#000000",
        surface: "#0B0B0C",
        elevated: "#141416",
        hover: "#1B1C1F",
        border: "#1F2125",
        "border-strong": "#33363C",
        ink: "#F5F6F8",
        "ink-2": "#A3A8B0",
        "ink-3": "#6E737C",
        yes: "#2DBE7E",
        "yes-bg": "#0E2A1F",
        no: "#F0605B",
        "no-bg": "#2E1716",
        accent: "#3D7BF6",
        "accent-ink": "#FFFFFF",
        warn: "#E7A33A",
      },
      borderRadius: {
        xs: "8px",
        sm: "11px",
      },
      maxWidth: {
        app: "1200px",
      },
    },
  },
  plugins: [],
};
