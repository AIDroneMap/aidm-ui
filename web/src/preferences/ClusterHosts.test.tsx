import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { ClusterHostsSettingView } from "../../../shared/api-types.ts";
import { ApiFailure } from "../api.ts";
import { PreferencesPage } from "../pages/PreferencesPage.tsx";
import { untranslatedText, unlabelledInputs } from "../test-helpers.ts";
import { ClusterHostsForm, clusterRows, type ClusterHostsFormProps } from "./ClusterHosts.tsx";

const FIRST = "first.example.com:3000";
const SECOND = "second.example.com:3000";
const running: ClusterHostsSettingView = { saved: [], applied: [], engine: "running", editable: true };
const PENDING = "The running engine still uses the previous list.";

function render(view: Partial<ClusterHostsSettingView> = {}, props: Partial<ClusterHostsFormProps> = {}): string {
  const html = renderToStaticMarkup(
    <ClusterHostsForm view={{ ...running, ...view }} draft="" onDraftChange={() => {}} onAdd={() => {}} onRemove={() => {}} working={false} failure={null} done={null} {...props} />,
  );
  expect(untranslatedText(html, [FIRST, SECOND])).toEqual([]);
  expect(unlabelledInputs(html)).toEqual([]);
  return html;
}

test("the Preferences screen has the section", () => {
  expect(renderToStaticMarkup(<PreferencesPage onAuthRequired={() => {}} onWizardReopened={() => {}} />)).toContain('id="cluster-title"');
});

test("the list says who can receive flight photos, and starts empty with a field to add an address", () => {
  const html = render();
  expect(html).toContain("The machines at these addresses may then receive your flight photos.");
  expect(html).toContain("The list is empty.");
  expect(html).toContain('<label for="cluster-host">Address to add</label>');
  expect(html).not.toContain(PENDING);
});

test("each address says whether the running engine has it, and a removed one stays in view until the next start", () => {
  expect(clusterRows({ saved: ["b", "c"], applied: ["a", "b"] })).toEqual([
    { host: "b", state: "in_use" },
    { host: "c", state: "added" },
    { host: "a", state: "removed" },
  ]);
  const html = render({ saved: [SECOND], applied: [FIRST] });
  expect(html).toMatch(/second\.example\.com:3000<\/code>.*?Waits for the next engine start/);
  expect(html).toMatch(/first\.example\.com:3000<\/code>.*?In use until the next engine start/);
  expect(html).toContain(`aria-label="Remove ${SECOND}"`);
  expect(html).not.toContain(`aria-label="Remove ${FIRST}"`);
  expect(html).toContain(PENDING);
  expect(html).toContain('<a href="#/engines">');

  const same = render({ saved: [SECOND, FIRST], applied: [FIRST, SECOND] });
  expect(same).not.toContain(PENDING);
  expect(same.match(/In use</g)).toHaveLength(2);
});

test("nothing is claimed about an engine that is stopped, whose list is not known, or that ignores the list", () => {
  for (const [view, text] of [
    [{ engine: "not_running" }, "The engine on this computer gets this list when it starts."],
    [{ engine: "running" }, "AIDM UI does not know which list the running engine uses."],
    [{ engine: "ignores_list" }, "It can send flight photos to any cluster address a run names. Update the engine to version 2.9.0 or later"],
  ] as const) {
    const html = render({ saved: [FIRST], applied: null, ...view });
    expect(html).toContain(text);
    expect(html).not.toContain("In use");
    expect(html).not.toContain(PENDING);
  }
});

test("on another device the list can be read and not changed", () => {
  const html = render({ saved: [FIRST], applied: [FIRST], editable: false });
  expect(html).toContain(FIRST);
  expect(html).toContain("Only the computer that runs AIDM UI can change this list.");
  expect(html).not.toMatch(/<(button|input|form)/);
});

test("a refused address is explained at the field, and a removal that failed at the list", () => {
  const refused = render({}, { draft: "node.example.com:0", failure: { action: "add", error: new ApiFailure(400, "preferences.cluster_port_invalid", { min: 1, max: 65535 }) } });
  expect(refused).toContain('aria-invalid="true"');
  expect(refused).toContain('aria-describedby="cluster-host-hint cluster-host-error"');
  expect(refused).toContain('<p id="cluster-host-error" class="field-error">Enter a port between 1 and 65535 after the colon.</p>');
  const failed = render({ saved: [FIRST] }, { failure: { action: "remove", error: new ApiFailure(0, "network.unreachable") } });
  expect(failed).toContain('role="alert"');
  expect(failed).not.toContain("aria-invalid");
});
