import { AllowedMentionsPolicy, Conducord, WorkerHandler } from "conducord";
import { Effect, Layer } from "effect";
import { ConvertPlugin } from "./commands/convert";
import { GistPlugin } from "./commands/gist";
import { YaubEnv } from "./context";
import type { WorkerEnv } from "./env";

export { GistLockDO } from "./commands/gist/lock";

export const yaubApp = Effect.runSync(
  Conducord.make({
    routes: [],
    plugins: [GistPlugin, ConvertPlugin],
    appLayer: Layer.empty,
    defaultAllowedMentions: AllowedMentionsPolicy.None(),
  }),
);

export default WorkerHandler.make(yaubApp, {
  publicKey: (env: WorkerEnv) => env.DISCORD_PUBLIC_KEY,
  requestLayer: (_request: Request, env: WorkerEnv) => Layer.succeed(YaubEnv, { env }),
});
