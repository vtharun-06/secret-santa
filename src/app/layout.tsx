import type { Metadata } from "next";
import { Header } from "@/components/header";
import { Snow } from "@/components/snow";
import "./globals.css";

export const metadata: Metadata = {
  title: "Gift Draw: Secret Santa name picker",
  description: "Draw names for Secret Santa with exclusions, wish lists and anonymous questions. Free, no sign-up.",
  robots: { index: true, follow: true },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-IN">
      <body>
        <Snow />
        <Header />
        <main className="container">{children}</main>
        <footer className="site">No accounts, no ads. Keep your links safe: they are your key to your group.</footer>
      </body>
    </html>
  );
}
