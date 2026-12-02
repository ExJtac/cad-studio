import { OcctKernel } from './vendor/index.js';
import { measureRevolve, revolveInput } from './revolve.mjs';

let kernel;
self.onmessage = async ({ data: { id, input } }) => {
  try {
    const parameters = revolveInput(input);
    kernel ??= OcctKernel.init().catch(error => {
      kernel = undefined;
      throw error;
    });
    self.postMessage({ id, result: measureRevolve(await kernel, parameters) });
  } catch (error) {
    const fatal = error instanceof WebAssembly.RuntimeError;
    self.postMessage({ id, fatal, error: {
      name: error instanceof Error ? error.name : 'Error',
      message: error instanceof Error ? error.message : String(error),
    } });
  }
};
