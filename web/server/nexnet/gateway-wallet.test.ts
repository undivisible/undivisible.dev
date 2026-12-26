import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { z } from "zod";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { generateSigningKeyPair, randomBytes, sign } from "@nexnet/crypto";
import {
  cdeEncode,
  eventToJson,
  fromHex,
  signEvent,
  toBase64Url,
  toHex,
} from "@nexnet/protocol";
import { DevChainClient } from "./chain";
import { configFromEnv } from "./config";
import { Gateway } from "./gateway";
import { Store } from "./store";

const session = z.object({
  token: z.string(),
  identityId: z.string(),
  deviceId: z.string(),
  address: z.string(),
  owner: z.boolean(),
});

test("external wallet reconnects without browser storage, signs posts and revokes disconnected sessions", async () => {
  const db = new Database(":memory:");
  // Exercise the production SQL against SQLite; only the Workers storage interface is adapted.
  const storage = {
    sql: {
      exec(sql: string, ...bindings: (string | number | null)[]) {
        if (sql.includes("CREATE TABLE")) {
          db.exec(sql);
          return;
        }
        const rows = db.query(sql).all(...bindings);
        return { toArray: () => rows, one: () => rows[0] };
      },
    },
    transactionSync<T>(fn: () => T) {
      return db.transaction(fn)();
    },
  } as unknown as DurableObjectStorage;
  const config = configFromEnv({
    NEXNET_MODE: "dev-chain",
    NEXNET_AUDIENCE: "https://wallet.test",
    NEXNET_ORIGINS: "https://wallet.test",
  });
  let now = Date.now();
  config.now = () => now;
  const store = new Store(storage);
  const chain = new DevChainClient();
  let gateway = new Gateway(config, chain, store);
  const wallet = privateKeyToAccount(generatePrivateKey());
  const otherWallet = privateKeyToAccount(generatePrivateKey());
  const transport = {
    upgrade: () => false,
    requestIP: () => ({ address: "127.0.0.1" }),
  };
  async function request(path: string, body?: object, token?: string) {
    const response = await gateway.handle(
      new Request(`https://wallet.test${path}`, {
        method: body ? "POST" : "GET",
        headers: {
          "content-type": "application/json",
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
      transport,
    );
    const bodyValue: unknown = await response.json();
    return { status: response.status, body: bodyValue };
  }
  async function challenge(chainId = 1) {
    const signing = generateSigningKeyPair();
    const deviceId = toHex(randomBytes(32));
    const response = await request("/v1/auth/ethereum/challenge", {
      address: wallet.address,
      chainId,
      deviceId,
      signingKey: toHex(signing.publicKey),
      encryptionKey: toHex(randomBytes(32)),
    });
    expect(response.status).toBe(200);
    return {
      ...z
        .object({ challengeId: z.string(), message: z.string() })
        .parse(response.body),
      signing,
      deviceId,
    };
  }
  async function proof(
    input: Awaited<ReturnType<typeof challenge>>,
    signer = wallet,
  ) {
    return {
      challengeId: input.challengeId,
      signature: await signer.signMessage({ message: input.message }),
      deviceSignature: toBase64Url(
        sign(input.signing.secretKey, new TextEncoder().encode(input.message)),
      ),
    };
  }
  try {
    const first = await challenge();
    expect(first.message).toContain("wallet.test wants you to sign in");
    expect(first.message).toContain("urn:nexnet:certificate:sha256:");
    // Reconstruct the gateway before verification: the nonce and its device binding must survive.
    gateway = new Gateway(config, chain, new Store(storage));
    const firstProof = await proof(first);
    const connected = await request("/v1/auth/ethereum/verify", firstProof);
    expect(connected.status).toBe(201);
    const { token, identityId, address } = session.parse(connected.body);
    expect(address).toBe(wallet.address);
    expect((await request("/v1/auth/ethereum/verify", firstProof)).status).toBe(
      401,
    );
    const event = signEvent(
      {
        protocolVersion: 1,
        eventType: "channel.post",
        authorIdentityId: fromHex(identityId),
        authorDeviceId: fromHex(first.deviceId),
        createdAt: now,
        sequence: 1,
        parentIds: [],
        payload: cdeEncode({
          channel: "public",
          body: "A wallet-owned account",
        }),
      },
      first.signing.secretKey,
    );
    const posted = await request(
      "/v1/channels/public/messages",
      { event: eventToJson(event) },
      token,
    );
    expect(posted.status).toBe(201);
    expect(
      z
        .object({
          message: z.object({ author: z.object({ short: z.string() }) }),
        })
        .parse(posted.body).message.author.short,
    ).toBe(`${wallet.address.slice(0, 8)}…${wallet.address.slice(-4)}`);
    const updates = signEvent(
      {
        ...event,
        sequence: 2,
        payload: cdeEncode({ channel: "updates", body: "Not an owner" }),
      },
      first.signing.secretKey,
    );
    expect(
      (
        await request(
          "/v1/channels/updates/messages",
          { event: eventToJson(updates) },
          token,
        )
      ).status,
    ).toBe(403);
    expect((await request("/v1/auth/logout", {}, token)).status).toBe(200);
    expect((await request("/v1/session", undefined, token)).status).toBe(401);
    const second = await challenge(137);
    const reconnected = await request(
      "/v1/auth/ethereum/verify",
      await proof(second),
    );
    expect(reconnected.status).toBe(201);
    const restored = session.parse(reconnected.body);
    expect(restored.identityId).toBe(identityId);
    expect(restored.deviceId).not.toBe(first.deviceId);
    config.ownerIdentity = identityId;
    const owned = await challenge();
    const owner = await request("/v1/auth/ethereum/verify", await proof(owned));
    const ownerSession = session.parse(owner.body);
    expect(ownerSession.owner).toBe(true);
    const announcement = signEvent(
      {
        protocolVersion: 1,
        eventType: "channel.post",
        authorIdentityId: fromHex(identityId),
        authorDeviceId: fromHex(owned.deviceId),
        createdAt: now,
        sequence: 1,
        parentIds: [],
        payload: cdeEncode({ channel: "updates", body: "Owner announcement" }),
      },
      owned.signing.secretKey,
    );
    expect(
      (
        await request(
          "/v1/channels/updates/messages",
          { event: eventToJson(announcement) },
          ownerSession.token,
        )
      ).status,
    ).toBe(201);
    const wrongWallet = await challenge();
    expect(
      (
        await request(
          "/v1/auth/ethereum/verify",
          await proof(wrongWallet, otherWallet),
        )
      ).status,
    ).toBe(401);
    const wrongDevice = await challenge();
    const wrongProof = await proof(wrongDevice);
    wrongProof.deviceSignature = toBase64Url(
      sign(
        generateSigningKeyPair().secretKey,
        new TextEncoder().encode(wrongDevice.message),
      ),
    );
    expect((await request("/v1/auth/ethereum/verify", wrongProof)).status).toBe(
      401,
    );
    const expired = await challenge();
    const expiredProof = await proof(expired);
    now += 120_001;
    expect(
      (await request("/v1/auth/ethereum/verify", expiredProof)).status,
    ).toBe(401);
    now += 12 * 60 * 60_000;
    expect(
      (await request("/v1/session", undefined, restored.token)).status,
    ).toBe(401);
  } finally {
    db.close();
  }
});
