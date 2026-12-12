import { randomUUID } from "node:crypto";

const REQUEST_TIMEOUT_MS = 20_000;
const MAX_PLAYERS = 100;
const PLAYER_NAME_PATTERN = /^[A-Za-z0-9_]{1,16}$/;

export interface CoordsPlayer {
  name: string;
  environment: string;
  x: number;
  y: number;
  z: number;
}

interface Pending {
  resolve: (players: CoordsPlayer[] | null) => void;
  timer: NodeJS.Timeout;
}

export class CoordsRequester {
  private readonly pending = new Map<string, Pending>();

  request(): Promise<CoordsPlayer[] | null> {
    const id = randomUUID();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve(null);
      }, REQUEST_TIMEOUT_MS);
      timer.unref();
      this.pending.set(id, { resolve, timer });
    });
  }

  pendingLines(): string {
    return [...this.pending.keys()]
      .map((id) => `coords ${id}`)
      .join("\n");
  }

  accept(payload: unknown): void {
    if (!payload || typeof payload !== "object") return;
    const { requestId, players } = payload as Record<string, unknown>;
    if (typeof requestId !== "string") return;

    const entry = this.pending.get(requestId);
    if (!entry) return;
    this.pending.delete(requestId);
    clearTimeout(entry.timer);

    const list: CoordsPlayer[] = [];
    if (Array.isArray(players)) {
      for (const item of players.slice(0, MAX_PLAYERS)) {
        if (!item || typeof item !== "object") continue;
        const { name, environment, x, y, z } = item as Record<string, unknown>;
        if (typeof name !== "string" || !PLAYER_NAME_PATTERN.test(name)) continue;
        if (typeof environment !== "string" || !/^[A-Z_]{1,24}$/.test(environment)) continue;
        if (typeof x !== "number" || typeof y !== "number" || typeof z !== "number") continue;
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
        list.push({ name, environment, x, y, z });
      }
    }
    entry.resolve(list);
  }
}
