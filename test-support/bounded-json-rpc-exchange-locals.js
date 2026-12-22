// The two HTTPS read owner tests evaluate the shared exchange owner with fake
// native classes. These are its local imports. They hold no native capability,
// so the tests link the real functions.
import { createBoundedJsonRpcReadAdmission } from '../src/zenon/bounded-json-rpc-read-admission.js';
import { captureNativePublicHttpsReadRoute } from '../src/zenon/native-public-https-read-route.js';
import { nativeReadGenerationHandlesClosed } from '../src/zenon/native-read-generation-handles-closed.js';
import {
  captureNativeReadLoopbackQualificationRoute,
} from '../src/zenon/native-read-loopback-qualification-configuration.js';
import { createNativeReadRetiredErrorLatch } from '../src/zenon/native-read-retired-error-latch.js';

export const EXCHANGE_LOCAL_IMPORTS = Object.freeze([
  "import { createBoundedJsonRpcReadAdmission } from './bounded-json-rpc-read-admission.js';",
  "import { createNativeReadRetiredErrorLatch } from './native-read-retired-error-latch.js';",
  "import { nativeReadGenerationHandlesClosed } from './native-read-generation-handles-closed.js';",
  "import { captureNativeReadLoopbackQualificationRoute } from './native-read-loopback-qualification-configuration.js';",
  "import { captureNativePublicHttpsReadRoute } from './native-public-https-read-route.js';",
]);

export const EXCHANGE_LOCAL_BINDINGS = Object.freeze({
  createBoundedJsonRpcReadAdmission,
  createNativeReadRetiredErrorLatch,
  nativeReadGenerationHandlesClosed,
  captureNativeReadLoopbackQualificationRoute,
  captureNativePublicHttpsReadRoute,
});
