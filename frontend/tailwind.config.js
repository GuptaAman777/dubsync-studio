/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        studio: {
          bg: "#0A0C14",
          card: "#131726",
          elevated: "#1B2136",
          border: "#252D47",
          pro: "#FF6B2B",
          base: "#38BDF8",
        },
      },
    },
  },
  plugins: [],
};
