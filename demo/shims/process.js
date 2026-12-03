// injected as the global `process` in the browser build
import lite from './node-lite.js';
export const process = lite.process;
