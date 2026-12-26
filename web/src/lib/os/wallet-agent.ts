import { z } from "zod";
import { getAddress, isAddress, stringToHex } from "viem";
import { parseSiweMessage, validateSiweMessage } from "viem/siwe";
import { sha256 } from "@noble/hashes/sha256";
import {
  generateKeyPair,
  generateSigningKeyPair,
  randomBytes,
  sign,
} from "@nexnet/crypto";
import {
  cdeEncode,
  eventToJson,
  fromHex,
  signEvent,
  toBase64Url,
  toHex,
} from "@nexnet/protocol";

const hex32 = z.string().regex(/^[0-9a-f]{64}$/);
const certificateSchema = z.object({
  accountId: hex32,
  deviceId: hex32,
  deviceSigningPublicKey: hex32,
  deviceEncryptionPublicKey: hex32,
  issuedAt: z.number().int(),
  expiresAt: z.number().int(),
  capabilities: z.literal(1),
  rootSignature: z.string(),
});
const sessionSchema = z.object({
  token: z.string(),
  identityId: hex32,
  deviceId: hex32,
  address: z.string().refine(isAddress),
  method: z.literal("ethereum"),
  expiresAt: z.number().int(),
  nextSequence: z.number().int().positive(),
  owner: z.boolean(),
});
const requestSchema = z
  .object({ id: z.number().int().nonnegative(), cmd: z.string() })
  .passthrough();
type Provider = {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
  on?(event: string, listener: (...args: unknown[]) => void): void;
  removeListener?(event: string, listener: (...args: unknown[]) => void): void;
};
const providerSchema = z.custom<Provider>(
  (value): value is Provider =>
    typeof value === "object" &&
    value !== null &&
    "request" in value &&
    typeof value.request === "function" &&
    (!("on" in value) || typeof value.on === "function") &&
    (!("removeListener" in value) ||
      typeof value.removeListener === "function"),
);
const announcement = z.object({
  info: z.object({ uuid: z.string().uuid(), name: z.string().min(1).max(80) }),
  provider: providerSchema,
});

