import { Action } from "conducord";
import { CreateHandlers } from "@/features/gist/handlers/create";

export default Action.modal({
  ackPolicy: "Immediate",
  handler: ({ interaction }) => CreateHandlers.handleNewModalSubmit(interaction),
});
