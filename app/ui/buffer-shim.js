// The Stellar SDK expects Node's global Buffer; esbuild injects this in the browser bundle.
import { Buffer } from "buffer";
export { Buffer };
