import type { Metadata } from "next";
import { Scrollbars } from '../../web/components/scrollbars';
import "katex/dist/katex.min.css";
import "../../web/styles/app.css";

export const metadata: Metadata = {
  title: "AI Workspace",
  description: "Project and cross-project AI workspace",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        {/* Restore the browser preference before the first paint. */}
        <script dangerouslySetInnerHTML={{ __html: `try { if (localStorage.getItem('workspace.theme') === 'dark') document.documentElement.dataset.theme = 'dark' } catch {}` }} />
      </head>
      <body>{children}<Scrollbars/></body>
    </html>
  );
}
