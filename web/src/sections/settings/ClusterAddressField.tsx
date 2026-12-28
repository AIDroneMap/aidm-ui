import { useRef, useState, type ComponentProps } from "react";
import { shownOptionValue } from "../../../../shared/cluster-address.ts";
import { Button } from "../../controls/Button.tsx";
import { TextField } from "../../controls/TextField.tsx";
import { t } from "../../i18n/translate.ts";

/** Typed text that is at most a scheme, a name and a port, so nothing in it needs hiding. */
const PLAIN = /^(?:https?:\/{0,2})?[a-z0-9.-]*(?::\d{0,5})?\/?$/i;

type Props = Pick<ComponentProps<typeof TextField>, "id" | "label" | "disabled" | "aria-invalid" | "aria-describedby"> & {
  /** The address the run uses, whole. */
  value: string;
  onChange: (value: string) => void;
};

/**
 * The cluster address of a run, which may carry a token or a password. The page shows only what
 * `shownOptionValue` leaves of it. An address with a hidden part cannot be edited in place, because an
 * edit of the shown text would lose that part. It is replaced as a whole, and stays as it is until
 * something is typed. While such an address is typed, its characters show as dots.
 */
export function ClusterAddressField({ id, value, onChange, disabled, ...field }: Props) {
  // What the operator types. It counts while the run holds the same text, or while an emptied field waits for the first character.
  const [typed, setTyped] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const shown = shownOptionValue("sm-cluster", value);
  const typing = typed !== null && (typed === value || typed === "");
  const dots = typing && !PLAIN.test(typed);
  const locked = !typing && shown !== value;
  return <>
    <TextField {...field} id={id} disabled={disabled} ref={input} type="text" className={dots ? "settings-dots" : undefined} readOnly={locked}
      autoComplete="off" autoCapitalize="none" spellCheck={false}
      hint={(dots || locked) && <>{t("settings.cluster.hidden")}{dots && <>{" "}{t("settings.cluster.typed", { address: shown })}</>}</>}
      value={typing ? typed : shown}
      onChange={(event) => { setTyped(event.currentTarget.value); onChange(event.currentTarget.value); }}
      onBlur={(event) => {
        // A change of window also ends in a blur, but the field keeps the focus of the page: the operator may be copying the address.
        if (document.activeElement !== event.currentTarget && (dots || typed === "")) setTyped(null);
      }} />
    {locked && <Button variant="secondary" disabled={disabled} onClick={() => { setTyped(""); input.current?.focus(); }}>{t("settings.cluster.replace")}</Button>}
  </>;
}
