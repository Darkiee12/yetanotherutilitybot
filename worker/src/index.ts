import { AllowedMentionsPolicy, Conducord, WorkerHandler } from "conducord";
import { Observability } from "conducord/observability";
import { Context, Effect } from "effect";
import { fastInteractionCodec } from "effecord/interactions/fast";
import { botRoutes } from "@/conducord.bot.gen";
import type { WorkerEnv } from "@/env";
import { YaubEnv } from "@/services";

export { GistLockDO } from "@/features/gist/lock";

export const yaubApp = Effect.runSync(
  Conducord.make({
    routes: botRoutes,
    defaultAllowedMentions: AllowedMentionsPolicy.None(),
    validateUi: false,
    appLayer: Observability.layer({ mode: "prod" }),
  }),
);

export default WorkerHandler.make(yaubApp, {
  publicKey: (env: WorkerEnv) => env.DISCORD_PUBLIC_KEY,
  codec: fastInteractionCodec,
  requestContext: (_request: Request, env: WorkerEnv) => Context.make(YaubEnv, { env }),
});
