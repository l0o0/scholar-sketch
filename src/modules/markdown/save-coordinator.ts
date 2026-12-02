export type SaveRequest = {
  force?: boolean;
  cleanupImages?: boolean;
};

export type SaveSnapshot = {
  rev: number;
  value: string;
};

type NormalizedSaveRequest = {
  force: boolean;
  cleanupImages: boolean;
};

export interface SaveCoordinatorOptions {
  /** A paused background save stays pending; explicit force saves still run. */
  canAutosave?: () => boolean;
  getSnapshot: () => SaveSnapshot | Promise<SaveSnapshot>;
  write: (value: string, request: NormalizedSaveRequest) => Promise<void>;
  onStateChange?: () => void;
}

/**
 * Single-writer save queue keyed by document revision.
 *
 * Autosave, Ctrl+S, and close flush all enqueue a target revision. A write
 * always snapshots the latest editor value; if the user types during I/O the
 * next loop iteration persists that newer revision instead of dropping it.
 */
export class SaveCoordinator {
  currentRev = 0;
  savedRev = 0;
  writing = false;
  lastError: Error | null = null;

  private pending: NormalizedSaveRequest | null = null;
  private draining = 0;
  private rangeEditDone: Promise<void> | undefined;
  private tail: Promise<void> = Promise.resolve();

  constructor(private readonly options: SaveCoordinatorOptions) {}

  get rangeEditReserved() {
    return this.rangeEditDone !== undefined;
  }

  get dirty() {
    return this.currentRev !== this.savedRev;
  }

  markChanged() {
    this.currentRev += 1;
    this.lastError = null;
    this.options.onStateChange?.();
  }

  /** Mark content loaded from the persisted file as the current clean state. */
  adoptPersistedSnapshot() {
    this.currentRev += 1;
    this.savedRev = this.currentRev;
    this.lastError = null;
    this.options.onStateChange?.();
  }

  request(request: SaveRequest = {}): Promise<void> {
    this.enqueue(request);
    return this.idle();
  }

  idle(): Promise<void> {
    if (this.rangeEditDone) return this.rangeEditDone.then(() => this.idle());
    this.draining++;
    const drain = async () => {
      try {
        await this.drain();
      } finally {
        this.draining--;
      }
    };
    this.tail = this.tail.then(drain, drain);
    return this.tail;
  }

  /** The attachment writer must never wait for a save that needs the same lock. */
  reserveRangeEdit(): (() => void) | undefined {
    if (this.draining || this.rangeEditDone) return;
    let done!: () => void;
    this.rangeEditDone = new Promise<void>((resolve) => {
      done = resolve;
    });
    return () => {
      this.rangeEditDone = undefined;
      done();
    };
  }

  /** Retain any live human draft while advancing its disk comparison base. */
  adoptRangeEdit(dirty: boolean) {
    this.adoptPersistedSnapshot();
    if (dirty) this.markChanged();
  }

  private enqueue(request: SaveRequest) {
    if (!this.pending) {
      this.pending = {
        force: !!request.force,
        cleanupImages: !!request.cleanupImages,
      };
      return;
    }
    this.pending.force ||= !!request.force;
    this.pending.cleanupImages ||= !!request.cleanupImages;
  }

  private async drain() {
    while (this.pending || this.dirty) {
      const request = this.pending ?? { force: false, cleanupImages: false };
      this.pending = null;
      if (!request.force && !this.dirty) continue;
      if (!request.force && this.options.canAutosave?.() === false) {
        this.enqueue(request);
        return;
      }

      const snapshot = await this.options.getSnapshot();
      // Composition may start while the iframe is returning a snapshot or
      // while a previous write is in flight. Do not drain its newer draft.
      if (!request.force && this.options.canAutosave?.() === false) {
        this.enqueue(request);
        return;
      }
      if (!request.force && snapshot.rev === this.savedRev) continue;

      this.writing = true;
      this.lastError = null;
      this.options.onStateChange?.();
      try {
        await this.options.write(snapshot.value, request);
        this.savedRev = snapshot.rev;
        this.lastError = null;
      } catch (error) {
        this.lastError =
          error instanceof Error ? error : new Error(String(error));
        this.options.onStateChange?.();
        throw this.lastError;
      } finally {
        this.writing = false;
        this.options.onStateChange?.();
      }
    }
  }
}
