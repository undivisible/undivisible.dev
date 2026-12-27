import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HomePrintRoot } from "@/components/home/print/HomePrintRoot";
import { resumeDoc } from "./resume-document";
import { parseResumeMarkdown } from "@/lib/parse-resume-markdown";
import {
  formatLinguistLanguages,
  githubRepoPathFromHref,
} from "@/lib/profile-readme";

test("the résumé keeps systems projects and omits private contact details", () => {
  expect(resumeDoc.projectSections.map((section) => section.title)).toEqual([
    "Selected systems projects",
  ]);
  expect(
    resumeDoc.projectSections.flatMap((section) =>
      section.items.map((item) => item.name),
    ),
  ).toEqual([
    "Oppo/OnePlus firmware recovery",
    "Mainrun",
    "Inauguration",
    "Lyceus",
    "Space",
    "Wax",
    "Alpenglow",
    "Crepuscularity",
    "Cupboard",
  ]);
  expect(resumeDoc.contact).toContainEqual([
    "Location",
    "Kuala Lumpur, Malaysia · Hong Kong",
  ]);
  expect(resumeDoc.contact.some(([label]) => label === "Phone")).toBe(false);
});

test("the published résumé renders technical differentiators and personal details", () => {
  const html = renderToStaticMarkup(createElement(HomePrintRoot));
  for (const text of [
    "Oppo/OnePlus firmware recovery",
    "boot, IMEI and modem functionality",
    "from-scratch C++/MLX GPT training pipeline",
    "0.9746 validation loss",
    "44.4% below baseline",
    "public GitHub forks",
    "祁明思",
    "Community Leadership &amp; Volunteering",
    "Volunteer Technical Director &amp; Board Member",
    "Community Outreach Volunteer",
    "Volunteer English Teacher",
    "Open-Source Contributor",
    "GPUI and Helium",
    "Republic of Karelia",
    "Cantonese",
    "Phenomenology",
    "15th nationally",
  ]) {
    expect(html).toContain(text);
  }
  expect(html).not.toContain("Petrozavodsk");
  expect(html).not.toContain("self-reported");
  expect(html).not.toContain("FP32 KV-cached inference versus Python MLX");
});

test("the résumé retains experience dates without the product packaging catalog", () => {
  expect(resumeDoc.experience.map((job) => job.time)).toEqual(
    expect.arrayContaining([
      "October 2026 - present",
      "August 2026 - present",
      "July 2026 - October 2026",
      "February 2026 - June 2026",
      "October 2024 - present",
    ]),
  );

  const gizzmo = resumeDoc.experience.find(
    (job) => job.org === "Gizzmo Electronics",
  );
  expect(gizzmo?.subsections).toEqual([]);
  expect(gizzmo?.bullets.join(" ")).toContain("firmware integration");
  expect(
    resumeDoc.experience.some(
      (job) => job.org === "The Software Company of Hong Kong",
    ),
  ).toBe(false);
});

test("résumé parsing preserves description links while extracting stack emphasis", () => {
  const document = parseResumeMarkdown(`# Fixture

**Engineer** · [website](https://example.test)

Summary.

## Contact

## Experience

### Engineer — Example

_2026 - present_

**Products**

- **[B1](https://example.test/b1)** — Package with **online [instructions](https://example.test/b1/instructions)**. _Built with: Rust, Swift._
`);
  const item = document.experience
    .flatMap((job) => job.subsections)
    .flatMap((section) => section.items)
    .find((item) => item.name === "B1");
  expect(item?.desc).toBe("Package with online instructions.");
  expect(item?.stack).toBe("Rust, Swift.");
  expect(item?.href).toBe("https://example.test/b1");
  expect(item?.descSegments).toContainEqual({
    type: "link",
    label: "instructions",
    href: "https://example.test/b1/instructions",
  });
  expect(
    item?.descSegments.some(
      (segment) => segment.type === "text" && segment.value.includes("**"),
    ),
  ).toBe(false);
});

test("readme project stacks use GitHub Linguist language order", () => {
  expect(
    githubRepoPathFromHref("https://github.com/undivisible/svelte-streamdown"),
  ).toBe("undivisible/svelte-streamdown");
  expect(
    formatLinguistLanguages({
      TypeScript: 1526090,
      MDX: 175302,
      HTML: 19505,
      CSS: 11732,
      JavaScript: 4073,
      Svelte: 3060,
    }),
  ).toBe("TypeScript, MDX, HTML, CSS, JavaScript, Svelte.");
});

test("Arkie experience keeps the role summary without the detailed product list", () => {
  const arkie = resumeDoc.experience.find(
    (job) => job.org === "The Arkie Company",
  );
  expect(arkie?.bullets.join(" ")).toContain("technical direction");
  expect(arkie?.subsections).toEqual([]);
});
