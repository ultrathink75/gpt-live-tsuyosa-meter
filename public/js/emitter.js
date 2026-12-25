export class Emitter {
  #handlers = new Map();
  on(type, handler) { const list = this.#handlers.get(type) ?? []; list.push(handler); this.#handlers.set(type, list); return this; }
  emit(type, detail) { for (const h of this.#handlers.get(type) ?? []) h(detail); }
}
