import { Action } from "conducord";
import { GistActionIds } from "@/commands/gist/custom-id";
import { LogHandlers } from "@/commands/gist/handlers/log";

export default Action.select({
  id: GistActionIds.LogSelect,
  kind: "string",
  ackPolicy: "DeferEphemeral",
  handler: ({ interaction }) => LogHandlers.handleLogSelect(interaction),
});
