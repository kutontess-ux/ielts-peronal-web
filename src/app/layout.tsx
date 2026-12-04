import { Suspense } from "react";
import type { Metadata, Viewport } from "next";
import Script from "next/script";
import { Be_Vietnam_Pro, Inter, Nunito, Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";
import Sidebar from "@/components/Sidebar";
import ActivityMonitor from "@/components/ActivityMonitor";
import SwRegistrar from "@/components/SwRegistrar";

const nunito = Nunito({
  variable: "--font-nunito",
  subsets: ["latin", "vietnamese"],
});

const plusJakartaSans = Plus_Jakarta_Sans({
  variable: "--font-jakarta",
  subsets: ["latin", "vietnamese"],
});

const beVietnamPro = Be_Vietnam_Pro({
  variable: "--font-be-vietnam",
  subsets: ["latin", "vietnamese"],
  weight: ["400", "500", "600", "700", "800"],
});

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin", "vietnamese"],
});

export const metadata: Metadata = {
  title: "LonTonVocab – Học IELTS cá nhân hoá",
  description: "Web học IELTS Academic cá nhân hoá: từ vựng, reading, writing",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "LonTonVocab",
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f6f7fb" },
    { media: "(prefers-color-scheme: dark)", color: "#0a092d" },
  ],
  width: "device-width",
  initialScale: 1,
};

const GA_MEASUREMENT_ID = "G-0GHTWQEBV6";

const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem("ielts_theme_v1");var d=t==="light"?"light":"dark";var r=document.documentElement;r.classList.toggle("dark",d==="dark");r.classList.toggle("light",d==="light");r.setAttribute("data-theme",d);r.style.colorScheme=d;var c=d==="light"?"#f6f7fb":"#0a092d";document.querySelectorAll('meta[name="theme-color"]').forEach(function(m){m.setAttribute("content",c);});var f=localStorage.getItem("ielts_font_v1");r.setAttribute("data-font",(f==="nunito"||f==="jakarta"||f==="be-vietnam"||f==="inter")?f:"jakarta");}catch(e){}})();`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="vi"
      data-theme="dark"
      data-font="jakarta"
      className={`${nunito.variable} ${plusJakartaSans.variable} ${beVietnamPro.variable} ${inter.variable} dark min-h-dvh antialiased`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="flex min-h-dvh flex-col overflow-x-clip md:flex-row">
        <Script
          src={`https://www.googletagmanager.com/gtag/js?id=${GA_MEASUREMENT_ID}`}
          strategy="afterInteractive"
        />
        <Script id="ga4-init" strategy="afterInteractive">
          {`window.dataLayer = window.dataLayer || []; function gtag(){dataLayer.push(arguments);} gtag('js', new Date()); gtag('config', '${GA_MEASUREMENT_ID}');`}
        </Script>
        <Suspense fallback={<aside className="hidden w-64 shrink-0 border-r border-line bg-bg md:flex" />}>
          <Sidebar />
        </Suspense>
        <main className="w-full min-w-0 flex-1 px-4 pb-24 pt-4 sm:px-6 md:px-10 md:py-8">
          <div className="mx-auto w-full min-w-0 max-w-5xl">{children}</div>
        </main>
        <ActivityMonitor />
        <SwRegistrar />
      </body>
    </html>
  );
}
