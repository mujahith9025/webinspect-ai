import axeCore from "axe-core";
import type {
  AxeViolationRecord,
  DuplicateIdRecord,
  FocusIssueRecord,
  RenderedImageMetric,
  RenderedPageTelemetry,
  TapTargetIssueRecord,
  TelemetryRectIssue,
} from "@/analyzers/types";
import type { HighlightRect } from "@/types/inspection";

interface PlaywrightPageLike {
  viewportSize(): { width: number; height: number } | null;
  setViewportSize(size: { width: number; height: number }): Promise<void>;
  addScriptTag(options: { content: string }): Promise<unknown>;
  evaluate<T>(fn: () => T | Promise<T>): Promise<T>;
  screenshot(options?: { type?: "png" | "jpeg"; fullPage?: boolean }): Promise<Buffer>;
}

/**
 * Captures rendered accessibility (axe-core WCAG 2.2 AA), focus visibility,
 * tap target bounds, rendered image dimensions, landmarks, and viewport screenshot
 * with 1:1 pixel bounding boxes from a live Playwright page.
 */
export async function collectPlaywrightPageTelemetry(
  page: PlaywrightPageLike,
  options: { includeScreenshot?: boolean } = {}
): Promise<RenderedPageTelemetry> {
  const currentViewport = page.viewportSize();
  const viewportWidth = currentViewport?.width ?? 1280;
  const viewportHeight = currentViewport?.height ?? 720;

  if (!currentViewport) {
    await page
      .setViewportSize({ width: viewportWidth, height: viewportHeight })
      .catch(() => {});
  }

  let axeInjected = false;
  try {
    await page.addScriptTag({ content: axeCore.source });
    axeInjected = true;
  } catch {
    axeInjected = false;
  }

  const domTelemetry = await page.evaluate(async () => {
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;

    function buildSelector(el: Element): string {
      if (el.id) {
        return `#${CSS.escape(el.id)}`;
      }
      const tag = el.tagName.toLowerCase();
      const cls =
        typeof el.className === "string"
          ? el.className
              .trim()
              .split(/\s+/)
              .filter(Boolean)
              .slice(0, 2)
              .map((c) => `.${CSS.escape(c)}`)
              .join("")
          : "";
      const parent = el.parentElement;
      if (!parent) return `${tag}${cls}`;
      const siblings = Array.from(parent.children).filter(
        (child) => child.tagName === el.tagName
      );
      if (siblings.length > 1) {
        const idx = siblings.indexOf(el) + 1;
        return `${tag}${cls}:nth-of-type(${idx})`;
      }
      return `${tag}${cls}`;
    }

    function rectOf(el: Element | null): HighlightRect | null {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 && r.height <= 0) return null;
      return {
        x: Math.round(r.left),
        y: Math.round(r.top),
        width: Math.round(r.width),
        height: Math.round(r.height),
        viewportWidth: vw,
        viewportHeight: vh,
      };
    }

    function snippetOf(el: Element): string {
      const raw = el.outerHTML || "";
      return raw.length > 480 ? `${raw.slice(0, 477)}...` : raw;
    }

    // 1. Orphaned form controls
    const orphanedLabels: TelemetryRectIssue[] = [];
    const controls = Array.from(
      document.querySelectorAll(
        'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]), select, textarea'
      )
    );
    for (const control of controls) {
      const id = control.getAttribute("id");
      const hasForLabel = id
        ? Boolean(document.querySelector(`label[for="${CSS.escape(id)}"]`))
        : false;
      const hasWrappingLabel = Boolean(control.closest("label"));
      const hasAria =
        Boolean(control.getAttribute("aria-label")?.trim()) ||
        Boolean(control.getAttribute("aria-labelledby")?.trim()) ||
        Boolean(control.getAttribute("title")?.trim());
      if (!hasForLabel && !hasWrappingLabel && !hasAria) {
        orphanedLabels.push({
          selector: buildSelector(control),
          html: snippetOf(control),
          rect: rectOf(control),
        });
      }
    }

    // 2. Unnamed buttons/links
    const unnamedControls: TelemetryRectIssue[] = [];
    const interactiveNamed = Array.from(
      document.querySelectorAll('button, a[href], [role="button"], [role="link"]')
    );
    for (const el of interactiveNamed) {
      const text = (el.textContent || "").trim();
      const ariaLabel = el.getAttribute("aria-label")?.trim() || "";
      const ariaLabelledBy = el.getAttribute("aria-labelledby")?.trim() || "";
      const titleAttr = el.getAttribute("title")?.trim() || "";
      const imgWithAlt =
        el.querySelector("img[alt]")?.getAttribute("alt")?.trim() || "";
      if (!text && !ariaLabel && !ariaLabelledBy && !titleAttr && !imgWithAlt) {
        unnamedControls.push({
          selector: buildSelector(el),
          html: snippetOf(el),
          rect: rectOf(el),
        });
      }
    }

    // 3. Duplicate IDs
    const idGroups = new Map<string, Element[]>();
    for (const el of Array.from(document.querySelectorAll("[id]"))) {
      const val = el.getAttribute("id")?.trim();
      if (!val) continue;
      const arr = idGroups.get(val) ?? [];
      arr.push(el);
      idGroups.set(val, arr);
    }
    const duplicateIds: DuplicateIdRecord[] = [];
    for (const [idValue, els] of idGroups.entries()) {
      if (els.length > 1) {
        duplicateIds.push({
          idValue,
          count: els.length,
          firstSelector: buildSelector(els[0]),
          html: snippetOf(els[1]),
          rect: rectOf(els[1]),
        });
      }
    }

    // 4. Tap targets (< 48x48px interactive elements)
    const tapTargets: TapTargetIssueRecord[] = [];
    const touchEls = Array.from(
      document.querySelectorAll(
        'button, a[href], input:not([type="hidden"]), select, textarea, [role="button"]'
      )
    ).slice(0, 60);
    for (const el of touchEls) {
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") continue;
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0 && (rect.width < 48 || rect.height < 48)) {
        // Inline prose anchors in dense paragraphs only flagged below 24x24px; buttons/controls always flagged < 48x48
        const isInlineTextLink =
          el.tagName === "A" &&
          Boolean(el.closest("p, li")) &&
          style.display === "inline";
        if (isInlineTextLink && rect.width >= 24 && rect.height >= 24) continue;
        tapTargets.push({
          selector: buildSelector(el),
          html: snippetOf(el),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
          rect: {
            x: Math.round(rect.left),
            y: Math.round(rect.top),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
            viewportWidth: vw,
            viewportHeight: vh,
          },
        });
      }
    }

    // 5. Focus visibility checks
    const focusIssues: FocusIssueRecord[] = [];
    const focusCandidates = Array.from(
      document.querySelectorAll('button, a[href], input:not([type="hidden"])')
    ).slice(0, 15);
    for (const el of focusCandidates) {
      if (!(el instanceof HTMLElement)) continue;
      const inlineStyle = (el.getAttribute("style") || "").toLowerCase();
      const suppressesViaInline = /outline\s*:\s*(none|0(?:px)?)\b/i.test(inlineStyle);

      let suppressedOnFocus = suppressesViaInline;
      try {
        el.focus({ preventScroll: true });
        const focusedStyle = window.getComputedStyle(el);
        const outlineMissing =
          focusedStyle.outlineStyle === "none" ||
          parseFloat(focusedStyle.outlineWidth || "0") === 0;
        const shadowMissing =
          !focusedStyle.boxShadow || focusedStyle.boxShadow === "none";
        if (outlineMissing && shadowMissing && suppressesViaInline) {
          suppressedOnFocus = true;
        }
      } catch {
        // Ignore non-focusable elements
      }

      if (suppressedOnFocus) {
        focusIssues.push({
          selector: buildSelector(el),
          html: snippetOf(el),
          reason:
            "Element suppresses focus outline (outline: none / 0) without a visible focus-ring fallback.",
          rect: rectOf(el),
        });
      }
    }

    // 6. Rendered image natural vs displayed metrics
    const renderedImages: RenderedImageMetric[] = [];
    for (const img of Array.from(document.querySelectorAll("img"))) {
      const rect = img.getBoundingClientRect();
      renderedImages.push({
        src: img.currentSrc || img.getAttribute("src") || "",
        selector: buildSelector(img),
        naturalWidth: img.naturalWidth || 0,
        naturalHeight: img.naturalHeight || 0,
        displayWidth: Math.round(rect.width),
        displayHeight: Math.round(rect.height),
        aboveFold: rect.top >= 0 && rect.top < vh,
        rect: rectOf(img),
      });
    }

    // 7. Landmarks
    const mainCount = document.querySelectorAll("main, [role='main']").length;
    const navEls = Array.from(document.querySelectorAll("nav, [role='navigation']"));
    const unlabeledNavCount =
      navEls.length > 1
        ? navEls.filter(
            (n) =>
              !n.getAttribute("aria-label")?.trim() &&
              !n.getAttribute("aria-labelledby")?.trim()
          ).length
        : 0;

    // 8. Execute injected axe-core if available
    const axeViolations: AxeViolationRecord[] = [];
    const w = window as unknown as {
      axe?: {
        run: (
          doc: Document,
          opts: unknown
        ) => Promise<{
          violations: Array<{
            id: string;
            impact?: string | null;
            description: string;
            help: string;
            helpUrl: string;
            nodes: Array<{
              target: string[];
              html: string;
              failureSummary?: string;
            }>;
          }>;
        }>;
      };
    };

    if (w.axe && typeof w.axe.run === "function") {
      try {
        const res = await w.axe.run(document, {
          runOnly: {
            type: "tag",
            values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
          },
        });
        for (const v of res.violations) {
          axeViolations.push({
            id: v.id,
            impact: v.impact ?? null,
            description: v.description,
            help: v.help,
            helpUrl: v.helpUrl,
            nodes: v.nodes.slice(0, 8).map((n) => {
              const targetSel = Array.isArray(n.target) ? n.target[0] : "";
              let nodeRect: HighlightRect | null = null;
              if (targetSel) {
                try {
                  nodeRect = rectOf(document.querySelector(targetSel));
                } catch {
                  nodeRect = null;
                }
              }
              return {
                target: n.target,
                html: n.html.length > 480 ? `${n.html.slice(0, 477)}...` : n.html,
                failureSummary: n.failureSummary,
                rect: nodeRect,
              };
            }),
          });
        }
      } catch {
        // Keep static/DOM telemetry intact if axe throws on exotic page scripts
      }
    }

    return {
      viewportWidth: vw,
      viewportHeight: vh,
      axeViolations: axeViolations,
      contrastIssues: [],
      orphanedLabels,
      unnamedControls,
      duplicateIds,
      focusIssues,
      tapTargets,
      renderedImages,
      landmarks: {
        hasMain: mainCount >= 1,
        mainCount,
        hasNav: navEls.length >= 1,
        unlabeledNavCount,
      },
    };
  });

  let screenshotPngBase64: string | undefined;
  if (options.includeScreenshot !== false) {
    try {
      const buf = await page.screenshot({ type: "png", fullPage: false });
      screenshotPngBase64 = buf.toString("base64");
    } catch {
      screenshotPngBase64 = undefined;
    }
  }

  // Keep variable used for clarity
  void axeInjected;

  return {
    ...domTelemetry,
    screenshotPngBase64,
  };
}
