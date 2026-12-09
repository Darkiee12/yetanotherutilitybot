import { CommandGroup } from "conducord";
import { ApplicationIntegrationType } from "effecord/model/application";
import { InteractionContextType } from "effecord/model/interaction";

export default CommandGroup.meta({
  description: "Create and manage collaborative version-controlled gists",
  integrationTypes: [
    ApplicationIntegrationType.enums.GuildInstall,
    ApplicationIntegrationType.enums.UserInstall,
  ],
  contexts: [
    InteractionContextType.enums.Guild,
    InteractionContextType.enums.BotDm,
    InteractionContextType.enums.PrivateChannel,
  ],
});
