import { creativeCatalog } from "./creative/catalog.ts";
import { buttonDesigns } from "./library/buttons.ts";
import cards from "./library/production/cards.json" with { type: "json" };
import navigation from "./library/production/navigation.json" with { type: "json" };
import badges from "./library/production/badges.json" with { type: "json" };
import authentication from "./library/production/authentication.json" with { type: "json" };
import forms from "./library/production/forms.json" with { type: "json" };
import pricing from "./library/production/pricing.json" with { type: "json" };
import type { DesignNode } from "./model.ts";
export const componentCategories = ["All", "Buttons", "Badges", "Cards", "Forms", "Authentication", "Navigation", "Pricing", "Animated", "3D"] as const;
export type ComponentCategory = Exclude<typeof componentCategories[number], "All">;
export type ComponentExample = { id: string; name: string; category: ComponentCategory; description: string; newest: number; trending: boolean; node?: DesignNode; items?: { id: string; name: string; node: DesignNode; lightNode?: DesignNode }[]; source?: { name: string; url: string; license: string; licenseUrl: string } };
export const componentCatalog: ComponentExample[] = [
  { id: "buttons", name: "Essential Buttons", category: "Buttons", description: "", newest: 1, trending: true, items: buttonDesigns },
  ...creativeCatalog,
  ...[...cards, ...navigation, ...badges, ...authentication, ...forms, ...pricing] as ComponentExample[],
];
