import { Action } from "conducord";
import { GistActionIds } from "@/features/gist/custom-id";
import { LogHandlers } from "@/features/gist/handlers/log";

export default Action.select({
  id: GistActionIds.LogSelect,
  kind: "string",
  ackPolicy: "DeferEphemeral",
  handler: ({ interaction }) => LogHandlers.handleLogSelect(interaction),
});
