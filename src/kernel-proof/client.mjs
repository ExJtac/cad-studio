/** Create an isolated kernel instance. Closing it cancels pending work and frees its WASM memory. */
export default function createRevolveWorker() {
  const worker = new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module' });
  const pending = new Map();
  let nextId = 0;
  let closed = false;

  function stop(error) {
    if (closed) return;
    closed = true;
    worker.terminate();
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  }

  worker.onmessage = ({ data: { id, result, error, fatal } }) => {
    const request = pending.get(id);
    if (!request) return;
    pending.delete(id);
    if (!error) {
      request.resolve(result);
      return;
    }
    const ErrorType = error.name === 'TypeError' ? TypeError : error.name === 'RangeError' ? RangeError : Error;
    const failure = new ErrorType(error.message);
    request.reject(failure);
    if (fatal) stop(failure);
  };
  worker.onerror = event => stop(new Error(event.message || 'The revolve worker failed.'));
  worker.onmessageerror = () => stop(new Error('The revolve worker returned an unreadable result.'));

  return {
    revolve(input) {
      return new Promise((resolve, reject) => {
        if (closed) return reject(new DOMException('The revolve worker is closed.', 'AbortError'));
        const id = nextId++;
        pending.set(id, { resolve, reject });
        try {
          worker.postMessage({ id, input });
        } catch (error) {
          pending.delete(id);
          reject(error);
        }
      });
    },
    close() {
      stop(new DOMException('The revolve worker was closed.', 'AbortError'));
    },
  };
}
