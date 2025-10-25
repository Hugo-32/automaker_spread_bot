import { Injectable } from '@nestjs/common';

@Injectable()
export class LockService {
  private readonly locks = new Map<string, Promise<void>>();

  async withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(key) ?? Promise.resolve();
    let release!: () => void;

    const next = new Promise<void>((resolve) => (release = resolve));
    this.locks.set(key, prev.then(() => next));

    try {
      await prev;            // дождались своей очереди
      return await fn();     // критическая секция
    } finally {
      release();             // отпустили замок
      next.finally(() => {
        if (this.locks.get(key) === next) this.locks.delete(key);
      });
    }
  }
}
