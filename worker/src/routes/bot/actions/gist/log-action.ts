import { Action, Invocation } from "conducord";
import { Effect } from "effect";
import { GistActionCodecs, GistActionIds } from "@/features/gist/custom-id";
import { LogHandlers } from "@/features/gist/handlers/log";

export default Action.button({
  id: GistActionIds.LogAction,
  params: [
    GistActionCodecs.Snowflake,
    GistActionCodecs.PositiveVersion,
    GistActionCodecs.LogCommitOp,
  ],
  ackPolicy: (invocation) =>
    Effect.succeed(
      Invocation.$is("ComponentInvocation")(invocation) && invocation.rawParams[2] === "frk"
        ? ("Immediate" as const)
        : ("DeferEphemeral" as const),
    ),
  handler: ({ interaction, params: [originMsgId, version, op] }) =>
    LogHandlers.handleLogActionButton(interaction, originMsgId, version, op),
});
