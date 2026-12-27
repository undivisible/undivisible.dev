import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HomePrintRoot } from "../src/components/home/print/HomePrintRoot";
import { parseResumeMarkdown } from "../src/lib/parse-resume-markdown";
import { fontVariableCss } from "../src/app/layout";
import { fetchResumeMarkdown } from "./fetch-resume-markdown";

const publicDir = new URL("../public/", import.meta.url);

export async function buildResumeHtml() {
  const document = parseResumeMarkdown(await fetchResumeMarkdown());
  const body = renderToStaticMarkup(createElement(HomePrintRoot, { document }));
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Max Carter · Résumé</title><style>${fontVariableCss}
body { margin: 0; background: #f1f3f5; }
.resume-actions { max-width: 210mm; margin: 0 auto; padding: 16px 24px 0; display: flex; flex-wrap: wrap; gap: 8px 24px; font: 14px/1.5 var(--font-instrument-sans), sans-serif; }
.resume-actions a { color: #23303b; padding-block: 8px; text-underline-offset: 3px; }
.resume-actions a:focus-visible { outline: 2px solid #285d7b; outline-offset: 3px; }
@media (max-width: 840px) { body { background: #fff; } }
@media print { .resume-actions { display: none; } }
</style></head><body>
<nav class="resume-actions" aria-label="Résumé actions"><a href="/">Back to website</a><a href="/resume.pdf" download="Max-Carter-Resume.pdf">Download PDF</a></nav>
${body}</body></html>`;
  await Bun.write(new URL("resume.html", publicDir), html);
}

if (import.meta.main) {
  await buildResumeHtml();
  if (process.argv.includes("--pdf")) {
    const session = `resume-pdf-${process.pid}`;
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const path = new URL(request.url).pathname;
        if (
          path !== "/resume.html" &&
          !/^\/fonts\/[a-z0-9-]+\.woff2$/.test(path)
        )
          return new Response("Not found", { status: 404 });
        return new Response(Bun.file(new URL(path.slice(1), publicDir)));
      },
    });
    const run = async (...args: string[]) => {
      const result = await Bun.spawn(
        ["agent-browser", "--session", session, ...args],
        {
          stdout: "pipe",
          stderr: "inherit",
        },
      );
      if ((await result.exited) !== 0)
        throw new Error(`PDF browser failed: ${args[0]}`);
    };
    try {
      await run("open", `${server.url.origin}/resume.html`);
      await run("eval", "document.fonts.ready");
      await run("pdf", new URL("resume.pdf", publicDir).pathname);
    } finally {
      await run("close");
      await server.stop(true);
    }
    console.log("Wrote public/resume.pdf");
  }
}
