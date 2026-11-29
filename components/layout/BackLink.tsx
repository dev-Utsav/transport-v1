"use client";

import { IntentLink } from "@/components/ui/IntentLink";
import { usePathname, useRouter } from "next/navigation";
import { useSyncExternalStore } from "react";

import { previousScreen, subscribeTrail } from "@/components/layout/trail";
import { Icon } from "@/components/ui/Icon";

/**
 * "← Back". Goes to the screen the person came from in this tab, named by its heading; before
 * JS loads, or on a fresh tab, it is a plain link to the section the page belongs to.
 * - It opens that screen's address from the trail, not `history.back()`: a save replaces its form
 *   with the page it came from, so browser history can hold the same page several times in a row
 *   (two advances from a person's page, 2026-11-29: Back stayed on that person).
 * - The label follows the trail as it changes: the trail records a screen only after it renders.
 */
export function BackLink({ href, label }: { href: string; label: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const previous = useSyncExternalStore(
    subscribeTrail,
    () => previousScreen(pathname)?.title ?? null,
    () => null,
  );
  return (
    <IntentLink
      href={href}
      onClick={(event) => {
        const target = previousScreen(pathname);
        if (!target) return;
        event.preventDefault();
        router.push(target.path);
      }}
      className="-ml-1 inline-flex w-fit max-w-full items-center gap-1 rounded-md px-1 py-3 -my-2 text-[15px] font-semibold text-ink-2 hover:text-ink"
      data-no-print
      data-back
    >
      <Icon name="chevronLeft" size={18} className="shrink-0" />
      <span className="truncate">{previous || label}</span>
    </IntentLink>
  );
}
