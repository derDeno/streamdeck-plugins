import { type Board, moveDesk, MOVE_REFRESH_MS, READ_TIMEOUT_MS, setHeight, recallPreset } from "./board.js";

type Hold = { board: Board; owner: string; timer?: ReturnType<typeof setTimeout> };

// One command lane per board keeps a release/stop behind an in-flight movement request.
export class Motion {
  private readonly holds = new Map<string, Hold>();
  private readonly lanes = new Map<string, Promise<void>>();
  private readonly checks = new Map<string, AbortController>();

  get isHolding(): boolean { return this.holds.size > 0; }

  private enqueue({ origin }: Board, command: () => Promise<void>): Promise<void> {
    const result = (this.lanes.get(origin) ?? Promise.resolve()).then(command);
    const settled = result.catch(() => {}).finally(() => {
      if (this.lanes.get(origin) === settled) this.lanes.delete(origin);
    });
    this.lanes.set(origin, settled);
    return result;
  }

  stop(board: Board): Promise<void> {
    const hold = this.holds.get(board.origin);
    clearTimeout(hold?.timer);
    this.holds.delete(board.origin);
    this.checks.get(board.origin)?.abort();
    this.checks.delete(board.origin);
    return this.enqueue(board, () => moveDesk(hold?.board ?? board, "stop"));
  }

  release(owner: string): Promise<void> {
    return Promise.all([...this.holds.values()].filter((hold) => hold.owner === owner)
      .map(({ board }) => this.stop(board))).then(() => {});
  }

  cancelChecks(): void {
    for (const controller of this.checks.values()) controller.abort();
    this.checks.clear();
  }

  stopAll(): Promise<void> {
    this.cancelChecks();
    return Promise.all([...this.holds.values()].map(({ board }) => this.stop(board))).then(() => {});
  }

  start(board: Board, owner: string, direction: "up" | "down", onError: (error: unknown) => void): void {
    const { origin } = board;
    if (this.holds.has(origin)) void this.stop(board).catch(onError);
    const hold: Hold = { board, owner };
    this.holds.set(origin, hold);
    const tick = async (): Promise<void> => {
      try {
        await this.enqueue(board, async () => {
          if (this.holds.get(origin) === hold) await moveDesk(board, direction);
        });
        if (this.holds.get(origin) === hold) hold.timer = setTimeout(() => void tick(), MOVE_REFRESH_MS);
      } catch (error) {
        if (this.holds.get(origin) === hold) {
          await this.stop(board).catch(() => {});
          onError(error);
        }
      }
    };
    void tick();
  }

  height(board: Board, height: number): Promise<void> {
    return this.position(board, (signal) => setHeight(board, height, signal));
  }

  preset(board: Board, slot: number): Promise<void> {
    return this.position(board, (signal) => recallPreset(board, slot, signal));
  }

  private position(board: Board, command: (signal: AbortSignal) => Promise<void>): Promise<void> {
    const stopped = this.holds.has(board.origin) ? this.stop(board) : undefined;
    const controller = this.checks.get(board.origin) ?? new AbortController();
    this.checks.set(board.origin, controller);
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(READ_TIMEOUT_MS)]);
    return this.enqueue(board, async () => {
      // Only preflight reads can be interrupted. An in-flight POST must finish before Stop.
      if (stopped) await stopped;
      if (controller.signal.aborted) return;
      try { await command(signal); }
      catch (error) {
        if (error !== controller.signal.reason) throw error;
      }
    });
  }
}
