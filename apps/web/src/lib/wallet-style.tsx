import type { ComponentType, SVGProps } from "react";
import { BagIcon, BoltIcon, BookIcon, ChartIcon, HomeIcon, PiggyIcon, PlaneIcon, PulseIcon, UserIcon, WalletIcon } from "@/components/icons";

/**
 * Wallet card look from the Figma (green Dec Trip Fund, orange Emergency
 * Buffer, purple Wealth Pocket). The API has no accent colour field yet, so
 * the colour follows the category.
 */
export interface Accent {
  /** Icon tile fill. */
  tile: string;
  /** Card wash from the accent to white. */
  wash: string;
  /** Progress bar fill. */
  bar: string;
}

const GREEN: Accent = { tile: "bg-success", wash: "bg-linear-to-b from-success/15 to-white", bar: "bg-success" };
const ORANGE: Accent = { tile: "bg-danger", wash: "bg-linear-to-b from-danger/12 to-white", bar: "bg-danger" };
const PURPLE: Accent = { tile: "bg-purple", wash: "bg-linear-to-b from-purple/15 to-white", bar: "bg-purple" };
const BLUE: Accent = { tile: "bg-primary-500", wash: "bg-linear-to-b from-primary-500/15 to-white", bar: "bg-primary-500" };
const AMBER: Accent = { tile: "bg-warning", wash: "bg-linear-to-b from-warning/15 to-white", bar: "bg-warning" };

type Icon = ComponentType<SVGProps<SVGSVGElement> & { size?: number }>;

const BY_CATEGORY: Record<string, { accent: Accent; Icon: Icon }> = {
  travel: { accent: GREEN, Icon: PlaneIcon },
  savings: { accent: GREEN, Icon: PiggyIcon },
  emergency: { accent: ORANGE, Icon: PulseIcon },
  investment: { accent: PURPLE, Icon: BagIcon },
  rent: { accent: BLUE, Icon: HomeIcon },
  bills: { accent: AMBER, Icon: BoltIcon },
  utilities: { accent: AMBER, Icon: BoltIcon },
  education: { accent: BLUE, Icon: BookIcon },
  family: { accent: PURPLE, Icon: UserIcon },
  personal: { accent: BLUE, Icon: UserIcon },
  other: { accent: BLUE, Icon: WalletIcon },
};

export function walletStyle(category: string) {
  return BY_CATEGORY[category] ?? { accent: BLUE, Icon: ChartIcon };
}

export function CategoryTile({ category, size = 40 }: { category: string; size?: number }) {
  const { accent, Icon } = walletStyle(category);
  return (
    <span aria-hidden="true" style={{ width: size, height: size }} className={`flex shrink-0 items-center justify-center rounded-lg text-white ${accent.tile}`}>
      <Icon size={Math.round(size * 0.55)} />
    </span>
  );
}

/** "savings" → "Savings". */
export function categoryLabel(category: string) {
  return category.charAt(0).toUpperCase() + category.slice(1);
}
