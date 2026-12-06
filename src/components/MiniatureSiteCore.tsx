import type { PortfolioLayerBar } from "@/features/orgs/store";

const LAYER_WEIGHTS: Record<PortfolioLayerBar["category"], number> = {
  seo: 25,
  performance: 25,
  accessibility: 20,
  links: 10,
  images: 10,
  content: 10,
};

const LAYER_LABELS: Record<PortfolioLayerBar["category"], string> = {
  seo: "Technical SEO",
  performance: "Performance",
  accessibility: "Accessibility",
  links: "Broken Links",
  images: "Images",
  content: "Content",
};

function layerFill(layer: PortfolioLayerBar, hatchId: string): string {
  if (layer.status !== "measured" || layer.score === null) {
    return `url(#${hatchId})`;
  }
  if (layer.score >= 85) return "var(--ink)";
  if (layer.score >= 60) return "var(--ink-muted)";
  return "var(--signal)";
}

export function MiniatureSiteCore({
  layers,
  score,
  label,
}: {
  layers: PortfolioLayerBar[];
  score: number | null;
  label: string;
}) {
  const orderedCategories: PortfolioLayerBar["category"][] = [
    "seo",
    "performance",
    "accessibility",
    "links",
    "images",
    "content",
  ];

  const layerByCat = new Map(layers.map((l) => [l.category, l]));
  const hatchId = "mini-core-hatch";

  // Total 100 width units plus gaps rendered proportionally inside viewBox 0..112
  let cursorX = 1;
  const segments = orderedCategories.map((cat) => {
    const layer = layerByCat.get(cat) ?? {
      category: cat,
      score: null,
      status: "not_measured" as const,
    };
    const weight = LAYER_WEIGHTS[cat];
    const width = weight; // sums to 100
    const x = cursorX;
    cursorX += width + 2;
    return { cat, layer, x, width };
  });

  const summary =
    score !== null
      ? `${label} Site Core ${score} out of 100`
      : `${label} Site Core unmeasured`;

  return (
    <div className="inline-flex items-center gap-2" title={summary}>
      <svg
        width="112"
        height="18"
        viewBox="0 0 112 18"
        role="img"
        aria-label={summary}
        className="shrink-0"
      >
        <defs>
          <pattern
            id={hatchId}
            width="4"
            height="4"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <line
              x1="0"
              y1="0"
              x2="0"
              y2="4"
              stroke="var(--ink-muted)"
              strokeWidth="1.2"
            />
          </pattern>
        </defs>
        {segments.map(({ cat, layer, x, width }) => (
          <g key={cat}>
            <title>
              {LAYER_LABELS[cat]}:{" "}
              {layer.status === "measured" && layer.score !== null
                ? `${layer.score}/100`
                : "Not measured"}
            </title>
            <rect
              x={x}
              y={2}
              width={width}
              height={14}
              rx={1}
              fill={layerFill(layer, hatchId)}
              stroke="var(--ink)"
              strokeWidth="0.8"
            />
          </g>
        ))}
      </svg>
    </div>
  );
}
