import { SAMPLE_PAGES } from "@/lib/sample-report";
import type { CrawledPageSummary } from "@/types/inspection";

export function pagePathToSlug(path: string): string {
  if (path === "/" || path === "") return "home";
  return path.replace(/^\//, "").replaceAll("/", "--");
}

export function findSamplePageBySlug(
  slug: string
): CrawledPageSummary | undefined {
  const decoded = decodeURIComponent(slug);
  return SAMPLE_PAGES.find(
    (p) => pagePathToSlug(p.path) === decoded || p.path.replace(/^\//, "") === decoded
  );
}
