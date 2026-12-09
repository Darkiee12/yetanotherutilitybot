import { InitialResponder } from "conducord";
import { Effect } from "effect";
import { GistPayloads } from "@/components/gist/payloads";

const handleHelpCommand = () =>
  Effect.gen(function* () {
    const responder = yield* InitialResponder;

    yield* responder.reply({
      components: GistPayloads.helpComponents(),
      componentsV2: true,
      ephemeral: true,
    });
  });

export const HelpHandlers = {
  handleHelpCommand,
} as const;
