import "@testing-library/jest-dom";
import { TextDecoder as NodeTextDecoder } from "node:util";

// jsdom has no TextDecoder; every browser does.
if (!globalThis.TextDecoder) {
    globalThis.TextDecoder = NodeTextDecoder as unknown as typeof TextDecoder;
}

if (!globalThis.fetch) {
    globalThis.fetch = jest.fn();
}
