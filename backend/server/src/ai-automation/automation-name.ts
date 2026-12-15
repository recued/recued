/** D-410 slice 4b — an AI automation as its owner knows it: its dish's name, else its recipe's, and none once its dish
 *  is gone. Its cases, its asks and its notices name it so, and so does a run its record started (§17.1): one rule,
 *  so no page names it differently. */
export const aiAutomationNameOf = (
  dishes: { get(dish_id: string): { readonly name: string; readonly recipe_id: string } | null | undefined },
  recipes: { get(recipe_id: string): { readonly metadata?: { readonly name?: string } } | null | undefined },
) => (dish_id: string): string | undefined => {
  const dish = dishes.get(dish_id);
  if (dish === null || dish === undefined) return undefined;
  const name = (dish.name.trim() !== '' ? dish.name : recipes.get(dish.recipe_id)?.metadata?.name)?.trim();
  return name !== undefined && name !== '' ? name : undefined;
};
