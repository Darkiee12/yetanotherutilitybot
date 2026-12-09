import { Action, Invocation } from "conducord";
import { Effect } from "effect";
import { ComponentType } from "effecord/model/message";
import { GistActionIds } from "@/features/gist/custom-id";
import { ToolHandlers } from "@/features/gist/handlers/tools";

export default Action.select({
  id: GistActionIds.ToolSelect,
  kind: "string",
  ackPolicy: (invocation) => {
    if (
      Invocation.$is("ComponentInvocation")(invocation) &&
      invocation.interaction.data.componentType === ComponentType.enums.StringSelect
    ) {
      const selected = invocation.interaction.data.values[0];

      if (selected === "adv" || selected === "blm" || selected === "meta" || selected === "raw") {
        return Effect.succeed("DeferEphemeral" as const);
      }
    }

    return Effect.succeed("Immediate" as const);
  },
  handler: ({ interaction, values }) => ToolHandlers.handleToolSelect(interaction, values),
});
