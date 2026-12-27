import { expect, test } from "bun:test";
import { createPublicPortfolioFilter } from "./public-portfolio";
import { parseLandingReadme } from "./parse-readme-markdown";

test("public projects remain verifiable when GitHub repository pages are unavailable", async () => {
  const filter = createPublicPortfolioFilter({
    fetchUpstream: async (input) => {
      if (!String(input).endsWith(".git/info/refs?service=git-upload-pack"))
        throw new Error("GitHub repository page timed out");
      return new Response("Git refs", {
        headers: {
          "Content-Type": "application/x-git-upload-pack-advertisement",
        },
      });
    },
  });
  const output = await filter(
    "## tools\n- **[visible](https://github.com/example/public)** — visible.",
  );
  expect(parseLandingReadme(output).map((project) => project.name)).toEqual([
    "visible",
  ]);
});

test("anonymous Git proof excludes inaccessible repositories without credentials or cached copy", async () => {
  const filter = createPublicPortfolioFilter({
    fetchUpstream: async (input, init) => {
      expect(new Headers(init?.headers).has("Authorization")).toBe(false);
      expect(String(input)).toContain(".git/info/refs?service=git-upload-pack");
      return String(input).includes("/public.git/")
        ? new Response("Git refs", {
            headers: {
              "Content-Type": "application/x-git-upload-pack-advertisement",
            },
          })
        : new Response(null, { status: 401 });
    },
  });
  const output = await filter(
    "## tools\n- **[visible](https://github.com/example/public)** — visible.\n- **[hidden](https://github.com/example/private)** — hidden.",
  );
  expect(parseLandingReadme(output).map((project) => project.name)).toEqual([
    "visible",
  ]);
  expect(output).not.toContain("hidden");
});

test("only explicitly curated, anonymously public repositories survive, including website associations", async () => {
  const filter = createPublicPortfolioFilter({
    fetchUpstream: async (input, init) => {
      expect(init?.method).toBe("GET");
      expect(new Headers(init?.headers).get("Authorization")).toBeNull();
      expect(new Headers(init?.headers).get("Cookie")).toBeNull();
      return new Response(null, {
        status: String(input).includes("/public.git/") ? 200 : 404,
        headers: {
          "Content-Type": "application/x-git-upload-pack-advertisement",
        },
      });
    },
  });
  const md = `## tools
- **[visible](https://github.com/example/public)** — public description.
- **[private alias](https://github.com/example/private)** — must disappear.
- **[private site](https://private-site.test)** — private source.
- **unlinked** — cannot establish public destination.

Related [not curated](https://github.com/example/other).
## libraries
- **[visible](https://github.com/example/public)** — duplicate.`;
  const output = await filter(
    md,
    new Map([["https://private-site.test", "example/private"]]),
  );
  expect(
    parseLandingReadme(output).map((project) => [
      project.name,
      project.category,
    ]),
  ).toEqual([["visible", "tools"]]);
  expect(output).not.toContain("must disappear");
  expect(output).not.toContain("private source");
  expect(output).not.toContain("not curated");
});

test("visibility expires and a repository made private disappears; errors never count as public", async () => {
  let now = 0;
  let status = 200;
  const filter = createPublicPortfolioFilter({
    now: () => now,
    fetchUpstream: async () =>
      new Response(null, {
        status,
        headers: {
          "Content-Type": "application/x-git-upload-pack-advertisement",
        },
      }),
  });
  const md =
    "## tools\n- **[tool](https://github.com/example/tool)** — description.";
  expect(parseLandingReadme(await filter(md))).toHaveLength(1);
  now = 60_000;
  status = 404;
  expect(await filter(md)).toBe("");
  now += 60_000;
  status = 429;
  await expect(filter(md)).rejects.toThrow("verification failed (429)");
});

test("repository moves stay anonymous and external/login redirects are rejected", async () => {
  const filter = createPublicPortfolioFilter({
    fetchUpstream: async (input) =>
      String(input).includes("/moved.git/")
        ? new Response(null, {
            status: 301,
            headers: {
              Location:
                "https://github.com/new/public.git/info/refs?service=git-upload-pack",
            },
          })
        : new Response(null, {
            status: 200,
            headers: {
              "Content-Type": "application/x-git-upload-pack-advertisement",
            },
          }),
  });
  expect(
    parseLandingReadme(
      await filter(
        "## tools\n- **[move](https://github.com/old/moved)** — moved.",
      ),
    ),
  ).toHaveLength(1);
  const rejected = createPublicPortfolioFilter({
    fetchUpstream: async () =>
      new Response(null, {
        status: 302,
        headers: { Location: "https://other.test/private" },
      }),
  });
  await expect(
    rejected(
      "## tools\n- **[tool](https://github.com/example/tool)** — description.",
    ),
  ).rejects.toThrow("redirect rejected");
});

test("a successful HTML login page is not public Git access", async () => {
  const filter = createPublicPortfolioFilter({
    fetchUpstream: async () =>
      new Response("Sign in", {
        headers: { "Content-Type": "text/html" },
      }),
  });
  await expect(
    filter(
      "## tools\n- **[tool](https://github.com/example/tool)** — private.",
    ),
  ).rejects.toThrow("verification failed (200)");
});
