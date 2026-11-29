import { ButtonAnchor } from "@/components/ui/Button";
import { PrintButton } from "@/components/ui/PrintButton";
import type { Strings } from "@/content/strings";

/**
 * Excel (CSV) download + Print / Save as PDF, the same pair on every report. Without
 * reports.export the page passes no `csvHref`: Print only.
 */
export function ReportActions({ t, csvHref }: { t: Strings; csvHref: string | null }) {
  return (
    <>
      {csvHref ? (
        <ButtonAnchor href={csvHref} variant="secondary" icon="download">
          {t.common.exportCsv}
        </ButtonAnchor>
      ) : null}
      <PrintButton label={`${t.common.print} / ${t.common.exportPdf}`} variant="secondary" />
    </>
  );
}
