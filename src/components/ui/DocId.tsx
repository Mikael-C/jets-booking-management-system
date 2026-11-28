import React from "react";
import Oid from "./Oid";

/** Document number (INV-FE1013-002-1): the shared ID component (build pack §4). */
export default function DocId({ id, className = "" }: { id?: string | null; className?: string }) {
  return <Oid id={id} className={className} />;
}

/**
 * An ID inside a heading or breadcrumb. Same component and proportions as everywhere else: core at the size of
 * the surrounding text, prefix and version one third smaller (the old `affix` size is no longer used).
 */
export function HeaderId({
  id,
  scale = 1,
  className = ""
}: {
  id?: string | null;
  scale?: number;
  affix?: number;
  className?: string;
}) {
  if (!id) return null;
  return <Oid id={id} scale={scale} className={className} />;
}
