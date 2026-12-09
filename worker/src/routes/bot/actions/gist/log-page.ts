import { Action } from "conducord";
import { GistActionCodecs, GistActionIds } from "@/features/gist/custom-id";
import { LogHandlers } from "@/features/gist/handlers/log";

export default Action.button({
  id: GistActionIds.LogPage,
  params: [GistActionCodecs.Snowflake, GistActionCodecs.NonNegativeInt],
  ackPolicy: "DeferUpdate",
  handler: ({ interaction, params: [originMsgId, page] }) =>
    LogHandlers.handleLogPageButton(interaction, originMsgId, page),
});
