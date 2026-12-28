import type { RunWarningView } from "../../../shared/run-warnings.ts";
import { Button } from "../controls/Button.tsx";
import { Notice } from "../controls/Notice.tsx";
import { t } from "../i18n/translate.ts";

/** True for a line that says why the engine would not start on the photos, false for a warning about the results. */
export function isRefusal(warning: RunWarningView): boolean {
  return warning.code.startsWith("run.refusal.");
}

/**
 * What the engine reported that the operator should know, each in plain words
 * with the engine's own lines under it. The lines are shown as text, never
 * as markup. The whole log is one button away.
 */
export function RunWarnings({ warnings, level, onShowLog }: { warnings: RunWarningView[]; level: 2 | 3; onShowLog?: () => void }) {
  if (warnings.length === 0) return null;
  const Heading = level === 2 ? "h2" : "h3";
  return (
    <section className="run-band run-warnings" aria-label={t("run.screen.warnings")}>
      {warnings.map((warning) => (
        <Notice key={warning.code} tone="warn">
          <Heading>{t(`${warning.code}_title`)}</Heading>
          <p>{t(warning.code, warning.data)}</p>
          <ul className="run-warning-lines">
            {warning.lines.map((line) => <li key={line}>{line}</li>)}
          </ul>
          {warning.more && <p>{t("run.screen.warnings_more")}</p>}
        </Notice>
      ))}
      {onShowLog && (
        <div className="actions">
          <Button variant="secondary" aria-controls="run-log" onClick={onShowLog}>{t("run.screen.failure.show_log")}</Button>
        </div>
      )}
    </section>
  );
}
