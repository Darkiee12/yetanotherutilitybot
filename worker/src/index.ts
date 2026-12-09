import { AllowedMentionsPolicy, Conducord, WorkerHandler } from "conducord";
import { Observability } from "conducord/observability";
import { Effect, Layer } from "effect";
import { botRoutes } from "@/conducord.bot.gen";
import type { WorkerEnv } from "@/env";
import { YaubEnv } from "@/services";

export { GistLockDO } from "@/commands/gist/lock";

export const yaubApp = Effect.runSync(
  Conducord.make({
    routes: botRoutes,
    defaultAllowedMentions: AllowedMentionsPolicy.None(),
    appLayer: Observability.layer({ mode: "prod" }),
  }),
);

export default WorkerHandler.make(yaubApp, {
  publicKey: (env: WorkerEnv) => env.DISCORD_PUBLIC_KEY,
  requestLayer: (_request: Request, env: WorkerEnv) => Layer.succeed(YaubEnv, { env }),
});
