import { Effect } from "effect";
import { GistFeature } from "./commands/gist";
import type { WorkerEnv } from "./env";
import { FeatureRegistry } from "./registry";
import { BotRouter, type RouterExecutionContext } from "./router";

export { GistLockDO } from "./commands/gist/lock";

export const botRegistry = FeatureRegistry.make([GistFeature]);

export default {
  fetch(
    request: Request,
    env: WorkerEnv,
    ctx?: RouterExecutionContext,
  ): Promise<Response> {
    return Effect.runPromise(BotRouter.handleRequest(botRegistry, request, env, ctx));
  },
};
