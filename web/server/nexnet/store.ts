// Adapted from tschk/nexnet, ISC. See vendor/LICENSE and vendor/README.md.

// Preserve the upstream store's synchronous transactions using DO SQLite.
class Database {
  constructor(private storage: DurableObjectStorage) {}
  exec(sql: string) {
    this.storage.sql.exec(sql);
  }
  query(sql: string) {
    return {
      get: (...args: (string | number | null)[]): unknown =>
        this.storage.sql.exec(sql, ...args).toArray()[0] ?? null,
      all: (...args: (string | number | null)[]): unknown[] =>
        this.storage.sql.exec(sql, ...args).toArray(),
      run: (...args: (string | number | null)[]) => {
        this.storage.sql.exec(sql, ...args);
        return {
          lastInsertRowid: this.storage.sql
            .exec("SELECT last_insert_rowid() AS id")
            .one().id,
        };
      },
    };
  }
  transaction<T>(callback: () => T) {
    return () => this.storage.transactionSync(callback);
  }
  close() {}
}

export interface StoredMessage {
  seq: number;
  channel: string;
  eventId: string;
  identity: string;
  device: string;
  createdAt: number;
  receivedAt: number;
  body: string;
}

export interface StoredSession {
  tokenHash: string;
  identity: string;
  device: string;
  method: string;
  expiresAt: number;
}

export type InsertResult = "duplicate" | "stale_sequence";

export class Store {
  private readonly db: Database;

