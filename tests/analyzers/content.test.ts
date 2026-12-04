import { describe, expect, it } from "vitest";
import {
  CONTENT_RULES,
  computeFleschReadingEaseEnglish,
  computeTextSimilarity3Gram,
  countEnglishSyllables,
  runContentAnalyzer,
} from "@/analyzers/content";
import type { AnalyzedPageInput, AnalyzerSiteContext } from "@/analyzers/types";
import { extractPageData } from "@/features/crawler/extract";

function buildPage(url: string, html: string, pageId = "page-1"): AnalyzedPageInput {
  const extracted = extractPageData({
    url,
    finalUrl: url,
    httpStatus: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
    html,
    renderMode: "static",
    loadMs: 15,
  });

  return {
    auditId: "audit-test-001",
    pageId,
    url,
    finalUrl: url,
    httpStatus: 200,
    headers: extracted.headers,
    redirectChain: [],
    html,
    byteSize: extracted.byteSize,
    renderMode: "static",
    screenshotPath: null,
    renderedMetrics: null,
    extracted,
  };
}

function buildContext(pages: AnalyzedPageInput[]): AnalyzerSiteContext {
  return {
    auditId: "audit-test-001",
    origin: "https://example.com",
    pages,
  };
}

function makeSimpleEnglishWords(count: number): string {
  const sentence =
    "Run the check on your page and fix each clear issue right away so users can read fast.";
  const words = sentence.split(" ");
  const out: string[] = [];
  for (let i = 0; i < count; i += 1) {
    out.push(words[i % words.length]);
  }
  return out.join(" ");
}

function makeDistinctWordSequence(prefix: string, count: number): string[] {
  const tokens: string[] = [];
  for (let i = 1; i <= count; i += 1) {
    tokens.push(`${prefix}w${i}`);
  }
  return tokens;
}

describe("content analyzer helpers", () => {
  it("counts English syllables accurately for common patterns", () => {
    expect(countEnglishSyllables("")).toBe(0);
    expect(countEnglishSyllables("run")).toBe(1);
    expect(countEnglishSyllables("page")).toBe(1);
    expect(countEnglishSyllables("file")).toBe(1);
    expect(countEnglishSyllables("table")).toBe(2);
    expect(countEnglishSyllables("simple")).toBe(2);
    expect(countEnglishSyllables("pages")).toBe(2);
    expect(countEnglishSyllables("algorithmic")).toBe(4);
    expect(countEnglishSyllables("comprehension")).toBe(4);
  });

  it("computes Flesch Reading Ease scores distinguishing plain vs dense English prose", () => {
    const plain =
      "Run the check on your page. Fix the missing labels first. Re-run the test to prove it passed.";
    const dense =
      "Notwithstanding multidirectional algorithmic permutations, non-deterministic orchestrations substantially exacerbate comprehension latency across interconnected institutional infrastructures.";

    expect(computeFleschReadingEaseEnglish("")).toBe(0);
    expect(computeFleschReadingEaseEnglish(plain)).toBeGreaterThan(70);
    expect(computeFleschReadingEaseEnglish(dense)).toBeLessThan(45);
  });

  it("computes normalized 3-gram Jaccard similarity across exact and near-duplicate texts", () => {
    const baseWords = makeDistinctWordSequence("alpha", 60);
    const baseText = baseWords.join(" ");
    const punctuatedUpper = `${baseWords.slice(0, 30).join(", ").toUpperCase()}! ${baseWords
      .slice(30)
      .join("; ")}.`;

    expect(computeTextSimilarity3Gram(baseText, punctuatedUpper)).toBe(1);

    // Share first 55 words, replace last 5 words -> 53 shared 3-grams / (58 + 58 - 53 = 63) ≈ 0.841
    const nearWords = [
      ...baseWords.slice(0, 55),
      ...makeDistinctWordSequence("beta", 5),
    ];
    const similarity = computeTextSimilarity3Gram(baseText, nearWords.join(" "));
    expect(similarity).toBeGreaterThanOrEqual(0.8);
    expect(similarity).toBeLessThan(0.9);

    const unrelated = makeDistinctWordSequence("gamma", 60).join(" ");
    expect(computeTextSimilarity3Gram(baseText, unrelated)).toBe(0);
  });
});

