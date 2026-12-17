import type { BoardRef } from "./input";

/**
 * Popular boards to follow in one click, without fetching them first. All worked on 2026-12-15. If
 * a company changes provider, its first sync says the board wasn't found: remove it here.
 */
export const PRESETS: readonly (BoardRef & { company: string })[] = [
  { company: "Stripe", source: "greenhouse", token: "stripe" },
  { company: "Airbnb", source: "greenhouse", token: "airbnb" },
  { company: "Databricks", source: "greenhouse", token: "databricks" },
  { company: "Cloudflare", source: "greenhouse", token: "cloudflare" },
  { company: "Figma", source: "greenhouse", token: "figma" },
  { company: "Datadog", source: "greenhouse", token: "datadog" },
  { company: "Discord", source: "greenhouse", token: "discord" },
  { company: "Reddit", source: "greenhouse", token: "reddit" },
  { company: "Duolingo", source: "greenhouse", token: "duolingo" },
  { company: "Palantir", source: "lever", token: "palantir" },
  { company: "Zoox", source: "lever", token: "zoox" },
  { company: "Wealthfront", source: "lever", token: "wealthfront" },
  { company: "Match Group", source: "lever", token: "matchgroup" },
  { company: "Veeva", source: "lever", token: "veeva" },
  { company: "Metabase", source: "lever", token: "metabase" },
];

const findPreset = ({ source, token }: BoardRef) =>
  PRESETS.find((board) => board.source === source && board.token === token);

export const isPreset = (ref: BoardRef): boolean => findPreset(ref) !== undefined;

/** The name to show for a board. Lever never gives one, so fall back to tidying the token. */
export function companyName(ref: BoardRef, reported: string | null): string {
  const preset = findPreset(ref);
  if (preset) return preset.company;
  if (reported) return reported;
  const words = ref.token.split(/[-_]+/).filter(Boolean);
  return words.map((word) => word[0].toUpperCase() + word.slice(1)).join(" ");
}
