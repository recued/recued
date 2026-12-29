import { aiAutomationOf, goalWakeOf, PURSUIT_CLASS_ID, pursuitChatHowOften, type Asset, type ExecutionSource, type WorkEntity } from '@recued/contracts';

/** D-342 §109. Keep the two storage fields out of model inputs, including their provenance.
 * Leave the owner's record and the settings of every other type alone. */
export const pursuitSettingsForModel = (settings: Asset['settings']): Asset['settings'] => {
  const { how_often: _frequency, every_time: _each, ...rest } = settings;
  return { how_often: pursuitChatHowOften(settings), ...rest };
};

export const assetForModel = <T extends Asset>(asset: T): T => {
  if (asset.class_id !== PURSUIT_CLASS_ID) return asset;
  const { ['settings.every_time']: _source, ...field_sources } = asset.field_sources;
  return { ...asset, settings: pursuitSettingsForModel(asset.settings), field_sources };
};

/** Whether an AI reads the answer: in Chat, in a chat app, over MCP, in a scheduled request, or in a goal's or an automation's turn. */
const readByAi = (source: ExecutionSource): boolean => source.channel === 'chat' || source.channel === 'messenger' || source.channel === 'mcp'
  || (source.channel === 'schedule' && source.prompt_schedule !== undefined) || goalWakeOf(source) !== undefined || aiAutomationOf(source) !== undefined;

/** Raw kernel reads are shared with recipes and direct owner actions. */
export const entityForReader = (row: WorkEntity, source?: ExecutionSource): WorkEntity =>
  row._kind === 'asset' && source !== undefined && readByAi(source) ? assetForModel(row) : row;