describe("CONTENT_RULES registry alignment", () => {
  it("exports all 6 rules CNT-001 through CNT-006", () => {
    expect(CONTENT_RULES.map((r) => r.meta.ruleId)).toEqual([
      "CNT-001",
      "CNT-002",
      "CNT-003",
      "CNT-004",
      "CNT-005",
      "CNT-006",
    ]);
    for (const rule of CONTENT_RULES) {
      expect(rule.meta.category).toBe("content");
    }
  });
});

describe("CNT-001: Word count & thin pages", () => {
  it("passes pages with at least 150 visible words", async () => {
    const bodyText = makeSimpleEnglishWords(160);
    const html = `<html lang="en"><body><main><h1>Overview</h1><p>${bodyText}</p></main></body></html>`;
    const findings = await runContentAnalyzer(
      buildContext([buildPage("https://example.com/guide", html)])
    );

    expect(findings.filter((f) => f.ruleId === "CNT-001")).toHaveLength(0);
  });

  it("flags pages below 150 visible words with exact word count in evidence", async () => {
    const html = `<html lang="en"><body><main><h1>Stub</h1><p>Only a short twenty word preview appears on this page right now for early visitors.</p></main></body></html>`;
    const page = buildPage("https://example.com/stub", html);
    const findings = await runContentAnalyzer(buildContext([page]));
    const cnt001 = findings.filter((f) => f.ruleId === "CNT-001");

    expect(cnt001).toHaveLength(1);
    expect(cnt001[0].evidence).toContain(String(page.extracted.wordCount));
    expect(cnt001[0].severity).toBe("medium");
  });
});

describe("CNT-002: Exact and near-duplicate page content", () => {
  it("passes distinct pages and ignores short pages under 30 words", async () => {
    const pageA = buildPage(
      "https://example.com/a",
      `<html lang="en"><body><main><h1>Page A</h1><p>${makeDistinctWordSequence("alpha", 160).join(" ")}</p></main></body></html>`,
      "p-a"
    );
    const pageB = buildPage(
      "https://example.com/b",
      `<html lang="en"><body><main><h1>Page B</h1><p>${makeDistinctWordSequence("omega", 160).join(" ")}</p></main></body></html>`,
      "p-b"
    );
    const shortDup1 = buildPage(
      "https://example.com/short-1",
      `<html lang="en"><body><main><p>Short identical login prompt text here.</p></main></body></html>`,
      "p-s1"
    );
    const shortDup2 = buildPage(
      "https://example.com/short-2",
      `<html lang="en"><body><main><p>Short identical login prompt text here.</p></main></body></html>`,
      "p-s2"
    );

    const distinctFindings = await runContentAnalyzer(buildContext([pageA, pageB]));
    expect(distinctFindings.filter((f) => f.ruleId === "CNT-002")).toHaveLength(0);

    const shortFindings = await runContentAnalyzer(
      buildContext([shortDup1, shortDup2])
    );
    expect(shortFindings.filter((f) => f.ruleId === "CNT-002")).toHaveLength(0);
  });

  it("detects exact duplicates across pages after punctuation/case normalization", async () => {
    const words = makeDistinctWordSequence("shared", 50);
    const html1 = `<html lang="en"><body><main><p>${words.join(" ")}</p></main></body></html>`;
    const html2 = `<html lang="en"><body><main><p>${words.join(", ").toUpperCase()}!</p></main></body></html>`;

    const p1 = buildPage("https://example.com/dup-1", html1, "p-1");
    const p2 = buildPage("https://example.com/dup-2", html2, "p-2");
    const findings = await runContentAnalyzer(buildContext([p1, p2]));
    const cnt002 = findings.filter((f) => f.ruleId === "CNT-002");

    expect(cnt002).toHaveLength(2);
    expect(cnt002[0].sourcePages).toContain("https://example.com/dup-2");
    expect(cnt002[0].evidence).toContain("100%");
    expect(cnt002[1].sourcePages).toContain("https://example.com/dup-1");
    expect(cnt002[1].evidence).toContain("100%");
  });

  it("detects ~85% near-duplicate pages using 3-gram Jaccard similarity >= 0.80", async () => {
    // 110 shared + 9 differing words -> 108 shared 3-grams / 126 union = ~85.7%
    const sharedPrefix = makeDistinctWordSequence("common", 110);
    const wordsA = [...sharedPrefix, ...makeDistinctWordSequence("tailA", 9)];
    const wordsB = [...sharedPrefix, ...makeDistinctWordSequence("tailB", 9)];

    const sim = computeTextSimilarity3Gram(wordsA.join(" "), wordsB.join(" "));
    expect(sim).toBeGreaterThanOrEqual(0.84);
    expect(sim).toBeLessThan(0.87);

    const p1 = buildPage(
      "https://example.com/near-1",
      `<html lang="en"><body><main><p>${wordsA.join(" ")}</p></main></body></html>`,
      "n-1"
    );
    const p2 = buildPage(
      "https://example.com/near-2",
      `<html lang="en"><body><main><p>${wordsB.join(" ")}</p></main></body></html>`,
      "n-2"
    );

    const findings = await runContentAnalyzer(buildContext([p1, p2]));
    const cnt002 = findings.filter((f) => f.ruleId === "CNT-002");

    expect(cnt002).toHaveLength(2);
    expect(cnt002[0].sourcePages).toEqual(["https://example.com/near-2"]);
    expect(cnt002[0].evidence).toMatch(/8[56]%/);
    expect(cnt002[0].evidence).toContain("https://example.com/near-2");
  });
});

