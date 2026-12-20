import { Hanken_Grotesk, JetBrains_Mono } from "next/font/google";

// Hanken Grotesk for everything; JetBrains Mono for timecodes, share links and file names. Shared by the root layout
// and global-error.tsx, which replaces it and so brings its own fonts.
const sans = Hanken_Grotesk({
  variable: "--font-hanken-grotesk",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});

const mono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin"],
  weight: ["400", "500"],
});

/** The class names that set both font variables, for <html>. */
export const fontVariables = `${sans.variable} ${mono.variable}`;
