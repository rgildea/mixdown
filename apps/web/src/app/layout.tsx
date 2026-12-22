import type { Metadata } from "next";
import { cookies } from "next/headers";
import "./globals.css";
import { fontVariables } from "./fonts";
import { PageLine } from "@/components/page-line";
import { parseTheme, THEME_COOKIE } from "@/lib/theme-rules";
import { SITE_DESCRIPTION } from "@/lib/site";

export const metadata: Metadata = {
  title: "Mixdown",
  description: SITE_DESCRIPTION,
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // The theme switch's choice (#242), rendered on the server so the page never flashes the other theme. Dark without
  // a cookie, whatever the device.
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <html
      lang="en"
      data-theme={theme}
      className={`${fontVariables} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <PageLine />
        {children}
      </body>
    </html>
  );
}