describe("CNT-003: Heading outline on long pages (>= 300 words)", () => {
  it("passes pages >= 300 words with a clean h1 -> h2 -> h3 outline", async () => {
    const chunk = makeSimpleEnglishWords(110);
    const html = `<html lang="en"><body><main>
      <h1>Complete Guide</h1>
      <h2>Setup</h2><p>${chunk}</p>
      <h3>Configuration</h3><p>${chunk}</p>
      <h2>Verification</h2><p>${chunk}</p>
    </main></body></html>`;

    const findings = await runContentAnalyzer(
      buildContext([buildPage("https://example.com/good-outline", html)])
    );
    expect(findings.filter((f) => f.ruleId === "CNT-003")).toHaveLength(0);
  });

  it("flags pages >= 300 words missing h2/h3 subheadings", async () => {
    const longCopy = makeSimpleEnglishWords(330);
    const html = `<html lang="en"><body><main><h1>Flat Wall</h1><p>${longCopy}</p></main></body></html>`;

    const findings = await runContentAnalyzer(
      buildContext([buildPage("https://example.com/flat-wall", html)])
    );
    const cnt003 = findings.filter((f) => f.ruleId === "CNT-003");
    expect(cnt003).toHaveLength(1);
    expect(cnt003[0].evidence).toContain("missing <h2>/<h3>");
  });

  it("flags pages >= 300 words with missing h1 or broken skipped-jump outline", async () => {
    const chunk = makeSimpleEnglishWords(110);
    const missingH1Html = `<html lang="en"><body><main>
      <h2>Section One</h2><p>${chunk}</p>
      <h2>Section Two</h2><p>${chunk}</p>
      <h3>Details</h3><p>${chunk}</p>
    </main></body></html>`;

    const skippedOutlineHtml = `<html lang="en"><body><main>
      <h1>Main</h1><p>${chunk}</p>
      <h3>Jump 1</h3>
      <h1>Section</h1>
      <h3>Jump 2</h3><p>${chunk}</p>
      <h2>Sub</h2>
      <h4>Jump 3</h4><p>${chunk}</p>
    </main></body></html>`;

    const missingH1Findings = await runContentAnalyzer(
      buildContext([buildPage("https://example.com/no-h1", missingH1Html)])
    );
    expect(missingH1Findings.filter((f) => f.ruleId === "CNT-003")).toHaveLength(1);
    expect(missingH1Findings.find((f) => f.ruleId === "CNT-003")?.evidence).toContain(
      "missing <h1>"
    );

    const skippedFindings = await runContentAnalyzer(
      buildContext([buildPage("https://example.com/skipped", skippedOutlineHtml)])
    );
    expect(skippedFindings.filter((f) => f.ruleId === "CNT-003")).toHaveLength(1);
    expect(skippedFindings.find((f) => f.ruleId === "CNT-003")?.evidence).toContain(
      "broken heading hierarchy"
    );
  });
});

