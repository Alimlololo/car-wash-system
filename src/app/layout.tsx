import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Providers } from "@/components/Shell";
import "./globals.css";

export const metadata: Metadata = { title: "Автомойка", description: "Учёт заказов, оплаты и зарплаты автомойки", icons: "/icon.svg" };
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#b7c9fb" };
// Тема ставится до первой отрисовки, чтобы тёмный экран не мигал белым.
const THEME = `try{if(localStorage.getItem("theme")==="dark")document.documentElement.dataset.theme="dark"}catch(e){}`;
export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="ru" suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: THEME }} /></head><body><Providers>{children}</Providers></body></html>;
}
