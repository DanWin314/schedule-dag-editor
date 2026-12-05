type EventHandler<T = unknown> = (payload: T) => void;

type EventType = string | symbol;

class Emitter<Events extends Record<string, unknown>> {
  private handlers: Map<EventType, Set<EventHandler>> = new Map();

  on<Key extends keyof Events>(type: Key, handler: EventHandler<Events[Key]>): void {
    const set = this.handlers.get(type as EventType) ?? new Set();
    set.add(handler as EventHandler);
    this.handlers.set(type as EventType, set);
  }

  off<Key extends keyof Events>(type: Key, handler: EventHandler<Events[Key]>): void {
    const set = this.handlers.get(type as EventType);
    if (set) {
      set.delete(handler as EventHandler);
      if (set.size === 0) this.handlers.delete(type as EventType);
    }
  }

  emit<Key extends keyof Events>(type: Key, payload: Events[Key]): void {
    const set = this.handlers.get(type as EventType);
    if (set) {
      for (const h of set) {
        (h as EventHandler<Events[Key]>)(payload);
      }
    }
  }

  clear(): void {
    this.handlers.clear();
  }
}

export type { EventHandler };
export { Emitter };
