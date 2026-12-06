import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "PROTEGO",
  description: "PROTEGO — infrastructura de siguranță personală a României.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ro" data-theme="dark">
      <body>
        {/* Only on the public test deployment (NEXT_PUBLIC_TEST_BUILD=1):
            the same strip the app shows there. Nothing real is dispatched
            from a page that carries it. Never set in production. */}
        {process.env.NEXT_PUBLIC_TEST_BUILD === "1" ? (
          <div className="bg-[var(--gold)] px-3 py-1 text-center text-[11px] font-bold uppercase tracking-wide text-[#161307]">
            Versiune de test · nu se fac misiuni reale
          </div>
        ) : null}
        {children}
      </body>
    </html>
  );
}
