// Derived layouts live independently of the undoable source snapshots.
export class LayoutCache<Key extends object, Value> {
  #entries = new Map<Key, { value: Value; cost: number }>();
  #cost = 0;

  readonly #capacity: number;

  constructor(capacity: number) { this.#capacity = capacity; }

  get(key: Key): Value | undefined {
    const entry = this.#entries.get(key);
    if (!entry) return;
    this.#entries.delete(key);
    this.#entries.set(key, entry);
    return entry.value;
  }

  set(key: Key, value: Value, cost: number): void {
    if (cost > this.#capacity) return;
    const previous = this.#entries.get(key);
    if (previous) {
      this.#entries.delete(key);
      this.#cost -= previous.cost;
    }
    while (this.#cost + cost > this.#capacity) {
      const [oldest, item] = this.#entries.entries().next().value!;
      this.#entries.delete(oldest);
      this.#cost -= item.cost;
    }
    this.#entries.set(key, { value, cost });
    this.#cost += cost;
  }
}
