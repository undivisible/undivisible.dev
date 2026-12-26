import { createWalletAgent } from "./wallet-agent";
import { z } from "zod";

const chainRuntime = z.object({
  createBrowserChainBridge: z
    .function()
    .args(
      z.object({ url: z.string(), genesis: z.string() }),
      z.function().args(z.string()).returns(z.void()),
    )
    .returns(
      z.promise(
        z.object({
          feed: z.function().args(z.instanceof(Uint8Array)).returns(z.void()),
          close: z.function().args().returns(z.void()),
        }),
      ),
    ),
});

export type NexnetEmulator = {
  add_listener(name: string, handler: (arg: unknown) => void): void;
  bus: { send(name: string, data: unknown): void };
};

export type NexnetBridge = { close(): void };

export function nexnetGatewayUrl(
  configured: string | undefined,
  location: Pick<Location, "hostname" | "search" | "origin">,
): string | null {
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  const override = local
    ? new URLSearchParams(location.search).get("nexnet")
    : null;
  const value = override ?? configured ?? location.origin;
  if (!value) return null;
  try {
    const url = new URL(value);
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback))
      return null;
    return url.origin;
  } catch {
    return null;
  }
}

export async function attachNexnetBridge(
  emulator: NexnetEmulator,
  gatewayUrl: string | null,
  isCurrent: () => boolean,
): Promise<NexnetBridge | null> {
  if (!isCurrent()) return null;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const queue: Uint8Array[] = [];
  let guestLine = "";
  let pumping = false;
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let agent: { feed(bytes: Uint8Array): void; close(): void } | null = null;
  const waiting: Uint8Array[] = [];
  let waitingBytes = 0;
  let overflow = false;
  function pump() {
    const next = queue.shift();
    if (!next || closed || !isCurrent()) {
      queue.length = 0;
      pumping = false;
      return;
    }
    emulator.bus.send("virtio-console0-input-bytes", next);
    timer = setTimeout(pump, 2);
  }
  const send = (frame: string) => {
    if (closed || !isCurrent()) return;
    const bytes = encoder.encode(frame);
    for (let at = 0; at < bytes.length; at += 512)
      queue.push(bytes.slice(at, at + 512));
    if (!pumping) {
      pumping = true;
      pump();
    }
  };
  emulator.add_listener("virtio-console0-output-bytes", (bytes) => {
    if (closed || !isCurrent() || !(bytes instanceof Uint8Array)) return;
    if (agent) agent.feed(bytes);
    else if (!overflow) {
      waitingBytes += bytes.length;
      if (waitingBytes > 65_536) {
        overflow = true;
        waiting.length = 0;
      } else waiting.push(bytes.slice());
    }
  });
  let handleFrame: (frame: unknown) => void = () => undefined;
  function feedLegacy(bytes: Uint8Array) {
    guestLine += decoder.decode(bytes, { stream: true });
    let newline = guestLine.indexOf("\n");
    while (newline !== -1) {
      const line = guestLine.slice(0, newline).replace(/\r$/, "");
      guestLine = guestLine.slice(newline + 1);
      if (line.startsWith("@@nexnet ")) {
        try {
          handleFrame(JSON.parse(line.slice(9)));
        } catch {
          /* Ignore malformed serial frames. */
        }
      }
      newline = guestLine.indexOf("\n");
    }
    if (guestLine.length > 65_536) guestLine = "";
  }
  const chainUrl = process.env.NEXT_PUBLIC_NEXNET_CHAIN_URL;
  const genesis = process.env.NEXT_PUBLIC_NEXNET_CHAIN_GENESIS;
  try {
    if (chainUrl !== undefined || genesis !== undefined) {
      if (!chainUrl || !genesis)
        throw new Error(
          "Set both the Nexnet chain URL and independently pinned genesis",
        );
      const moduleUrl = "/nexnet/chain-bridge.js";
      const loaded: unknown = await import(moduleUrl);
      agent = await chainRuntime
        .parse(loaded)
        .createBrowserChainBridge({ url: chainUrl, genesis }, send);
    } else {
      const legacy = createWalletAgent(gatewayUrl, send);
      handleFrame = (frame) => {
        void legacy.handle(frame);
      };
      agent = { feed: feedLegacy, close: () => legacy.close() };
    }
  } catch (error) {
    const message = `Nexnet chain unavailable: ${error instanceof Error ? error.message.slice(0, 300) : "initialization failed"}`;
    handleFrame = (frame) => {
      const request = z
        .object({ id: z.union([z.number(), z.string()]) })
        .safeParse(frame);
      if (request.success)
        send(
          `@@nexnet ${JSON.stringify({ id: request.data.id, ok: false, error: { code: "unconfigured", message } })}\n`,
        );
    };
    agent = { feed: feedLegacy, close: () => undefined };
  }
  if (!isCurrent()) {
    closed = true;
    agent.close();
    waiting.length = 0;
    return null;
  }
  for (const bytes of waiting) agent.feed(bytes);
  waiting.length = 0;
  if (overflow)
    send(
      `@@nexnet ${JSON.stringify({ event: "error", code: "invalid", message: "Terminal input exceeded the startup buffer; retry" })}\n`,
    );
  return {
    close() {
      closed = true;
      clearTimeout(timer);
      queue.length = 0;
      agent.close();
    },
  };
}
