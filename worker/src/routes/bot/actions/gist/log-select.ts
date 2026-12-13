import { Action } from "conducord";
import { LogHandlers } from "@/features/gist/handlers/log";

export default Action.select({
  kind: "string",
  ackPolicy: "DeferEphemeral",
  handler: ({ interaction, values }) => LogHandlers.handleLogSelect(interaction, values),
});