describe("CNT-004: Very long paragraphs (> 150 words)", () => {
  it("passes paragraphs up to 150 words", async () => {
    const p1 = makeSimpleEnglishWords(90);
    const p2 = makeSimpleEnglishWords(90);
    const html = `<html lang="en"><body><main><h1>Doc</h1><h2>Part 1</h2><p>${p1}</p><h2>Part 2</h2><p>${p2}</p></main></body></html>`;

    const findings = await runContentAnalyzer(
      buildContext([buildPage("https://example.com/concise-p", html)])
    );
    expect(findings.filter((f) => f.ruleId === "CNT-004")).toHaveLength(0);
  });

  it("flags any <p> tag exceeding 150 words with snippet and highlightToken", async () => {
    const longPara = makeSimpleEnglishWords(175);
    const html = `<html lang="en"><body><main><h1>Doc</h1><h2>Wall</h2><p id="dense-para">${longPara}</p></main></body></html>`;

    const findings = await runContentAnalyzer(
      buildContext([buildPage("https://example.com/long-p", html)])
    );
    const cnt004 = findings.filter((f) => f.ruleId === "CNT-004");

    expect(cnt004).toHaveLength(1);
    expect(cnt004[0].selector).toBe("#dense-para");
    expect(cnt004[0].highlightToken).toBeTruthy();
    expect(cnt004[0].snippet).toContain(cnt004[0].highlightToken!);
    expect(cnt004[0].evidence).toContain("175 words");
  });
});

