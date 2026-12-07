import type { Metadata } from "next";
import type { ReactNode } from "react";
import SiteNavigation from "../components/site-navigation";
import "video.js/dist/video-js.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Video Streaming Platform",
  description: "A home for your videos."
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <SiteNavigation />
        {children}
      </body>
    </html>
  );
}
