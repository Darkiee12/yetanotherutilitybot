import { Effect } from "effect";
import { InteractionResponse } from "effecord/interactions";
import { FeatureResponse } from "@/registry";
import { DiscordConstants } from "@/shared/constants";
import { GistPayloads } from "@/commands/gist/payloads";

const handleHelpCommand = (): Effect.Effect<FeatureResponse> =>
  Effect.succeed(
    FeatureResponse.Json({
      body: InteractionResponse.ephemeral({
        components: GistPayloads.helpComponents(),
        componentsV2: true,
        allowedMentions: DiscordConstants.ALLOWED_MENTIONS_NONE,
      }),
    }),
  );

export const HelpHandlers = {
  handleHelpCommand,
} as const;
