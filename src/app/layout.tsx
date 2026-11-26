import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {
  title: "售后助手 · 智能工作台",
  description: "有依据，可追溯的售后处理",
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
