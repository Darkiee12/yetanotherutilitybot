import { Action } from "conducord";
import { GistActionCodecs, GistActionIds } from "@/commands/gist/custom-id";
import { LogHandlers } from "@/commands/gist/handlers/log";
import { resolveTransportAckPolicy } from "./_ack-policy";

export default Action.button({
  id: GistActionIds.LogOpen,
  params: [GistActionCodecs.NonNegativeInt],
  ackPolicy: resolveTransportAckPolicy,
  handler: ({ interaction, params: [page] }) => LogHandlers.handleLogOpenButton(interaction, page),
});
