/** Where an installed MCP operation is called by a saved recipe. */
export interface McpPackRecipeUse {
  recipe_id: string;
  name: string;
  steps: { step_id: string; operation_id: string }[];
  schedules: {
    schedule_id: string;
    enabled: boolean;
    cron_expression: string;
    run_at?: number;
  }[];
}

export interface McpPackToolChange {
  tool: string;
  kind: 'added' | 'removed' | 'changed';
  fields?: {
    added: string[];
    removed: string[];
    changed: string[];
    now_required: string[];
    now_optional: string[];
  };
  uses: McpPackRecipeUse[];
}

export interface McpPackChangeReview {
  tools: McpPackToolChange[];
  /** Steps that still use an old operation after its pack was updated. */
  unresolved: McpPackRecipeUse[];
}