/** Browser-wallet account; only a disposable session signing key lives in this page. */
export function createWalletAgent(
  gatewayUrl: string | null,
  send: (frame: string) => void,
) {
  const providers = new Map<string, Provider>();
  const providerIds = new Set<string>();
  let closed = false;
  let busy = false;
  let generation = 0;
  let session:
    | (z.infer<typeof sessionSchema> & { secretKey: Uint8Array })
    | null = null;
  let selected: Provider | null = null;
  let socket: WebSocket | null = null;
  let reconnect: ReturnType<typeof setTimeout> | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  let subscribed: string[] = [];
  let ownerConfigured: boolean | null = null;
  let online = false;
  const emit = (frame: object) => {
    if (!closed) send(`@@nexnet ${JSON.stringify(frame)}\n`);
  };
  const state = () => ({
    gateway: {
      status: !gatewayUrl ? "unconfigured" : online ? "online" : "offline",
      url: gatewayUrl,
    },
    identity: session
      ? {
          id: session.identityId,
          short: `${session.address.slice(0, 8)}…${session.address.slice(-4)}`,
          username: null,
        }
      : null,
    session: session
      ? { method: "extension wallet", expiresAt: session.expiresAt }
      : null,
    walletAddress: session?.address ?? null,
    owner: session?.owner ?? false,
    ownerConfigured,
  });
  async function api(path: string, body?: object, token?: string) {
    if (!gatewayUrl) throw new Error("No Nexnet gateway configured.");
    const response = await fetch(`${gatewayUrl}${path}`, {
      method: body ? "POST" : "GET",
      signal: AbortSignal.timeout(15_000),
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    online = true;
    const value: unknown = await response.json();
    if (!response.ok) {
      if (response.status === 401 && token && token === session?.token)
        void disconnect();
      const error = z
        .object({ error: z.object({ message: z.string() }) })
        .safeParse(value);
      throw new Error(
        error.success ? error.data.error.message : "Nexnet request failed.",
      );
    }
    return value;
  }
  const ready = gatewayUrl
    ? api("/v1/info")
        .then((value) => {
          ownerConfigured = z
            .object({ ownerConfigured: z.boolean() })
            .parse(value).ownerConfigured;
        })
        .catch(() => {
          online = false;
        })
    : Promise.resolve();
  const announced = (event: Event) => {
    if (!(event instanceof CustomEvent)) return;
    const result = announcement.safeParse(event.detail);
    if (!result.success) return;
    const { info, provider } = result.data;
    if (providerIds.has(info.uuid)) return;
    providerIds.add(info.uuid);
    let label = info.name;
    for (let number = 2; providers.has(label); number++)
      label = `${info.name} (${number})`;
    providers.set(label, provider);
  };
  window.addEventListener("eip6963:announceProvider", announced);
  window.dispatchEvent(new Event("eip6963:requestProvider"));
  const discovery = new Promise<void>((resolve) =>
    setTimeout(() => {
      if (!providers.size && "ethereum" in window) {
        const fallback = providerSchema.safeParse(window.ethereum);
        if (fallback.success) providers.set("Browser wallet", fallback.data);
      }
      resolve();
    }, 250),
  );
  function changed() {
    void disconnect();
  }
  function stopSocket() {
    clearTimeout(reconnect);
    const previous = socket;
    socket = null;
    previous?.close();
  }
  function stream() {
    stopSocket();
    if (!gatewayUrl || !subscribed.length || closed) return;
    const ws = new WebSocket(`${gatewayUrl.replace(/^http/, "ws")}/v1/stream`);
    socket = ws;
    ws.onopen = () =>
      ws.send(JSON.stringify({ token: session?.token, channels: subscribed }));
    ws.onmessage = (event) => {
      if (socket !== ws || typeof event.data !== "string") return;
      try {
        const frame: unknown = JSON.parse(event.data);
        const message = z
          .object({
            event: z.literal("message"),
            channel: z.string(),
            message: z.unknown(),
          })
          .safeParse(frame);
        if (message.success) emit(message.data);
        const revoked = z
          .object({ event: z.literal("revoked") })
          .safeParse(frame);
        if (revoked.success) void disconnect();
      } catch {
        /* Ignore non-protocol stream frames. */
      }
    };
    ws.onclose = () => {
      if (socket === ws && !closed) reconnect = setTimeout(stream, 3_000);
    };
  }
  function clearSession() {
    generation++;
    clearTimeout(expiry);
    session?.secretKey.fill(0);
    session = null;
    for (const event of ["accountsChanged", "chainChanged", "disconnect"])
      selected?.removeListener?.(event, changed);
    selected = null;
  }
  async function disconnect() {
    const previous = session;
    clearSession();
    emit({ event: "state", state: state() });
    stream();
    if (previous)
      await api("/v1/auth/logout", {}, previous.token).catch(() => undefined);
  }
  async function connect(method: unknown) {
    const provider =
      typeof method === "string" ? providers.get(method) : undefined;
    if (!provider)
      throw new Error(
        "No wallet detected. Install an Ethereum wallet extension, or open this site in your phone wallet's browser.",
      );
    await disconnect();
    const attempt = generation;
    const accounts = z
      .array(z.string().refine(isAddress))
      .nonempty()
      .parse(await provider.request({ method: "eth_requestAccounts" }));
    const address = getAddress(accounts[0]);
    const chainHex = z
      .string()
      .regex(/^0x[0-9a-f]+$/i)
      .parse(await provider.request({ method: "eth_chainId" }));
    const chainId = Number.parseInt(chainHex.slice(2), 16);
    const signing = generateSigningKeyPair();
    const deviceId = toHex(randomBytes(32));
    const encryption = generateKeyPair();
    const encryptionKey = toHex(encryption.publicKey);
    encryption.secretKey.fill(0);
    let verifiedToken: string | null = null;
    selected = provider;
    for (const event of ["accountsChanged", "chainChanged", "disconnect"])
      provider.on?.(event, changed);
    try {
      const challenge = z
        .object({
          challengeId: z.string(),
          message: z.string(),
          certificate: certificateSchema,
        })
        .parse(
          await api("/v1/auth/ethereum/challenge", {
            address,
            chainId,
            deviceId,
            signingKey: toHex(signing.publicKey),
            encryptionKey,
          }),
        );
      const certificate = challenge.certificate;
      const message = parseSiweMessage(challenge.message);
      const commitment = toHex(
        sha256(new TextEncoder().encode(JSON.stringify(certificate))),
      );
      if (
        !validateSiweMessage({
          message,
          address,
          domain: location.host,
          time: new Date(),
        }) ||
        message.uri !== location.origin ||
        message.chainId !== chainId ||
        message.resources?.length !== 1 ||
        message.resources[0] !==
          `urn:nexnet:certificate:sha256:${commitment}` ||
        certificate.deviceId !== deviceId ||
        certificate.deviceSigningPublicKey !== toHex(signing.publicKey) ||
        certificate.deviceEncryptionPublicKey !== encryptionKey ||
        certificate.expiresAt <= Date.now() ||
        certificate.expiresAt > Date.now() + 12 * 60 * 60_000
      ) {
        throw new Error(
          "Nexnet returned a sign-in request for a different site or device.",
        );
      }
      const signature = z.string().parse(
        await provider.request({
          method: "personal_sign",
          params: [stringToHex(challenge.message), address],
        }),
      );
      if (attempt !== generation || closed)
        throw new Error("Wallet changed or disconnected. Connect again.");
      const result = sessionSchema.parse(
        await api("/v1/auth/ethereum/verify", {
          challengeId: challenge.challengeId,
          signature,
          deviceSignature: toBase64Url(
            sign(
              signing.secretKey,
              new TextEncoder().encode(challenge.message),
            ),
          ),
        }),
      );
      verifiedToken = result.token;
      if (
        result.address.toLowerCase() !== address.toLowerCase() ||
        result.identityId !== certificate.accountId ||
        result.deviceId !== deviceId ||
        attempt !== generation ||
        closed
      ) {
        throw new Error("Wallet changed or disconnected. Connect again.");
      }
      session = { ...result, secretKey: signing.secretKey };
      expiry = setTimeout(
        () => void disconnect(),
        Math.max(0, result.expiresAt - Date.now()),
      );
      stream();
      emit({ event: "state", state: state() });
      return state();
    } catch (error) {
      if (verifiedToken)
        await api("/v1/auth/logout", {}, verifiedToken).catch(() => undefined);
      signing.secretKey.fill(0);
      if (selected === provider) clearSession();
      throw error;
    }
  }
  async function forget() {
    await disconnect();
    await new Promise<void>((resolve, reject) => {
      const removal = indexedDB.deleteDatabase("nexnet");
      removal.onsuccess = () => resolve();
      removal.onerror = () => reject(removal.error);
      removal.onblocked = () =>
        reject(
          new Error(
            "Close other Nexnet tabs, then retry removing the old account data.",
          ),
        );
    });
    return state();
  }
  async function handle(frame: unknown) {
    const parsed = requestSchema.safeParse(frame);
    if (!parsed.success || closed) return;
    const request = parsed.data;
    const accountAction = ["signin", "signout", "identity.forget"].includes(
      request.cmd,
    );
    if (accountAction && busy) {
      emit({
        id: request.id,
        ok: false,
        error: {
          code: "invalid",
          message: "Finish the current wallet prompt first.",
        },
      });
      return;
    }
    if (accountAction) busy = true;
    try {
      await ready;
      let result: unknown;
      switch (request.cmd) {
        case "hello":
          await discovery;
          result = {
            agent: "nexnet-agent",
            protocol: 1,
            browserAccount: true,
            methods: [...providers.keys()],
          };
          break;
        case "state":
          result = state();
          break;
        case "signin":
          result = await connect(request.method);
          break;
        case "signout":
          await disconnect();
          result = state();
          break;
        case "identity.forget":
          result = await forget();
          break;
        case "identity.copy":
          if (!session) throw new Error("Connect a wallet first.");
          await navigator.clipboard.writeText(session.identityId);
          result = null;
          break;
        case "history": {
          const channel = z.enum(["updates", "public"]).parse(request.channel);
          const limit = z
            .number()
            .int()
            .min(1)
            .max(200)
            .parse(request.limit ?? 50);
          result = await api(`/v1/channels/${channel}/messages?limit=${limit}`);
          break;
        }
        case "subscribe":
          subscribed = z
            .array(z.enum(["updates", "public"]))
            .nonempty()
            .parse(request.channels);
          stream();
          result = { channels: subscribed };
          break;
        case "post": {
          const channel = z.enum(["updates", "public"]).parse(request.channel);
          const body = z
            .string()
            .trim()
            .min(1)
            .refine((value) => new TextEncoder().encode(value).length <= 2000)
            .parse(request.body);
          const current = session;
          if (!current || current.expiresAt <= Date.now())
            throw new Error("Connect your wallet before posting.");
          const event = signEvent(
            {
              protocolVersion: 1,
              eventType: "channel.post",
              authorIdentityId: fromHex(current.identityId),
              authorDeviceId: fromHex(current.deviceId),
              createdAt: Date.now(),
              sequence: current.nextSequence++,
              parentIds: [],
              payload: cdeEncode({ channel, body }),
            },
            current.secretKey,
          );
          result = await api(
            `/v1/channels/${channel}/messages`,
            { event: eventToJson(event) },
            current.token,
          );
          break;
        }
        default:
          throw new Error(
            "Use an external wallet to connect. The site no longer creates browser-held accounts.",
          );
      }
      emit({ id: request.id, ok: true, result });
    } catch (error) {
      emit({
        id: request.id,
        ok: false,
        error: {
          code: "invalid",
          message:
            error instanceof Error ? error.message : "Nexnet request failed.",
        },
      });
    } finally {
      if (accountAction) busy = false;
    }
  }
  return {
    handle,
    close() {
      closed = true;
      window.removeEventListener("eip6963:announceProvider", announced);
      stopSocket();
      void disconnect();
    },
  };
}
