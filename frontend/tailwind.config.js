/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["Figtree", "system-ui", "sans-serif"],
        pixel: ["Silkscreen", "ui-monospace", "monospace"],
      },
      colors: {
        sarvam: {
          bg: "#101223",
          topbar: "#121428",
          card: "#16182D",
          beta: "#1C1F38",
          soft: "#232746",
          ink: "#E4E6F2",
          dark: "#131313",
          mute: "#7C80A3",
          line: "rgba(180, 183, 214, 0.11)",
          ind: "#3133A3",
          ind2: "#8196F8",
          or: "#E96C2F",
          am: "#FFB053",
          ok: "#6FD39C",
          no: "#FF8A80",
        },
        studio: {
          bg: "#101223",
          card: "#16182D",
          elevated: "#232746",
          border: "rgba(180, 183, 214, 0.11)",
          pro: "#E96C2F",
          base: "#8196F8",
        },
      },
      boxShadow: {
        pixel: "4px 4px 0 #F1F1F7",
        "pixel-sm": "2px 2px 0 #F1F1F7",
        "pixel-lg": "5px 5px 0 #F1F1F7",
        "pixel-or": "4px 4px 0 #E96C2F",
        "pixel-or-sm": "2px 2px 0 #E96C2F",
        "pixel-dark": "3px 3px 0 #131313",
      },
    },
  },
  plugins: [],
};
