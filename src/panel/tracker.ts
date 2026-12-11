import fs from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";
import { getServerStatus } from "../services/minecraft.js";

export interface TrackedPlayer {
  name: string;
  since: number;
}

export interface PanelSnapshot {
  updatedAt: number;
  online: boolean;
  playerCount: number;
  maxPlayers?: number;
  version?: string;
  latencyMs?: number;
  players: TrackedPlayer[];
}

const SESSIONS_FILE = path.resolve("data", "sessions.json");

export class ServerTracker {
  private sessions = new Map<string, number>();
  private listeners = new Set<(snapshot: PanelSnapshot) => void>();
  private snapshot: PanelSnapshot = { updatedAt: 0, online: false, playerCount: 0, players: [] };
  private timer?: NodeJS.Timeout;
  private firstTick?: Promise<void>;
  private endFirstTick?: () => void;
  private polling = false;
  private persistQueued = false;

  start(): void {
    if (this.timer) return;

    this.firstTick = new Promise((resolve) => {
      this.endFirstTick = resolve;
    });

    void (async () => {
      await this.loadSessions();
      await this.tick();
    })();
    this.timer = setInterval(() => void this.tick(), config.panel.pollIntervalMs);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  onChange(listener: (snapshot: PanelSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  getSnapshot(): PanelSnapshot {
    return this.snapshot;
  }

  ready(): Promise<void> {
    return this.firstTick ?? Promise.resolve();
  }

  private async tick(): Promise<void> {
    if (this.polling) return;
    this.polling = true;

    try {
      const status = await getServerStatus();
      const now = Date.now();

      if (!status.online) {
        // Keep sessions while unreachable so a brief network blip doesn't reset everyone's time;
        // they get pruned on the next successful poll.
        this.snapshot = { updatedAt: now, online: false, playerCount: 0, players: [] };
      } else {
        const names = status.players ?? [];
        const seen = new Set(names);

        for (const name of names) {
          if (!this.sessions.has(name)) this.sessions.set(name, now);
        }

        if (status.playerCount === 0) {
          this.sessions.clear();
        } else if (names.length > 0) {
          for (const name of [...this.sessions.keys()]) {
            if (!seen.has(name)) this.sessions.delete(name);
          }
        }

        this.snapshot = {
          updatedAt: now,
          online: true,
          playerCount: status.playerCount ?? this.sessions.size,
          maxPlayers: status.maxPlayers,
          version: status.version,
          latencyMs: status.latencyMs,
          players: [...this.sessions.entries()]
            .map(([name, since]) => ({ name, since }))
            .sort((a, b) => a.since - b.since),
        };
      }

      for (const listener of this.listeners) listener(this.snapshot);
      this.persistSessions();
    } catch (error) {
      console.error("Server poll failed:", error);
    } finally {
      this.polling = false;
      this.endFirstTick?.();
    }
  }

  private persistSessions(): void {
    if (this.persistQueued) return;
    this.persistQueued = true;
    void this.saveSessions().finally(() => {
      this.persistQueued = false;
    });
  }

  private async loadSessions(): Promise<void> {
    try {
      const raw = await fs.readFile(SESSIONS_FILE, "utf8");
      const data = JSON.parse(raw) as Record<string, unknown>;
      for (const [name, since] of Object.entries(data)) {
        if (typeof since === "number") this.sessions.set(name, since);
      }
    } catch {
      // no saved sessions yet
    }
  }

  private async saveSessions(): Promise<void> {
    try {
      await fs.mkdir(path.dirname(SESSIONS_FILE), { recursive: true });
      await fs.writeFile(SESSIONS_FILE, JSON.stringify(Object.fromEntries(this.sessions)));
    } catch (error) {
      console.error("Failed to save sessions:", error);
    }
  }
}
