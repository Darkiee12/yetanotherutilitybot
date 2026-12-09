import { Action } from "conducord";
import { GistActionIds } from "@/features/gist/custom-id";
import { CreateHandlers } from "@/features/gist/handlers/create";

export default Action.modal({
  id: GistActionIds.InitEditModal,
  ackPolicy: "DeferUpdate",
  handler: ({ interaction }) => CreateHandlers.handleInitEditModalSubmit(interaction),
});