  constructor(storage: DurableObjectStorage) {
    this.db = new Database(storage);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS messages (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        channel TEXT NOT NULL,
        event_id TEXT NOT NULL UNIQUE,
        identity TEXT NOT NULL,
        device TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        received_at INTEGER NOT NULL,
        device_sequence INTEGER NOT NULL,
        body TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS messages_channel_seq ON messages (channel, seq);
      CREATE TABLE IF NOT EXISTS device_sequences (
        device TEXT PRIMARY KEY,
        last_sequence INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        identity TEXT NOT NULL,
        device TEXT NOT NULL,
        method TEXT NOT NULL,
        expires_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS sessions_identity ON sessions (identity);
      CREATE TABLE IF NOT EXISTS ethereum_challenges (
        id TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        expires_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS ethereum_devices (
        token_hash TEXT PRIMARY KEY,
        certificate TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS ethereum_identities (
        identity TEXT PRIMARY KEY,
        address TEXT NOT NULL UNIQUE
      );
    `);
  }

  lastSequence(sequenceKey: string): number {
    const row = this.db
      .query(
        "SELECT last_sequence AS value FROM device_sequences WHERE device = ?",
      )
      .get(sequenceKey) as {
      value: number;
    } | null;
    return row?.value ?? 0;
  }

  hasEvent(eventId: string): boolean {
    return (
      this.db
        .query("SELECT 1 AS one FROM messages WHERE event_id = ?")
        .get(eventId) !== null
    );
  }

  insertMessage(
    message: Omit<StoredMessage, "seq">,
    deviceSequence: number,
  ): InsertResult | StoredMessage {
    const run = this.db.transaction((): InsertResult | StoredMessage => {
      if (this.hasEvent(message.eventId)) return "duplicate";
      const sequenceKey = `${message.identity}:${message.device}`;
      if (deviceSequence <= this.lastSequence(sequenceKey))
        return "stale_sequence";
      const result = this.db
        .query(
          `INSERT INTO messages (channel, event_id, identity, device, created_at, received_at, device_sequence, body)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          message.channel,
          message.eventId,
          message.identity,
          message.device,
          message.createdAt,
          message.receivedAt,
          deviceSequence,
          message.body,
        );
      this.db
        .query(
          `INSERT INTO device_sequences (device, last_sequence) VALUES (?, ?)
           ON CONFLICT(device) DO UPDATE SET last_sequence = excluded.last_sequence`,
        )
        .run(sequenceKey, deviceSequence);
      return { ...message, seq: Number(result.lastInsertRowid) };
    });
    return run();
  }

  messages(
    channel: string,
    limit: number,
    beforeSeq: number | null,
  ): StoredMessage[] {
    const rows = this.db
      .query(
        `SELECT seq, channel, event_id AS eventId, identity, device, created_at AS createdAt,
                received_at AS receivedAt, body
         FROM messages WHERE channel = ? AND (? IS NULL OR seq < ?)
         ORDER BY seq DESC LIMIT ?`,
      )
      .all(channel, beforeSeq, beforeSeq, limit) as StoredMessage[];
    return rows.reverse();
  }

  lastMessageAt(channel: string): number | null {
    const row = this.db
      .query("SELECT MAX(received_at) AS value FROM messages WHERE channel = ?")
      .get(channel) as {
      value: number | null;
    } | null;
    return row?.value ?? null;
  }

  purgeChannel(channel: string): void {
    this.db.query("DELETE FROM messages WHERE channel = ?").run(channel);
  }

  createSession(session: StoredSession): void {
    this.db
      .query(
        "INSERT INTO sessions (token_hash, identity, device, method, expires_at) VALUES (?, ?, ?, ?, ?)",
      )
      .run(
        session.tokenHash,
        session.identity,
        session.device,
        session.method,
        session.expiresAt,
      );
  }

  getSession(tokenHash: string): StoredSession | null {
    const row = this.db
      .query(
        "SELECT token_hash AS tokenHash, identity, device, method, expires_at AS expiresAt FROM sessions WHERE token_hash = ?",
      )
      .get(tokenHash) as StoredSession | null;
    return row;
  }

  deleteSession(tokenHash: string): void {
    this.db
      .query("DELETE FROM ethereum_devices WHERE token_hash = ?")
      .run(tokenHash);
    this.db.query("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
  }

  sessionsForIdentity(identity: string): StoredSession[] {
    return this.db
      .query(
        "SELECT token_hash AS tokenHash, identity, device, method, expires_at AS expiresAt FROM sessions WHERE identity = ?",
      )
      .all(identity) as StoredSession[];
  }

  deleteExpiredSessions(now: number): void {
    this.db
      .query(
        "DELETE FROM ethereum_devices WHERE token_hash IN (SELECT token_hash FROM sessions WHERE expires_at <= ?)",
      )
      .run(now);
    this.db.query("DELETE FROM sessions WHERE expires_at <= ?").run(now);
  }

  saveEthereumChallenge(
    id: string,
    value: string,
    expiresAt: number,
    now: number,
  ): boolean {
    this.db
      .query("DELETE FROM ethereum_challenges WHERE expires_at <= ?")
      .run(now);
    const row = this.db
      .query("SELECT COUNT(*) AS count FROM ethereum_challenges")
      .get() as { count: number };
    if (row.count >= 10_000) return false;
    this.db
      .query(
        "INSERT INTO ethereum_challenges (id, value, expires_at) VALUES (?, ?, ?)",
      )
      .run(id, value, expiresAt);
    return true;
  }

  takeEthereumChallenge(id: string): string | null {
    return this.db.transaction(() => {
      const row = this.db
        .query("SELECT value FROM ethereum_challenges WHERE id = ?")
        .get(id) as { value: string } | null;
      this.db.query("DELETE FROM ethereum_challenges WHERE id = ?").run(id);
      return row?.value ?? null;
    })();
  }

  createEthereumSession(
    session: StoredSession,
    certificate: string,
    address: string,
  ): void {
    this.db.transaction(() => {
      this.createSession(session);
      this.db
        .query(
          "INSERT INTO ethereum_devices (token_hash, certificate) VALUES (?, ?)",
        )
        .run(session.tokenHash, certificate);
      this.db
        .query(
          "INSERT INTO ethereum_identities (identity, address) VALUES (?, ?) ON CONFLICT(identity) DO NOTHING",
        )
        .run(session.identity, address);
    })();
  }

  ethereumCertificate(tokenHash: string): string | null {
    const row = this.db
      .query("SELECT certificate FROM ethereum_devices WHERE token_hash = ?")
      .get(tokenHash) as { certificate: string } | null;
    return row?.certificate ?? null;
  }

  ethereumAddress(identity: string): string | null {
    const row = this.db
      .query("SELECT address FROM ethereum_identities WHERE identity = ?")
      .get(identity) as { address: string } | null;
    return row?.address ?? null;
  }

  close(): void {
    this.db.close();
  }
}
