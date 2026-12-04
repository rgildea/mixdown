import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Hanken_Grotesk, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { parseTheme, THEME_COOKIE } from "@/lib/theme-rules";

// Hanken Grotesk for everything; JetBrains Mono for timecodes, share links and file names.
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

export const metadata: Metadata = {
  title: "Mixdown",
  description: "Mix review & approval portal",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // The theme switch's choice (#242), rendered on the server so the page never flashes the other theme. Dark without
  // a cookie, whatever the device.
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <html
      lang="en"
      data-theme={theme}
      className={`${sans.variable} ${mono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
