import { Effect } from "effect";
import { ConvertFeature } from "./commands/convert";
import { GistFeature } from "./commands/gist";
import type { WorkerEnv } from "./env";
import { FeatureRegistry } from "./registry";
import { BotRouter } from "./router";
import type { RouterExecutionContext } from "./router";

export { GistLockDO } from "./commands/gist/lock";

export const botRegistry = FeatureRegistry.make([GistFeature, ConvertFeature]);

export default {
  fetch(request: Request, env: WorkerEnv, ctx?: RouterExecutionContext): Promise<Response> {
    return Effect.runPromise(BotRouter.handleRequest(botRegistry, request, env, ctx));
  },
};
