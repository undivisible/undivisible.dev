import { describe, expect, spyOn, test } from "bun:test";
import { attachNexnetBridge, nexnetGatewayUrl } from "./nexnet-bridge";

const prod = {
  hostname: "undivisible.dev",
  search: "",
  origin: "https://undivisible.dev",
};
const local = (search: string) => ({
  hostname: "127.0.0.1",
  search,
  origin: "http://127.0.0.1:4321",
});

describe("nexnetGatewayUrl", () => {
  test("uses the internal same-origin server by default; an empty override disables it", () => {
    expect(nexnetGatewayUrl(undefined, prod)).toBe("https://undivisible.dev");
    expect(nexnetGatewayUrl("", prod)).toBeNull();
  });

  test("uses the configured https origin and drops any path", () => {
    expect(nexnetGatewayUrl("https://chat.example.test/v1/x", prod)).toBe(
      "https://chat.example.test",
    );
  });

  test("refuses plain http and junk for non-loopback gateways", () => {
    expect(nexnetGatewayUrl("http://chat.example.test", prod)).toBeNull();
    expect(nexnetGatewayUrl("javascript:alert(1)", prod)).toBeNull();
    expect(nexnetGatewayUrl("not a url", prod)).toBeNull();
  });

  test("allows loopback http for local development", () => {
    expect(nexnetGatewayUrl("http://127.0.0.1:8799", prod)).toBe(
      "http://127.0.0.1:8799",
    );
  });

  test("the query override only works on a local host", () => {
    expect(
      nexnetGatewayUrl(undefined, local("?nexnet=http://127.0.0.1:9000")),
    ).toBe("http://127.0.0.1:9000");
    expect(
      nexnetGatewayUrl(undefined, {
        hostname: "undivisible.dev",
        search: "?nexnet=https://evil.example.test",
        origin: "https://undivisible.dev",
      }),
    ).toBe("https://undivisible.dev");
    expect(
      nexnetGatewayUrl("https://chat.example.test", {
        hostname: "undivisible.dev",
        search: "?nexnet=https://evil.example.test",
        origin: "https://undivisible.dev",
      }),
    ).toBe("https://chat.example.test");
  });
});

describe("nexnetGatewayUrl loopback", () => {
  test("accepts IPv6 loopback over http", () => {
    expect(
      nexnetGatewayUrl("http://[::1]:8787", {
        hostname: "undivisible.dev",
        search: "",
        origin: "https://undivisible.dev",
      }),
    ).toBe("http://[::1]:8787");
  });
});

test("partial chain configuration reports an error without falling back to the site authority", async () => {
  const beforeUrl = process.env.NEXT_PUBLIC_NEXNET_CHAIN_URL;
  const beforeGenesis = process.env.NEXT_PUBLIC_NEXNET_CHAIN_GENESIS;
  const fetcher = spyOn(globalThis, "fetch").mockRejectedValue(
    new Error("Gateway must not be contacted"),
  );
  try {
    for (const missing of ["url", "genesis"]) {
      if (missing === "url") delete process.env.NEXT_PUBLIC_NEXNET_CHAIN_URL;
      else process.env.NEXT_PUBLIC_NEXNET_CHAIN_URL = "https://chain.example";
      if (missing === "genesis")
        delete process.env.NEXT_PUBLIC_NEXNET_CHAIN_GENESIS;
      else process.env.NEXT_PUBLIC_NEXNET_CHAIN_GENESIS = "{}";
      let receive: ((bytes: unknown) => void) | undefined;
      let output = "";
      const decoder = new TextDecoder();
      const bridge = await attachNexnetBridge(
        {
          add_listener(_name, handler) {
            receive = handler;
          },
          bus: {
            send(_name, bytes) {
              if (bytes instanceof Uint8Array)
                output += decoder.decode(bytes, { stream: true });
            },
          },
        },
        "https://old-authority.example",
        () => true,
      );
      try {
        receive?.(
          new TextEncoder().encode('@@nexnet {"id":1,"cmd":"hello"}\n'),
        );
        for (let attempt = 0; attempt < 50 && !output.endsWith("\n"); attempt++)
          await Bun.sleep(10);
        expect(JSON.parse(output.slice(9))).toMatchObject({
          id: 1,
          ok: false,
          error: {
            code: "unconfigured",
            message: expect.stringContaining("independently pinned genesis"),
          },
        });
      } finally {
        bridge?.close();
      }
    }
    expect(fetcher).not.toHaveBeenCalled();
  } finally {
    fetcher.mockRestore();
    if (beforeUrl === undefined)
      delete process.env.NEXT_PUBLIC_NEXNET_CHAIN_URL;
    else process.env.NEXT_PUBLIC_NEXNET_CHAIN_URL = beforeUrl;
    if (beforeGenesis === undefined)
      delete process.env.NEXT_PUBLIC_NEXNET_CHAIN_GENESIS;
    else process.env.NEXT_PUBLIC_NEXNET_CHAIN_GENESIS = beforeGenesis;
  }
});
