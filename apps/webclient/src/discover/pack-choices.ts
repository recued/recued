/** D-182 §7.1 — a pack that a recipe from Discover brings in: what the owner can choose for it, as the Packs page asks from
 *  the same preview of its install (`packs.install_preview`).
 *
 *  ⛔ OF THE MARKETPLACE'S PACK, the one that goes in (`packs.installBySlug`), which the server reads by name: it has no copy
 *  of most packs, and its own can be older. `packs.list` has no manifest at all: the choice was read from its rows and never
 *  showed from 2026-09-20 to 2026-12-23, while every test handed it a row that had one. */

import {
  installAccessFor,
  normalizeBulkPackInstallPlan,
  type BulkPackManifest,
  type ConnectionRequirement,
  type ConnectionView,
  type EndpointCandidate,
  type InstallAccessTier,
} from '@recued/contracts';

import type { ResolvedDep } from '../recipes/required-packs.js';
import { connectCandidates, connectRequirementOf } from '../settings/install-connect-picker.js';
import { vendorPermissionReviewRequired } from '../settings/pack-vendor-permissions.js';
import {
  installRefusalFromPreview,
  missingPacksToInstallFirst,
  type InstallPreview,
} from '../settings/packs-install-dialog.js';

/** `packs.install_preview` of the marketplace's pack of that name. A server that predates the name refuses the call. */
export type PackByNamePreviewCaller = (slug: string) => Promise<InstallPreview & {
  manifest?: BulkPackManifest;
  manifest_review_hash?: string;
}>;

export interface PackChoices {
  readonly manifest: BulkPackManifest;
  readonly preview: InstallPreview;
  /** Of the pack as the server read it. Its install takes this one only: a newer one can ask for more. */
  readonly review_hash?: string;
  /** The service it signs in to, and the owner's connections there. Absent when it needs none, or they can't be read. */
  readonly connect?: { readonly requirement: ConnectionRequirement; readonly candidates: readonly EndpointCandidate[] };
}

/** A pack the recipe needs. With `choices` the recipe's dialog can bring it in; without, only the pack's own page can. */
export interface NeededPack extends ResolvedDep {
  choices?: PackChoices;
}

/** `dep` as the marketplace has it. No `choices` when it can't be read, or its install needs what the recipe's dialog doesn't
 *  ask (the vendor's permissions, a webhook, which mail template to keep, another pack first, a newer Recued) or show (mail it
 *  lets AI clients read). A pack of that name from another publisher is not the one the recipe needs. */
export const readNeededPack = async (
  dep: ResolvedDep,
  previewPack: PackByNamePreviewCaller | undefined,
  connections: ReadonlyArray<ConnectionView> | null,
): Promise<NeededPack> => {
  if (dep.installed) return dep;
  const preview = await previewPack?.(dep.pack).catch(() => undefined);
  const manifest = preview?.manifest;
  if (preview === undefined || manifest === undefined || manifest.publisher !== dep.publisher) return dep;
  const named = { ...dep, name: manifest.name, ...(manifest.service_kind === undefined ? {} : { service_kind: manifest.service_kind }) };
  if (
    vendorPermissionReviewRequired(preview)
    || (preview.webhook_plan?.length ?? 0) > 0
    || (preview.mail_templates ?? []).some(({ twin }) => twin !== undefined)
    || missingPacksToInstallFirst(preview).length > 0
    || installRefusalFromPreview(preview) !== null
    || (manifest.mcp_body_visibility_grants?.length ?? 0) > 0
  ) return named;
  const requirement = connectRequirementOf(manifest.slug, manifest.connection_requirements);
  return {
    ...named,
    choices: {
      manifest,
      preview,
      ...(preview.manifest_review_hash === undefined ? {} : { review_hash: preview.manifest_review_hash }),
      ...(requirement === undefined || connections === null
        ? {}
        : { connect: { requirement, candidates: connectCandidates(requirement, connections) } }),
    },
  };
};

/** What the owner grants by installing it: what the pack asks for, and what the packs it brings in ask for beyond that. The
 *  server refuses the install without either. */
export const permissionsOf = ({ manifest, preview }: PackChoices): readonly string[] =>
  [...new Set([...manifest.requires, ...(preview.dependency_requires ?? []).map(({ permission }) => permission)])];

/** Whether the pack has the recipe: its own install then asks about it. */
export const hasRecipe = ({ manifest }: PackChoices, recipe_id: string): boolean =>
  normalizeBulkPackInstallPlan(manifest).recipes.some(({ slug }) => slug === recipe_id);

/** Where a pack's level starts: the lowest at which the owner's own AI can use the recipe being installed, as D-346
 *  ruling 1 starts a pack at what the install needs from it. "Read only" would turn that very recipe off.
 *
 *  "Read only" when the pack doesn't have it, its author doesn't offer it to AIs, or its switch stays as it is. */
export const startAccess = ({ will_enable }: InstallPreview, recipe_id: string): InstallAccessTier => {
  const recipe = will_enable.find((one) => one.recipe_id === recipe_id);
  return recipe === undefined || recipe.owner_switch?.stays !== undefined ? 'read' : installAccessFor(recipe.top_risk);
};

/** What the pack's own recipes need from its level, for one that keeps Records: only there is a step above the level
 *  refused in the owner's own runs too (D-346 §10.1). A service's action asks the owner first at any level. */
export const recordsNeeds = ({ manifest, preview }: PackChoices): InstallPreview['own_needs'] =>
  (manifest.contents ?? []).some((content) => content.type === 'composition'
    && content.composition.ingredients.some(({ kind }) => kind === 'storage'))
    ? preview.own_needs
    : undefined;