describe("CNT-005: Readability (strictly English-only)", () => {
  it("passes plain readable English pages", async () => {
    const readable = Array.from(
      { length: 6 },
      () =>
        "Run the check on your page. Fix the missing labels first. Re-run the test to prove it passed."
    ).join(" ");
    const html = `<html lang="en-US"><body><main><h1>Guide</h1><h2>Steps</h2><p>${readable}</p></main></body></html>`;

    const findings = await runContentAnalyzer(
      buildContext([buildPage("https://example.com/readable", html)])
    );
    expect(findings.filter((f) => f.ruleId === "CNT-005")).toHaveLength(0);
  });

  it("flags dense English prose with severity info and explicit English-only evidence label", async () => {
    const denseSentence =
      "Notwithstanding multidirectional algorithmic permutations, non-deterministic orchestrations substantially exacerbate comprehension latency across interconnected institutional infrastructures.";
    const denseProse = Array.from({ length: 5 }, () => denseSentence).join(" ");
    const html = `<html lang="en"><body><main><h1>Spec</h1><h2>Architecture</h2><p>${denseProse}</p></main></body></html>`;

    const findings = await runContentAnalyzer(
      buildContext([buildPage("https://example.com/dense-en", html)])
    );
    const cnt005 = findings.filter((f) => f.ruleId === "CNT-005");

    expect(cnt005).toHaveLength(1);
    expect(cnt005[0].severity).toBe("info");
    expect(cnt005[0].evidence).toMatch(
      /^English-only Flesch Reading Ease score: \d+(?:\.\d+)?\/100 \(< 45 suggests dense prose\)$/
    );

    const noLangHtml = `<html><body><main><h1>Spec</h1><h2>Architecture</h2><p>${denseProse}</p></main></body></html>`;
    const noLangFindings = await runContentAnalyzer(
      buildContext([buildPage("https://example.com/dense-nolang", noLangHtml)])
    );
    expect(noLangFindings.filter((f) => f.ruleId === "CNT-005")).toHaveLength(1);
  });

  it('skips non-English pages such as <html lang="es"> cleanly without false findings', async () => {
    const spanishDense =
      "Las especificaciones arquitectónicas contemporáneas requieren implementaciones deterministas extraordinariamente sofisticadas para garantizar interoperabilidad administrativa internacional. " +
      "Las organizaciones institucionales frecuentemente experimentan complicaciones operacionales significativas cuando desarrollan infraestructuras computacionales distribuidas multinacionales sin documentación comprensible.";
    const esHtml = `<html lang="es"><body><main><h1>Especificación</h1><h2>Arquitectura</h2><p>${spanishDense}</p></main></body></html>`;

    const frHtml = `<html lang="fr"><body><main><h1>Spécification</h1><h2>Architecture</h2><p>${"Les spécifications architecturales contemporaines nécessitent des implémentations déterministes extraordinairement sophistiquées pour garantir l'interopérabilité administrative internationale. ".repeat(
      3
    )}</p></main></body></html>`;

    const findings = await runContentAnalyzer(
      buildContext([
        buildPage("https://example.com/es", esHtml, "es-1"),
        buildPage("https://example.com/fr", frHtml, "fr-1"),
      ])
    );

    expect(findings.filter((f) => f.ruleId === "CNT-005")).toHaveLength(0);
  });
});

describe("CNT-006: Empty or placeholder copy", () => {
  it("passes pages with real non-empty content", async () => {
    const copy = makeSimpleEnglishWords(160);
    const html = `<html lang="en"><body><main><h1>Release Notes</h1><h2>Summary</h2><p>${copy}</p></main></body></html>`;

    const findings = await runContentAnalyzer(
      buildContext([buildPage("https://example.com/real-copy", html)])
    );
    expect(findings.filter((f) => f.ruleId === "CNT-006")).toHaveLength(0);
  });

  it("flags placeholder strings and highlights exact offending phrase in highlightToken", async () => {
    const filler = makeSimpleEnglishWords(160);
    const html = `<html lang="en"><body><main>
      <h1>Product Overview</h1>
      <h2>Roadmap</h2>
      <p>Lorem ipsum dolor sit amet, consectetur adipiscing elit. ${filler}</p>
      <p>Pricing section is Coming soon.</p>
      <h3>Specs</h3>
      <p>Latency target: TBD and [placeholder] value. Insert text here later. ${filler}</p>
      <div>Under construction</div>
    </main></body></html>`;

    const findings = await runContentAnalyzer(
      buildContext([buildPage("https://example.com/placeholders", html)])
    );
    const cnt006 = findings.filter((f) => f.ruleId === "CNT-006");

    expect(cnt006.length).toBeGreaterThanOrEqual(6);
    const tokens = cnt006.map((f) => f.highlightToken);
    expect(tokens).toContain("Lorem ipsum");
    expect(tokens).toContain("Coming soon");
    expect(tokens).toContain("TBD");
    expect(tokens).toContain("[placeholder]");
    expect(tokens).toContain("Insert text");
    expect(tokens).toContain("Under construction");
  });

  it("flags completely empty primary body or main element", async () => {
    const emptyBodyHtml = `<html lang="en"><body><main></main></body></html>`;
    const findings = await runContentAnalyzer(
      buildContext([buildPage("https://example.com/empty", emptyBodyHtml)])
    );
    const cnt006 = findings.filter((f) => f.ruleId === "CNT-006");

    expect(cnt006).toHaveLength(1);
    expect(cnt006[0].selector).toBe("main");
  });
});
