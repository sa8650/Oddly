/** @type {import('tailwindcss').Config} */
const v = (name) => `rgb(var(--color-${name}) / <alpha-value>)`;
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
        bg: v("bg"),
        surface: v("surface"),
        elevated: v("elevated"),
        hover: v("hover"),
        border: v("border"),
        "border-strong": v("border-strong"),
        ink: v("ink"),
        "ink-2": v("ink-2"),
        "ink-3": v("ink-3"),
        yes: v("yes"),
        "yes-bg": v("yes-bg"),
        no: v("no"),
        "no-bg": v("no-bg"),
        accent: v("accent"),
        "accent-ink": v("accent-ink"),
        warn: v("warn"),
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
