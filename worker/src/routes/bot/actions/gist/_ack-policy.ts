import { Invocation } from "conducord";
import { Effect } from "effect";
import { GistTransport } from "@/features/gist/transport";
import { YaubEnv } from "@/services";

export const resolveTransportAckPolicy = (invocation: Invocation) =>
  Effect.gen(function* () {
    const { env } = yield* YaubEnv;

    if (
      !Invocation.$is("ComponentInvocation")(invocation) &&
      !Invocation.$is("ModalInvocation")(invocation)
    ) {
      return "DeferEphemeral" as const;
    }

    const transport = GistTransport.resolve(invocation.interaction, env.DISCORD_APPLICATION_ID);

    return GistTransport.$is("WebhookAnchor")(transport)
      ? ("DeferUpdate" as const)
      : ("DeferEphemeral" as const);
  });
