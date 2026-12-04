import { useState } from "react";
import type { LucideIcon } from "lucide-react";
import { brandIconFor } from "../lib/brand-icons";

/** A server's brand icon in the standard row tile, or the given fallback glyph. */
export function BrandIcon({ name, target, fallback: Fallback, size = 15 }: { name: string; target?: string; fallback: LucideIcon; size?: number }) {
  const src = brandIconFor(name, target);
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return <span className="row-icon"><Fallback size={size} strokeWidth={1.75} /></span>;
  }
  return (
    <span className="row-icon row-icon--brand">
      <img src={src} alt="" width={size + 3} height={size + 3} draggable={false} onError={() => setFailed(true)} />
    </span>
  );
}
