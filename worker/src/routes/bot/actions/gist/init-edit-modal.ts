import { Action } from "conducord";
import { GistActionIds } from "@/commands/gist/custom-id";
import { CreateHandlers } from "@/commands/gist/handlers/create";

export default Action.modal({
  id: GistActionIds.InitEditModal,
  ackPolicy: "DeferUpdate",
  handler: ({ interaction }) => CreateHandlers.handleInitEditModalSubmit(interaction),
});
