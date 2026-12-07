import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  const baseUrl = (
    process.env.NEXT_PUBLIC_SITE_URL?.trim() || "https://webinspect-ai.vercel.app"
  ).replace(/\/+$/, "");

  return {
    rules: [
      {
        userAgent: "*",
        allow: [
          "/",
          "/ask",
          "/status",
          "/help",
          "/bot",
          "/privacy",
          "/terms",
          "/design",
        ],
        disallow: [
          "/r/",
          "/reports",
          "/api/",
          "/audit/",
          "/portfolio",
          "/team",
          "/schedules",
          "/alerts",
          "/projects",
          "/settings",
          "/sign-in",
          "/unsubscribe",
        ],
      },
    ],
    sitemap: `${baseUrl}/sitemap.xml`,
  };
}
